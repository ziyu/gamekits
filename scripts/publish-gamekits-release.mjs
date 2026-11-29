import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseAdditionalDistTags,
  resolveRequiredDistTags,
  validateDistTagPolicy
} from "./release-dist-tags.mjs";
import { fetchPackageMetadata } from "./release-registry.mjs";
import {
  assertLockstepWorkspaceState,
  assertPreparedReleaseState
} from "./release-workspace-state.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const workspaceVersion = JSON.parse(
  readFileSync(join(root, "packages", "core", "package.json"), "utf8")
).version;
const version = process.env.GAMEKITS_RELEASE_VERSION ?? workspaceVersion;
const releaseDir = process.env.GAMEKITS_RELEASE_DIR ?? "/private/tmp/gamekits-wave2-release";
const registry = process.env.GAMEKITS_NPM_REGISTRY ?? "https://registry.npmjs.org";
const distTag = process.env.GAMEKITS_NPM_TAG ?? "alpha";
const additionalDistTags = parseAdditionalDistTags(process.env.GAMEKITS_NPM_ADDITIONAL_TAGS);
validateDistTagPolicy({ additionalDistTags, distTag, version });
assertLockstepWorkspaceState({ releaseVersion: version, root });
const packages = resolvePackages();
const trustedPublisher = hasTrustedPublisherEnvironment();
const token = resolveToken();

if (packages.length === 0) {
  throw new Error("No packages to publish.");
}

assertPreparedReleaseState({
  packageSlugs: packages,
  releaseDir,
  releaseVersion: version
});

if (!trustedPublisher && !token) {
  throw new Error(
    "Missing npm authorization. Configure npm Trusted Publisher/OIDC for this workflow, or set NPM_TOKEN/pass a token on stdin."
  );
}

const workDir = mkdtempSync(join(tmpdir(), "gamekits-publish-"));

function publish(plan) {
  if (!plan.isNewPackage && trustedPublisher) {
    try {
      return publishTarball(plan, "Trusted Publisher");
    } catch (error) {
      if (!token || !isNpmAuthFailure(error)) throw error;
      console.warn(
        `Trusted Publisher publish for ${plan.name}@${version} was not authorized; falling back to NPM_TOKEN.`
      );
    }
  }
  return publishTarball(plan, "NPM_TOKEN");
}

function publishTarball({ name, slug }, authMode) {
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

try {
  const packagePlans = await resolvePackagePlans(packages);
  const newPackagePlans = packagePlans.filter((plan) => plan.isNewPackage);
  const orderedPackagePlans = orderPackagePlans(packagePlans);

  console.log(`Publishing ${packages.length} package(s) to npm dist-tag "${distTag}".`);
  if (trustedPublisher) {
    console.log(
      "Trusted Publisher/OIDC environment detected; using it for existing packages when possible."
    );
  } else {
    console.log("Trusted Publisher/OIDC environment not detected; using NPM_TOKEN publish.");
  }
  if (newPackagePlans.length > 0) {
    const names = newPackagePlans.map((plan) => plan.name).join(", ");
    if (!token) {
      throw new Error(
        `New npm package(s) require NPM_TOKEN bootstrap before Trusted Publisher can be configured: ${names}.`
      );
    }

    verifyTokenAuthentication(`bootstrap new npm package(s): ${names}`);
    console.log(
      `Bootstrapping new npm package(s) with NPM_TOKEN before existing packages: ${names}.`
    );
  } else if (!trustedPublisher && token) {
    verifyTokenAuthentication("publish packages without Trusted Publisher/OIDC");
  }

  for (const plan of orderedPackagePlans) {
    // A successful npm publish --tag writes the version and its primary tag together.
    if (!plan.versionExists && publish(plan) === "published") continue;
    console.log(`${plan.name}@${version} already exists`);
    if (!plan.primaryTagCurrent) await syncDistTags(plan.name, [distTag]);
  }
  await syncDeferredDistTags(orderedPackagePlans);
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

async function syncDeferredDistTags(plans) {
  const tags = resolveRequiredDistTags({ additionalDistTags, distTag }).filter(
    (tag) => tag !== distTag
  );
  if (tags.length === 0) return;
  for (const { name } of plans) await syncDistTags(name, tags);
}

async function syncDistTags(name, tags) {
  const metadata = await fetchPackageMetadata(registry, name);
  for (const tag of tags) {
    if (metadata?.["dist-tags"]?.[tag] !== version) setDistTagWithToken(name, tag);
  }
}

function setDistTagWithToken(name, tag) {
  if (!token) {
    throw new Error(
      `Cannot set ${name}@${version} dist-tag "${tag}": Trusted Publisher only authorizes publish. NPM_TOKEN is not set. Configure a token with write access to this package in npm-release.`
    );
  }

  const userConfigPath = writeNpmTokenConfig(nameToSlug(name), `${tag}.dist-tag`);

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
    if (isNpmAuthFailure(error)) {
      throw new Error(
        `Cannot set ${name}@${version} dist-tag "${tag}": npm rejected NPM_TOKEN. Configure a valid token with write access to this package in npm-release. ${commandOutput(error)}`
      );
    }
    throw new Error(
      `${name}@${version} dist-tag "${tag}" failed via NPM_TOKEN: ${commandOutput(error)}`
    );
  }

  console.log(`tagged ${name}@${version} as ${tag} via NPM_TOKEN`);
}

function nameToSlug(name) {
  return name.replace(/^@/, "").replace(/\W+/g, "-");
}

async function resolvePackagePlans(slugs) {
  const plans = [];
  for (const slug of slugs) {
    const name = `@gamekits/${slug}`;
    const metadata = await fetchPackageMetadata(registry, name);
    plans.push({
      isNewPackage: metadata === undefined,
      versionExists: Boolean(metadata?.versions?.[version]),
      primaryTagCurrent: metadata?.["dist-tags"]?.[distTag] === version,
      name,
      slug
    });
  }

  return plans;
}

function orderPackagePlans(plans) {
  return [...plans].sort((a, b) => {
    if (a.isNewPackage !== b.isNewPackage) {
      return a.isNewPackage ? -1 : 1;
    }

    return a.slug.localeCompare(b.slug);
  });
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

function resolvePackages() {
  const explicitPackages = process.env.GAMEKITS_PUBLISH_PACKAGES;
  if (explicitPackages) {
    return explicitPackages
      .split(",")
      .map((slug) => slug.trim())
      .filter(Boolean);
  }

  const packagesDir = join(releaseDir, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }

  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}
