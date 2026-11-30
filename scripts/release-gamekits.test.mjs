import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createReleasePlan, writeReleasePlan } from "./release-plan.mjs";
import { readPublishableWorkspacePackages } from "./release-workspace-state.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packages = readPublishableWorkspacePackages(root);
const sourceCommit = "a".repeat(40);

function fixture(t, { slug = "core", metadata, plan, version, sha = sourceCommit } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gamekits-driver-test-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const planPath = join(dir, "release-plan.json");
  if (plan) writeReleasePlan(planPath, plan);
  t.mock.property(process, "env", {
    GITHUB_SHA: sha,
    GAMEKITS_RELEASE_DIR: dir,
    GAMEKITS_PUBLISH_PACKAGES: slug,
    GAMEKITS_NPM_REGISTRY: "https://registry.invalid",
    ...(version !== undefined ? { GAMEKITS_RELEASE_VERSION: version } : {}),
    ...(plan ? { GAMEKITS_RELEASE_PLAN: planPath } : {})
  });
  const commands = [];
  const exec = t.mock.method(childProcess, "execFileSync", (command, args, options) => {
    if (command === "git") return sourceCommit;
    commands.push({ command, args, env: options.env });
  });
  syncBuiltinESMExports();
  t.after(() => {
    exec.mock.restore();
    syncBuiltinESMExports();
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    const entry = packages.find((candidate) => candidate.name === name);
    const value = entry.slug === slug ? metadata : published(entry.version);
    return value === undefined ? new Response("not found", { status: 404 }) : Response.json(value);
  });
  return {
    run: () => import(`./release-gamekits.mjs?fixture=${encodeURIComponent(dir)}`),
    check: () => import(`./check-release-needed.mjs?fixture=${encodeURIComponent(dir)}`),
    commands,
    planPath
  };
}

function published(version) {
  return { versions: { [version]: {} }, "dist-tags": { alpha: version } };
}

test("a completed release does not run verification, package builds or publish", async (t) => {
  const { run, commands } = fixture(t, {
    metadata: published(packages.find((entry) => entry.slug === "core").version)
  });
  await run();
  assert.deepEqual(commands, []);
});

test("a new leaf verifies its selected package then publishes the same saved plan", async (t) => {
  const { run, commands, planPath } = fixture(t, { slug: "workspace" });
  await run();
  assert.deepEqual(
    commands.map(({ args }) => args),
    [
      ["pnpm", "verify:release:gamekits"],
      ["pnpm", "publish:release:gamekits"]
    ]
  );
  assert.equal(commands[0].env.GAMEKITS_RELEASE_PACKAGES, "workspace");
  assert.equal(commands[0].env.GAMEKITS_RELEASE_PLAN, planPath);
  assert.equal(commands[1].env.GAMEKITS_RELEASE_PLAN, planPath);
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  assert.deepEqual(
    plan.packages.map((entry) => entry.slug),
    ["workspace"]
  );
  assert.equal(
    plan.packages[0].version,
    packages.find((entry) => entry.slug === "workspace").version
  );
});

test("tag-only repair skips verification and builds", async (t) => {
  const version = packages.find((entry) => entry.slug === "core").version;
  const { run, commands } = fixture(t, {
    metadata: { versions: { [version]: {} }, "dist-tags": {} }
  });
  await run();
  assert.deepEqual(
    commands.map(({ args }) => args),
    [["pnpm", "publish:release:gamekits"]]
  );
});

test("a saved empty plan is a no-op rather than publishing all workspace packages", async (t) => {
  const plan = await createReleasePlan({
    packages: [],
    sourceCommit,
    registry: "https://registry.invalid"
  });
  const { run, commands } = fixture(t, { plan, slug: undefined });
  delete process.env.GAMEKITS_PUBLISH_PACKAGES;
  await run();
  assert.deepEqual(commands, []);
});

test("saved plans cannot bypass explicit version validation", async (t) => {
  const plan = await createReleasePlan({
    packages: [packages.find((entry) => entry.slug === "core")],
    sourceCommit,
    registry: "https://registry.invalid",
    fetchMetadata: async () => undefined
  });
  const { run, commands } = fixture(t, { plan, version: "99.0.0" });
  await assert.rejects(run, /cannot be overridden/);
  assert.deepEqual(commands, []);
});

test("refuses a GITHUB_SHA that does not match the actual checkout", async (t) => {
  const { run, commands } = fixture(t, { sha: "b".repeat(40) });
  await assert.rejects(run, /does not match checked out commit/);
  assert.deepEqual(commands, []);
});

test("the pre-install registry check writes per-package selection and versions", async (t) => {
  const { check, commands, planPath } = fixture(t, { slug: "workspace" });
  await check();
  assert.deepEqual(commands, []);
  const plan = JSON.parse(readFileSync(planPath, "utf8"));
  assert.equal(plan.sourceCommit, sourceCommit);
  assert.deepEqual(
    plan.packages.map(({ slug, version, action }) => ({ slug, version, action })),
    [
      {
        slug: "workspace",
        version: packages.find((entry) => entry.slug === "workspace").version,
        action: "publish"
      }
    ]
  );
});
