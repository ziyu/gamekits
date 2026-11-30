import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchPackageMetadata } from "./release-registry.mjs";
import {
  assertWorkspaceReleaseState,
  assertPreparedReleaseState
} from "./release-workspace-state.mjs";
import {
  assertReleasePlanSelection,
  createReleasePlan,
  orderReleasePackages,
  readReleasePlan,
  releasePlanOptions,
  releaseSourceCommit,
  selectReleasePackages,
  shouldUpdateDistTag,
  writeReleasePlan
} from "./release-plan.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const workspacePackages = assertWorkspaceReleaseState({ root });
const options = releasePlanOptions();
const registry = options.registry;
const sourceCommit = releaseSourceCommit(root);
const releaseDir = process.env.GAMEKITS_RELEASE_DIR;
const planPath = process.env.GAMEKITS_RELEASE_PLAN;
const releasePlan = planPath
  ? readReleasePlan(planPath, { packages: workspacePackages, registry, sourceCommit })
  : await createReleasePlan({
      packages: selectReleasePackages(workspacePackages),
      workspacePackages,
      sourceCommit,
      ...options
    });

assertReleasePlanSelection(releasePlan, workspacePackages);

// Recheck only the planned targets after verification. A concurrent publish may have
// completed, or moved a tag forward, while the tarballs were being built.
if (planPath) {
  for (let index = 0; index < releasePlan.packages.length; index += 1) {
    const entry = releasePlan.packages[index];
    if (entry.action === "none") continue;
    const fresh = await createReleasePlan({
      packages: [workspacePackages.find((candidate) => candidate.name === entry.name)],
      workspacePackages,
      plannedPackages: releasePlan.packages,
      registry,
      distTag: entry.distTag,
      additionalDistTags: (entry.requiredDistTags ?? entry.tagsToUpdate).filter(
        (tag) => tag !== entry.distTag
      )
    });
    releasePlan.packages[index] = { ...entry, ...fresh.packages[0] };
  }
}
const packagePlans = orderReleasePackages(
  releasePlan.packages.filter((entry) => entry.action !== "none"),
  workspacePackages
);
const trustedPublisher = hasTrustedPublisherEnvironment();
const token = packagePlans.length > 0 ? resolveToken() : undefined;
let workDir;

if (packagePlans.length === 0) {
  recordPlan();
  console.log("No package versions or dist-tags need publishing.");
} else {
  const unpublished = packagePlans.filter((entry) => !entry.versionExists);
  if (unpublished.length > 0) {
    if (!releaseDir)
      throw new Error("GAMEKITS_RELEASE_DIR is required for unpublished package tarballs.");
    assertPreparedReleaseState({
      packageSlugs: unpublished.map((entry) => entry.slug),
      releaseDir,
      workspacePackages
    });
  }
  if (!trustedPublisher && !token) {
    throw new Error(
      "Missing npm authorization. Configure npm Trusted Publisher/OIDC or set NPM_TOKEN."
    );
  }
  const requiresTagToken = packagePlans.find((entry) =>
    entry.tagsToUpdate.some((tag) => entry.versionExists || tag !== entry.distTag)
  );
  if (requiresTagToken && !token) {
    throw new Error(
      `Cannot set ${requiresTagToken.name}@${requiresTagToken.version} dist-tag "${requiresTagToken.tagsToUpdate.join(", ")}": NPM_TOKEN is not set. Trusted Publisher only authorizes publish.`
    );
  }
  const newPackagePlans = packagePlans.filter((entry) => entry.isNewPackage);
  if (newPackagePlans.length > 0 && !token) {
    throw new Error(
      `New npm package(s) require NPM_TOKEN bootstrap before Trusted Publisher can be configured: ${newPackagePlans.map((entry) => entry.name).join(", ")}.`
    );
  }

  workDir = mkdtempSync(join(tmpdir(), "gamekits-publish-"));
  try {
    if (newPackagePlans.length > 0) {
      verifyTokenAuthentication(
        `bootstrap new npm package(s): ${newPackagePlans.map((entry) => entry.name).join(", ")}`
      );
    } else if (!trustedPublisher) {
      verifyTokenAuthentication("publish packages without Trusted Publisher/OIDC");
    }
    console.log(`Processing ${packagePlans.length} changed package version(s) or dist-tags.`);
    for (const plan of packagePlans) {
      if (!plan.versionExists) {
        const outcome = publish(plan);
        plan.versionExists = true;
        if (outcome === "published") {
          plan.published = true;
          // npm publish writes its primary tag atomically; do not undo it based
          // on an eventually consistent registry response immediately afterward.
          plan.primaryTagCurrent = true;
          recordPlan();
          continue;
        }
      }
      await syncDistTags(plan, [plan.distTag]);
      recordPlan();
    }
    await syncDeferredDistTags(packagePlans);
    recordPlan();
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function publish(plan) {
  if (!plan.isNewPackage && trustedPublisher) {
    try {
      return publishTarball(plan, "Trusted Publisher");
    } catch (error) {
      if (!token || !isNpmAuthFailure(error)) throw error;
      console.warn(
        `Trusted Publisher publish for ${plan.name}@${plan.version} was not authorized; falling back to NPM_TOKEN.`
      );
    }
  }
  return publishTarball(plan, "NPM_TOKEN");
}

function publishTarball({ name, slug, version, distTag }, authMode) {
  const tarball = join(releaseDir, "tarballs", `gamekits-${slug}-${version}.tgz`);
  const args = ["publish", tarball, "--tag", distTag, "--access", "public", "--registry", registry];
  if (authMode === "NPM_TOKEN") args.push("--userconfig", writeNpmTokenConfig(slug, "publish"));
  args.push("--loglevel", "warn");
  try {
    execFileSync("npm", args, { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    if (isNpmAlreadyPublished(error)) return "already-published";
    throw new Error(`${name}@${version} publish failed via ${authMode}: ${commandOutput(error)}`);
  }
  console.log(`published ${name}@${version} via ${authMode}`);
  return "published";
}

async function syncDeferredDistTags(plans) {
  for (const plan of plans) {
    const tags = plan.tagsToUpdate.filter((tag) => tag !== plan.distTag);
    if (tags.length > 0) await syncDistTags(plan, tags);
  }
}

async function syncDistTags(plan, tags) {
  const metadata = await fetchPackageMetadata(registry, plan.name);
  for (const tag of tags) {
    if (shouldUpdateDistTag(metadata?.["dist-tags"]?.[tag], plan.version)) {
      setDistTagWithToken(plan, tag);
    }
  }
  const gitHead = metadata?.versions?.[plan.version]?.gitHead;
  if (typeof gitHead === "string" && /^[a-f\d]{40,64}$/i.test(gitHead)) {
    plan.registryGitHead = gitHead;
  }
}

function setDistTagWithToken({ name, slug, version }, tag) {
  if (!token) {
    throw new Error(
      `Cannot set ${name}@${version} dist-tag "${tag}": NPM_TOKEN is not set. Trusted Publisher only authorizes publish.`
    );
  }
  const userConfigPath = writeNpmTokenConfig(slug, `${tag}.dist-tag`);
  try {
    execFileSync(
      "npm",
      [
        "dist-tag",
        "add",
        `${name}@${version}`,
        tag,
        "--registry",
        registry,
        "--userconfig",
        userConfigPath,
        "--loglevel",
        "warn"
      ],
      {
        encoding: "utf8",
        stdio: "pipe"
      }
    );
  } catch (error) {
    throw new Error(
      `Cannot set ${name}@${version} dist-tag "${tag}" via NPM_TOKEN: ${commandOutput(error)}`
    );
  }
  console.log(`tagged ${name}@${version} as ${tag} via NPM_TOKEN`);
}

function recordPlan() {
  if (planPath) writeReleasePlan(planPath, releasePlan);
}

function verifyTokenAuthentication(reason) {
  if (!token) {
    throw new Error(`Cannot ${reason}: NPM_TOKEN is not set.`);
  }

  const userConfigPath = writeNpmTokenConfig("preflight", "whoami");
  try {
    execFileSync(
      "npm",
      ["whoami", "--registry", registry, "--userconfig", userConfigPath, "--loglevel", "warn"],
      {
        encoding: "utf8",
        stdio: "pipe"
      }
    );
  } catch (error) {
    throw new Error(`Cannot ${reason}: NPM_TOKEN authentication failed: ${commandOutput(error)}`);
  }
}

function writeNpmTokenConfig(slug, purpose) {
  const configPath = join(workDir, `${slug}.${purpose}.npmrc`);
  const registryUrl = normalizedRegistryUrl();
  writeFileSync(
    configPath,
    [
      `registry=${registryUrl}`,
      `@gamekits:registry=${registryUrl}`,
      `${npmAuthConfigKey(registryUrl)}:_authToken=${token}`,
      ""
    ].join("\n")
  );
  return configPath;
}

function normalizedRegistryUrl() {
  const url = new URL(registry);
  if (!url.pathname.endsWith("/")) {
    url.pathname = `${url.pathname}/`;
  }
  return url.toString();
}

function npmAuthConfigKey(registryUrl) {
  const url = new URL(registryUrl);
  return `//${url.host}${url.pathname}`;
}

function hasTrustedPublisherEnvironment() {
  return Boolean(
    process.env.ACTIONS_ID_TOKEN_REQUEST_URL && process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN
  );
}

function resolveToken() {
  const envToken = process.env.NPM_TOKEN?.trim();
  if (envToken) {
    return envToken;
  }

  if (process.stdin.isTTY) {
    return undefined;
  }

  try {
    return readFileSync(0, "utf8").trim() || undefined;
  } catch {
    return undefined;
  }
}

function isNpmAlreadyPublished(error) {
  const output = commandOutput(error).toLowerCase();
  return (
    output.includes("cannot modify pre-existing version") ||
    output.includes("cannot publish over") ||
    output.includes("previously published versions") ||
    output.includes("epublishconflict")
  );
}

function isNpmAuthFailure(error) {
  const output = commandOutput(error).toLowerCase();
  const status = String(error.status ?? "");
  return (
    ["401", "403", "404"].includes(status) ||
    output.includes("e401") ||
    output.includes("e403") ||
    output.includes("e404") ||
    output.includes("eneedauth") ||
    output.includes("not authorized") ||
    output.includes("not found") ||
    output.includes("you must be logged in") ||
    output.includes("trusted publishing") ||
    output.includes("oidc")
  );
}

function commandOutput(error) {
  return [error?.stdout, error?.stderr, error?.message]
    .filter(Boolean)
    .map((value) => (Buffer.isBuffer(value) ? value.toString("utf8") : String(value)))
    .join("\n");
}
