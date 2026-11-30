import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  assertReleasePlanSelection,
  compareVersions,
  createReleasePlan,
  orderReleasePackages,
  parsePackageSlugs,
  readReleasePlan,
  selectReleasePackages,
  writeReleasePlan
} from "./release-plan.mjs";

function pkg(slug, version, manifest = {}) {
  return { name: `@gamekits/${slug}`, slug, version, manifest };
}

function published(version, tag = "alpha") {
  return { versions: { [version]: {} }, "dist-tags": { [tag]: version } };
}

function metadataReader(values) {
  return async (_registry, name) => values[name];
}

test("plans a new leaf independently of unchanged dependencies and unrelated packages", async () => {
  const packages = [
    pkg("core", "0.1.0-alpha.11"),
    pkg("data", "0.1.0-alpha.9"),
    pkg("workspace", "0.1.0-alpha.0", {
      dependencies: { "@gamekits/core": "workspace:*", "@gamekits/data": "workspace:*" }
    })
  ];
  const plan = await createReleasePlan({
    packages,
    fetchMetadata: metadataReader({
      "@gamekits/core": published("0.1.0-alpha.11"),
      "@gamekits/data": published("0.1.0-alpha.9")
    })
  });
  assert.deepEqual(
    plan.packages.map(({ slug, version, action }) => ({ slug, version, action })),
    [
      { slug: "core", version: "0.1.0-alpha.11", action: "none" },
      { slug: "data", version: "0.1.0-alpha.9", action: "none" },
      { slug: "workspace", version: "0.1.0-alpha.0", action: "publish" }
    ]
  );
  assert.equal(plan.packages[2].isNewPackage, true);
});

test("infers each version's own dist-tag and isolates stale tags from uploads", async () => {
  const plan = await createReleasePlan({
    packages: [pkg("core", "1.0.0"), pkg("data", "2.0.0-beta.4")],
    fetchMetadata: metadataReader({
      "@gamekits/core": published("1.0.0", "latest"),
      "@gamekits/data": { versions: { "2.0.0-beta.4": {} }, "dist-tags": { beta: "2.0.0-beta.3" } }
    })
  });
  assert.deepEqual(
    plan.packages.map(({ action, distTag }) => ({ action, distTag })),
    [
      { action: "none", distTag: "latest" },
      { action: "retag", distTag: "beta" }
    ]
  );
});

test("retains published metadata for GitHub recovery when npm has no work", async () => {
  const gitHead = "a".repeat(40);
  const plan = await createReleasePlan({
    packages: [pkg("core", "1.0.0")],
    sourceCommit: "b".repeat(40),
    fetchMetadata: metadataReader({
      "@gamekits/core": { ...published("1.0.0", "latest"), versions: { "1.0.0": { gitHead } } }
    })
  });
  assert.equal(plan.packages[0].action, "none");
  assert.equal(plan.packages[0].registryGitHead, gitHead);
});

test("rejects an explicit selection with an unpublished exact internal dependency", async () => {
  const core = pkg("core", "1.1.0");
  const data = pkg("data", "2.0.0", { dependencies: { "@gamekits/core": "workspace:*" } });
  await assert.rejects(
    createReleasePlan({
      packages: [data],
      workspacePackages: [core, data],
      fetchMetadata: metadataReader({})
    }),
    /requires unpublished @gamekits\/core@1\.1\.0/
  );
  const plan = await createReleasePlan({
    packages: [data],
    workspacePackages: [core, data],
    fetchMetadata: metadataReader({ "@gamekits/core": published("1.1.0", "latest") })
  });
  assert.deepEqual(
    plan.packages.map((entry) => entry.slug),
    ["data"]
  );
});

test("does not require optional peer or development-only dependency uploads", async () => {
  const core = pkg("core", "1.1.0");
  const data = pkg("data", "2.0.0", {
    peerDependencies: { "@gamekits/core": "workspace:*" },
    peerDependenciesMeta: { "@gamekits/core": { optional: true } },
    devDependencies: { "@gamekits/core": "workspace:*" }
  });
  const plan = await createReleasePlan({
    packages: [data],
    workspacePackages: [core, data],
    fetchMetadata: metadataReader({})
  });
  assert.equal(plan.packages.length, 1);
});

test("invalid, empty and duplicate explicit selectors cannot broaden to every package", () => {
  const packages = [pkg("core", "1.0.0"), pkg("data", "1.0.0")];
  for (const value of ["", " ", ",", "core,", "core,core", "../core", "private-package"]) {
    assert.throws(() => selectReleasePackages(packages, { GAMEKITS_PUBLISH_PACKAGES: value }));
  }
  assert.equal(parsePackageSlugs(undefined), undefined);
  assert.deepEqual(
    selectReleasePackages(packages, { GAMEKITS_PUBLISH_PACKAGES: "core" }).map(
      (entry) => entry.slug
    ),
    ["core"]
  );
  assert.throws(
    () => selectReleasePackages(packages, { GAMEKITS_RELEASE_VERSION: "9.0.0" }),
    /cannot be overridden/
  );
});

test("refuses prerelease latest and never regresses newer tags", async () => {
  const packages = [pkg("core", "1.0.0-alpha.2")];
  await assert.rejects(
    createReleasePlan({ packages, distTag: "latest", fetchMetadata: metadataReader({}) }),
    /prerelease/
  );
  await assert.rejects(
    createReleasePlan({
      packages,
      additionalDistTags: ["latest"],
      fetchMetadata: metadataReader({})
    }),
    /prerelease/
  );
  const metadata = { versions: { "1.0.0-alpha.2": {} }, "dist-tags": { alpha: "1.0.0-alpha.10" } };
  const plan = await createReleasePlan({
    packages,
    fetchMetadata: metadataReader({ "@gamekits/core": metadata })
  });
  assert.equal(plan.packages[0].action, "none");
  delete metadata.versions["1.0.0-alpha.2"];
  await assert.rejects(
    createReleasePlan({ packages, fetchMetadata: metadataReader({ "@gamekits/core": metadata }) }),
    /newer version/
  );
});

test("semver precedence compares numeric prereleases, stable releases and build metadata", () => {
  for (const [left, right] of [
    ["0.1.0-alpha.9", "0.1.0-alpha.11"],
    ["1.0.0-alpha", "1.0.0-alpha.1"],
    ["1.0.0-1", "1.0.0-alpha"],
    ["1.0.0-rc.1", "1.0.0"],
    ["1.0.0", "2.0.0-alpha.0"]
  ]) {
    assert.equal(compareVersions(left, right), -1);
    assert.equal(compareVersions(right, left), 1);
  }
  assert.equal(compareVersions("1.0.0+build.1", "1.0.0+build.2"), 0);
  assert.throws(() => compareVersions("1.0.0-alpha.01", "1.0.0"), /Invalid release version/);
});

test("published targets follow dependency order without adding verification-only dependencies", () => {
  const core = pkg("core", "1.0.0");
  const data = pkg("data", "1.0.0", { dependencies: { "@gamekits/core": "workspace:*" } });
  const workspace = pkg("workspace", "1.0.0", {
    dependencies: { "@gamekits/data": "workspace:*" }
  });
  assert.deepEqual(
    orderReleasePackages([workspace, core], [workspace, core, data]).map((entry) => entry.slug),
    ["core", "workspace"]
  );
  core.manifest.dependencies = { "@gamekits/workspace": "workspace:*" };
  assert.throws(() => orderReleasePackages([workspace, core], [workspace, core, data]), /Circular/);
});

test("saved plans preserve empty selection and reject stale commits, manifests and explicit overrides", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "gamekits-plan-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const path = join(root, "plan.json");
  const packages = [pkg("core", "1.0.0")];
  const plan = await createReleasePlan({
    packages,
    sourceCommit: "a".repeat(40),
    fetchMetadata: metadataReader({})
  });
  writeReleasePlan(path, plan);
  assert.deepEqual(readReleasePlan(path, { packages }), plan);
  assert.throws(() => readReleasePlan(path, { sourceCommit: "b".repeat(40) }), /belongs to/);
  assert.throws(() => readReleasePlan(path, { registry: "https://registry.invalid" }), /registry/);
  assert.throws(
    () => readReleasePlan(path, { packages: [pkg("core", "2.0.0")] }),
    /does not match/
  );
  assert.throws(
    () => assertReleasePlanSelection(plan, packages, { GAMEKITS_PUBLISH_PACKAGES: "" }),
    /non-empty/
  );
  assert.throws(
    () => assertReleasePlanSelection(plan, packages, { GAMEKITS_RELEASE_VERSION: "2.0.0" }),
    /cannot be overridden/
  );
  plan.packages = [];
  writeReleasePlan(path, plan);
  assert.deepEqual(readReleasePlan(path, { packages }).packages, []);
});
