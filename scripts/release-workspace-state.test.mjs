import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, test } from "node:test";
import {
  assertWorkspaceReleaseState,
  assertPreparedReleaseState,
  readPublishableWorkspacePackages,
  resolvePublishDependencyRange,
  resolveReleasePackages,
  validateWorkspaceReleaseState
} from "./release-workspace-state.mjs";

const repositoryRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const temporaryRoots = [];
const independentConfig = { fixed: [], linked: [], ignore: [] };

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) rmSync(root, { force: true, recursive: true });
});

test("the repository versions public packages independently", () => {
  const packages = assertWorkspaceReleaseState({ root: repositoryRoot });
  assert.ok(packages.length > 0);
  assert.equal(new Set(packages.map(({ name }) => name)).size, packages.length);
});

test("a newly added package can have a different version from its dependencies", () => {
  const packages = [
    packageEntry("core", "0.1.0-alpha.11"),
    packageEntry("workspace", "0.1.0-alpha.10", {
      dependencies: { "@gamekits/core": "workspace:*" }
    })
  ];
  assert.deepEqual(
    validateWorkspaceReleaseState({ changesetConfig: independentConfig, packages }),
    []
  );
});

test("rejects version coupling, ignored public packages and invalid versions", () => {
  const issues = validateWorkspaceReleaseState({
    changesetConfig: {
      fixed: [["@gamekits/core"]],
      linked: [["@gamekits/core"]],
      ignore: ["@gamekits/core"]
    },
    packages: [packageEntry("core", "0.1.0-alpha.01")]
  });
  assert.equal(issues.length, 4);
  assert.match(issues.join("\n"), /invalid release version/);
  assert.match(issues.join("\n"), /fixed must be an empty array/);
  assert.match(issues.join("\n"), /linked must be an empty array/);
  assert.match(issues.join("\n"), /cannot be ignored/);
});

test("rejects unpublished internal dependency targets and names outside the scope", () => {
  const entry = packageEntry("core", "0.1.0", {
    dependencies: { "@gamekits/private": "workspace:*" }
  });
  entry.name = "core";
  const issues = validateWorkspaceReleaseState({
    changesetConfig: independentConfig,
    packages: [entry]
  });
  assert.match(issues.join("\n"), /must be named @gamekits\/core/);
  assert.match(issues.join("\n"), /not a publishable workspace package/);
});

test("reads only public workspace packages", () => {
  const root = temporaryRoot();
  writeWorkspacePackage(root, "core", { name: "@gamekits/core", version: "0.1.0-alpha.11" });
  writeWorkspacePackage(root, "platform-tauri", {
    name: "@gamekits/platform-tauri",
    private: true,
    version: "0.1.0"
  });
  assert.deepEqual(
    readPublishableWorkspacePackages(root).map(({ slug }) => slug),
    ["core"]
  );
});

test("explicit selection never falls back to all packages or changes their versions", () => {
  const packages = [
    packageEntry("core", "0.1.0-alpha.11"),
    packageEntry("workspace", "0.1.0-alpha.10")
  ];
  assert.deepEqual(resolveReleasePackages({ packages, packageSlugs: [] }), []);
  assert.deepEqual(
    resolveReleasePackages({
      packages,
      packageSlugs: ["workspace"],
      releaseVersion: "0.1.0-alpha.10"
    }),
    [packages[1]]
  );
  for (const packageSlugs of [["unknown"], ["../core"], [""], ["core", "core"]]) {
    assert.throws(() => resolveReleasePackages({ packages, packageSlugs }));
  }
  assert.throws(
    () =>
      resolveReleasePackages({
        packages,
        packageSlugs: ["core"],
        releaseVersion: "0.1.0-alpha.10"
      }),
    /cannot be overridden/
  );
});

test("workspace dependency ranges resolve against the dependency's own version", () => {
  const packages = [packageEntry("core", "0.1.0-alpha.11")];
  assert.equal(
    resolvePublishDependencyRange("@gamekits/core", "workspace:*", packages),
    "0.1.0-alpha.11"
  );
  assert.equal(
    resolvePublishDependencyRange("@gamekits/core", "workspace:^", packages),
    "^0.1.0-alpha.11"
  );
  assert.equal(
    resolvePublishDependencyRange("@gamekits/core", "workspace:~", packages),
    "~0.1.0-alpha.11"
  );
  assert.equal(
    resolvePublishDependencyRange("@gamekits/core", "workspace:^0.1.0-alpha.9", packages),
    "^0.1.0-alpha.9"
  );
  assert.equal(
    resolvePublishDependencyRange("@gamekits/core", "^0.1.0-alpha.9", packages),
    "^0.1.0-alpha.9"
  );
  assert.equal(resolvePublishDependencyRange("react", "^18.3.1", packages), "^18.3.1");
  assert.throws(
    () => resolvePublishDependencyRange("@gamekits/missing", "workspace:*", packages),
    /not a publishable/
  );
  assert.throws(
    () => resolvePublishDependencyRange("@gamekits/core", "workspace:../core", packages),
    /Unsupported/
  );
});

test("validates mixed-version tarballs without requiring unchanged dependencies to be published", () => {
  const root = temporaryRoot();
  const workspacePackages = [
    packageEntry("core", "0.1.0-alpha.11"),
    packageEntry("workspace", "0.1.0-alpha.10", {
      dependencies: { "@gamekits/core": "workspace:*" }
    })
  ];
  writeWorkspacePackage(root, "workspace", {
    name: "@gamekits/workspace",
    version: "0.1.0-alpha.10",
    dependencies: { "@gamekits/core": "0.1.0-alpha.11" }
  });
  mkdirSync(join(root, "tarballs"));
  writeFileSync(join(root, "tarballs", "gamekits-workspace-0.1.0-alpha.10.tgz"), "fixture");
  assert.doesNotThrow(() =>
    assertPreparedReleaseState({ packageSlugs: ["workspace"], releaseDir: root, workspacePackages })
  );
});

test("rejects wrong staging versions, rewritten dependency pins, and missing tarballs", () => {
  const root = temporaryRoot();
  const workspacePackages = [
    packageEntry("core", "0.1.0-alpha.11"),
    packageEntry("workspace", "0.1.0-alpha.10", {
      dependencies: { "@gamekits/core": "workspace:*", react: "^18.3.1" }
    })
  ];
  writeWorkspacePackage(root, "workspace", {
    name: "@gamekits/workspace",
    version: "0.1.0-alpha.11",
    dependencies: { "@gamekits/core": "0.1.0-alpha.10" }
  });
  assert.throws(
    () =>
      assertPreparedReleaseState({
        packageSlugs: ["workspace"],
        releaseDir: root,
        workspacePackages
      }),
    (error) => {
      assert.match(
        error.message,
        /prepared version is 0\.1\.0-alpha\.11; expected 0\.1\.0-alpha\.10/
      );
      assert.match(
        error.message,
        /dependencies\.@gamekits\/core is 0\.1\.0-alpha\.10; expected 0\.1\.0-alpha\.11/
      );
      assert.match(error.message, /dependencies.react is undefined/);
      assert.match(error.message, /Missing prepared tarball/);
      return true;
    }
  );
});

function packageEntry(slug, version, fields = {}) {
  return {
    manifest: { name: `@gamekits/${slug}`, version, ...fields },
    manifestPath: `packages/${slug}/package.json`,
    name: `@gamekits/${slug}`,
    publicName: `@gamekits/${slug}`,
    slug,
    version
  };
}

function temporaryRoot() {
  const root = mkdtempSync(join(tmpdir(), "gamekits-release-state-"));
  temporaryRoots.push(root);
  return root;
}

function writeWorkspacePackage(root, slug, manifest) {
  const packageDir = join(root, "packages", slug);
  mkdirSync(packageDir, { recursive: true });
  writeFileSync(join(packageDir, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
}
