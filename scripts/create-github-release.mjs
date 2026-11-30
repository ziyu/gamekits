import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);

export async function createGithubReleases({
  root,
  plan,
  repository,
  token,
  dryRun = false,
  fetchImpl = fetch,
  log = console.log
}) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository ?? "")) {
    throw new Error("Missing or invalid GitHub repository. Set GITHUB_REPOSITORY.");
  }
  if (!token && !dryRun) throw new Error("Missing GitHub token. Set GITHUB_TOKEN.");

  const result = { created: [], existing: [], legacy: [] };
  const request = (method, path, options) => github({ token, fetchImpl }, method, path, options);

  for (const entry of plan.packages) {
    const tagName = `${entry.name}@${entry.version}`;
    if (!entry.versionExists && !entry.published && !(dryRun && entry.action === "publish")) {
      throw new Error(
        `Cannot create ${tagName}: the release plan does not confirm npm publication.`
      );
    }

    // Old lockstep releases remain valid historical records. A newly added package
    // with the same version is not covered unless it existed at that legacy tag.
    const legacyTag = `v${entry.version}`;
    const legacySha = localTagCommit(root, legacyTag);
    if (legacySha && packageVersionAt(root, legacySha, entry.slug) === entry.version) {
      log(`${tagName} is already covered by legacy tag ${legacyTag}.`);
      result.legacy.push(tagName);
      continue;
    }

    if (dryRun) {
      const targetSha = localTagCommit(root, tagName) ?? releaseSourceCommit(root, plan, entry);
      log(`Would ensure Git tag ${tagName} at ${targetSha} and its GitHub Release.`);
      continue;
    }

    const targetSha = await ensureTag({ root, plan, entry, repository, request, log });
    const created = await ensureRelease({ entry, repository, targetSha, request, log });
    result[created ? "created" : "existing"].push(tagName);
  }

  return result;
}

async function ensureTag({ root, plan, entry, repository, request, log }) {
  const tagName = `${entry.name}@${entry.version}`;
  const ref = await request(
    "GET",
    `/repos/${repository}/git/ref/tags/${encodeURIComponent(tagName)}`,
    {
      okStatuses: [200, 404]
    }
  );

  if (ref.status === 200) {
    const existingSha = await peelTagCommit(repository, ref.body.object, request);
    if (packageVersionAt(root, existingSha, entry.slug) !== entry.version) {
      throw new Error(
        `Git tag ${tagName} does not identify this package version; refusing to move it.`
      );
    }
    if (entry.registryGitHead && existingSha !== entry.registryGitHead) {
      throw new Error(
        `Git tag ${tagName} points to ${existingSha}, but npm records ${entry.registryGitHead}; refusing to move it.`
      );
    }
    log(`Git tag ${tagName} already exists at ${existingSha}.`);
    return existingSha;
  }

  const targetSha = releaseSourceCommit(root, plan, entry);
  await request("POST", `/repos/${repository}/git/refs`, {
    body: { ref: `refs/tags/${tagName}`, sha: targetSha },
    okStatuses: [201]
  });
  log(`Created Git tag ${tagName}.`);
  return targetSha;
}

async function ensureRelease({ entry, repository, targetSha, request, log }) {
  const tagName = `${entry.name}@${entry.version}`;
  const release = await request(
    "GET",
    `/repos/${repository}/releases/tags/${encodeURIComponent(tagName)}`,
    {
      okStatuses: [200, 404]
    }
  );
  if (release.status === 200) {
    log(`GitHub Release ${tagName} already exists.`);
    return false;
  }

  await request("POST", `/repos/${repository}/releases`, {
    body: {
      tag_name: tagName,
      target_commitish: targetSha,
      name: `${entry.name} ${entry.version}`,
      body: [
        `Published \`${entry.name}@${entry.version}\`.`,
        "",
        `npm dist-tag: \`${entry.distTag}\``,
        "",
        `Source commit: \`${targetSha}\``
      ].join("\n"),
      draft: false,
      prerelease: entry.version.includes("-") || entry.distTag !== "latest"
    },
    okStatuses: [201]
  });
  log(`Created GitHub Release ${tagName}.`);
  return true;
}

async function peelTagCommit(repository, object, request) {
  for (let depth = 0; depth < 10; depth += 1) {
    if (object?.type === "commit" && /^[a-f\d]{40,64}$/i.test(object.sha)) return object.sha;
    if (object?.type !== "tag" || !/^[a-f\d]{40,64}$/i.test(object.sha)) break;
    const response = await request("GET", `/repos/${repository}/git/tags/${object.sha}`);
    object = response.body.object;
  }
  throw new Error("GitHub tag does not resolve to a commit.");
}

function releaseSourceCommit(root, plan, entry) {
  const knownSource = entry.registryGitHead ?? (entry.published ? plan.sourceCommit : undefined);
  if (knownSource) {
    if (packageVersionAt(root, knownSource, entry.slug) !== entry.version) {
      throw new Error(
        `Source commit ${knownSource} does not contain ${entry.name}@${entry.version}.`
      );
    }
    return knownSource;
  }

  // A retry after npm succeeded may run from an unrelated later commit. Recover
  // the version's introduction rather than attributing its source to that HEAD.
  const commits = git(root, [
    "log",
    "--first-parent",
    "--format=%H",
    plan.sourceCommit,
    "--",
    `packages/${entry.slug}/package.json`
  ])
    .split("\n")
    .filter(Boolean);
  let introducedAt;
  for (const commit of commits) {
    if (packageVersionAt(root, commit, entry.slug) !== entry.version) break;
    introducedAt = commit;
  }
  if (!introducedAt) {
    throw new Error(
      `Cannot locate the source of ${entry.name}@${entry.version}; fetch complete git history.`
    );
  }
  return introducedAt;
}

function localTagCommit(root, tag) {
  return git(root, ["rev-parse", "--verify", `refs/tags/${tag}^{commit}`], true);
}

function packageVersionAt(root, commit, slug) {
  const content = git(root, ["show", `${commit}:packages/${slug}/package.json`], true);
  return content === undefined ? undefined : JSON.parse(content).version;
}

async function github({ token, fetchImpl }, method, path, options = {}) {
  const response = await fetchImpl(`https://api.github.com${path}`, {
    method,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28"
    },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!(options.okStatuses ?? [200]).includes(response.status)) {
    throw new Error(`${method} ${path} failed with HTTP ${response.status}: ${text}`);
  }
  return { status: response.status, body };
}

function git(root, args, allowMissing = false) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();
  } catch (error) {
    if (allowMissing && error.status === 128) return undefined;
    throw error;
  }
}

async function main() {
  const { readReleasePlan } = await import("./release-plan.mjs");
  const { assertWorkspaceReleaseState } = await import("./release-workspace-state.mjs");
  const root = dirname(dirname(scriptPath));
  const path = process.env.GAMEKITS_RELEASE_PLAN;
  if (!path) throw new Error("Missing GAMEKITS_RELEASE_PLAN. Run check-release-needed.mjs first.");
  if (process.env.GAMEKITS_GIT_TAG || process.env.GAMEKITS_GITHUB_RELEASE_NAME) {
    throw new Error(
      "GitHub releases use per-package names and tags; global tag/name overrides are not supported."
    );
  }
  const plan = readReleasePlan(path, {
    packages: assertWorkspaceReleaseState({ root }),
    sourceCommit: git(root, ["rev-parse", "HEAD"])
  });
  await createGithubReleases({
    root,
    plan,
    repository: process.env.GITHUB_REPOSITORY ?? process.env.GAMEKITS_GITHUB_REPOSITORY,
    token: process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN,
    dryRun: process.env.GAMEKITS_GITHUB_RELEASE_DRY_RUN === "1"
  });
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) await main();
