import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createGithubReleases } from "./create-github-release.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gamekits-github-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "user.name=GameKits tests",
        "-c",
        "user.email=tests@example.invalid",
        ...args
      ],
      { cwd: root, encoding: "utf8", stdio: "pipe" }
    ).trim();
  git("init", "--quiet");
  const write = (path, value) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), value);
  };
  return {
    root,
    git,
    write,
    package(slug, version, extra = {}) {
      write(
        `packages/${slug}/package.json`,
        JSON.stringify({ name: `@gamekits/${slug}`, version, ...extra }, null, 2)
      );
    },
    commit() {
      git("add", ".");
      git("commit", "--quiet", "-m", "Change fixture");
      return git("rev-parse", "HEAD");
    }
  };
}

function githubFixture() {
  const tags = new Map();
  const releases = new Map();
  const annotatedTags = new Map();
  const requests = [];
  return {
    tags,
    releases,
    annotatedTags,
    requests,
    async fetchImpl(url, options) {
      const path = decodeURIComponent(new URL(url).pathname).replace("/repos/ziyu/gamekits", "");
      const body = options.body ? JSON.parse(options.body) : undefined;
      requests.push({ method: options.method, path, body });
      let status = 200;
      let value = {};
      if (options.method === "GET" && path.startsWith("/git/ref/tags/")) {
        const object = tags.get(path.slice("/git/ref/tags/".length));
        if (object) value = { object };
        else status = 404;
      } else if (options.method === "POST" && path === "/git/refs") {
        tags.set(body.ref.slice("refs/tags/".length), { type: "commit", sha: body.sha });
        status = 201;
      } else if (options.method === "GET" && path.startsWith("/git/tags/")) {
        value = { object: annotatedTags.get(path.slice("/git/tags/".length)) };
      } else if (options.method === "GET" && path.startsWith("/releases/tags/")) {
        value = releases.get(path.slice("/releases/tags/".length));
        if (!value) status = 404;
      } else if (options.method === "POST" && path === "/releases") {
        releases.set(body.tag_name, body);
        status = 201;
      } else {
        throw new Error(`Unexpected request: ${options.method} ${path}`);
      }
      return new Response(JSON.stringify(value ?? {}), { status });
    }
  };
}

function entry(slug, version, extra = {}) {
  return {
    name: `@gamekits/${slug}`,
    slug,
    version,
    distTag: version.includes("-") ? "alpha" : "latest",
    versionExists: true,
    action: "none",
    ...extra
  };
}

function run(repo, github, entries, sourceCommit = repo.git("rev-parse", "HEAD")) {
  return createGithubReleases({
    root: repo.root,
    plan: { schemaVersion: 1, sourceCommit, packages: entries },
    repository: "ziyu/gamekits",
    token: "fixture-token",
    fetchImpl: github.fetchImpl,
    log() {}
  });
}

test("creates independent package tags and release bodies with each manifest version", async (t) => {
  const repo = fixture(t);
  repo.package("core", "1.0.0");
  repo.package("workspace", "0.1.0-alpha.12");
  const sourceCommit = repo.commit();
  const github = githubFixture();
  const result = await run(repo, github, [
    entry("core", "1.0.0", { published: true }),
    entry("workspace", "0.1.0-alpha.12", { published: true })
  ]);
  assert.deepEqual(result.created, ["@gamekits/core@1.0.0", "@gamekits/workspace@0.1.0-alpha.12"]);
  assert.equal(github.tags.get("@gamekits/core@1.0.0").sha, sourceCommit);
  assert.equal(github.releases.get("@gamekits/core@1.0.0").prerelease, false);
  assert.equal(github.releases.get("@gamekits/workspace@0.1.0-alpha.12").prerelease, true);
  assert.match(
    github.releases.get("@gamekits/workspace@0.1.0-alpha.12").body,
    /@gamekits\/workspace@0\.1\.0-alpha\.12/
  );
});

test("keeps an existing package tag at its original commit and recovers a missing release", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.12");
  const original = repo.commit();
  repo.write("README.md", "Unrelated documentation\n");
  const later = repo.commit();
  const github = githubFixture();
  const tag = "@gamekits/workspace@0.1.0-alpha.12";
  github.tags.set(tag, { type: "commit", sha: original });
  await run(repo, github, [entry("workspace", "0.1.0-alpha.12")], later);
  assert.equal(github.releases.get(tag).target_commitish, original);
  assert.equal(
    github.requests.filter((request) => request.method === "POST" && request.path === "/git/refs")
      .length,
    0
  );
  const again = await run(repo, github, [entry("workspace", "0.1.0-alpha.12")], later);
  assert.deepEqual(again.existing, [tag]);
  assert.equal(github.requests.filter((request) => request.method === "POST").length, 1);
});

test("recovers the version introduction commit instead of tagging an unrelated later HEAD", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.11");
  repo.commit();
  repo.package("workspace", "0.1.0-alpha.12");
  const versionCommit = repo.commit();
  repo.package("workspace", "0.1.0-alpha.12", { description: "Metadata update" });
  repo.commit();
  repo.write("README.md", "Documentation update\n");
  repo.commit();
  const github = githubFixture();
  await run(repo, github, [entry("workspace", "0.1.0-alpha.12")]);
  assert.equal(github.tags.get("@gamekits/workspace@0.1.0-alpha.12").sha, versionCommit);
});

test("preserves legacy lockstep releases without covering a package added after the legacy tag", async (t) => {
  const repo = fixture(t);
  repo.package("core", "0.1.0-alpha.11");
  repo.commit();
  repo.git("tag", "v0.1.0-alpha.11");
  repo.package("workspace", "0.1.0-alpha.11");
  const sourceCommit = repo.commit();
  const github = githubFixture();
  const result = await run(repo, github, [
    entry("core", "0.1.0-alpha.11"),
    entry("workspace", "0.1.0-alpha.11", { published: true })
  ]);
  assert.deepEqual(result.legacy, ["@gamekits/core@0.1.0-alpha.11"]);
  assert.deepEqual(result.created, ["@gamekits/workspace@0.1.0-alpha.11"]);
  assert.equal(github.tags.get("@gamekits/workspace@0.1.0-alpha.11").sha, sourceCommit);
  assert.equal(
    github.requests.some((request) => request.path.includes("@gamekits/core@")),
    false
  );
});

test("uses npm gitHead when publication happened after the version introduction", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.12");
  repo.commit();
  repo.write("packages/workspace/src/index.ts", "export const repaired = true;\n");
  const actualSource = repo.commit();
  repo.write("README.md", "Later documentation\n");
  repo.commit();
  const github = githubFixture();
  await run(repo, github, [
    entry("workspace", "0.1.0-alpha.12", { registryGitHead: actualSource })
  ]);
  assert.equal(github.tags.get("@gamekits/workspace@0.1.0-alpha.12").sha, actualSource);
});

test("refuses an unconfirmed npm publication before writing GitHub state", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.12");
  repo.commit();
  const github = githubFixture();
  await assert.rejects(
    run(repo, github, [
      entry("workspace", "0.1.0-alpha.12", {
        versionExists: false,
        action: "publish"
      })
    ]),
    /does not confirm npm publication/
  );
  assert.equal(github.requests.length, 0);
});

test("refuses a conflicting existing package tag instead of moving it", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.12");
  const original = repo.commit();
  repo.write("packages/workspace/src/index.ts", "export const changed = true;\n");
  const different = repo.commit();
  const github = githubFixture();
  github.tags.set("@gamekits/workspace@0.1.0-alpha.12", { type: "commit", sha: original });
  await assert.rejects(
    run(repo, github, [
      entry("workspace", "0.1.0-alpha.12", {
        registryGitHead: different
      })
    ]),
    /refusing to move it/
  );
  assert.equal(
    github.requests.some((request) => request.method !== "GET"),
    false
  );
});

test("recovers a release for an existing annotated package tag", async (t) => {
  const repo = fixture(t);
  repo.package("workspace", "0.1.0-alpha.12");
  const sourceCommit = repo.commit();
  const github = githubFixture();
  const tag = "@gamekits/workspace@0.1.0-alpha.12";
  const annotation = "a".repeat(40);
  github.tags.set(tag, { type: "tag", sha: annotation });
  github.annotatedTags.set(annotation, { type: "commit", sha: sourceCommit });
  await run(repo, github, [entry("workspace", "0.1.0-alpha.12")]);
  assert.equal(github.releases.get(tag).target_commitish, sourceCommit);
  assert.equal(
    github.requests.some((request) => request.method === "POST" && request.path === "/git/refs"),
    false
  );
});
