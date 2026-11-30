import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(root, "node_modules/@changesets/cli/bin.js");

test("real Changesets prerelease versioning changes only a leaf and preserves consumed history", (t) => {
  const fixture = createFixture(t);
  fixture.changeset("new-workspace", "workspace");
  fixture.version();
  assert.deepEqual(fixture.versions(), {
    core: "0.1.0-alpha.11",
    data: "0.1.0-alpha.11",
    workspace: "0.1.0-alpha.11",
    unrelated: "0.1.0-alpha.11"
  });
  const state = fixture.read(".changeset/pre.json");
  assert.ok(state.changesets.includes("old-all"));
  assert.ok(state.changesets.includes("new-workspace"));
  assert.equal(state.initialVersions["@gamekits/workspace"], "0.1.0-alpha.10");
  assert.equal(fixture.exists("packages/core/CHANGELOG.md"), false);
  assert.equal(fixture.exists("packages/data/CHANGELOG.md"), false);
  assert.equal(fixture.exists("packages/unrelated/CHANGELOG.md"), false);

  fixture.changeset("workspace-fix", "workspace");
  fixture.version();
  assert.deepEqual(fixture.versions(), {
    core: "0.1.0-alpha.11",
    data: "0.1.0-alpha.11",
    workspace: "0.1.0-alpha.12",
    unrelated: "0.1.0-alpha.11"
  });
  fixture.version();
  assert.equal(
    fixture.versions().workspace,
    "0.1.0-alpha.12",
    "a retry must not consume the same changeset again"
  );
});

test("real Changesets bumps exact internal dependents without touching unrelated packages", (t) => {
  const fixture = createFixture(t);
  fixture.changeset("core-fix", "core");
  fixture.version();
  const versions = fixture.versions();
  assert.equal(versions.core, "0.1.0-alpha.12");
  assert.equal(versions.data, "0.1.0-alpha.12");
  assert.equal(versions.workspace, "0.1.0-alpha.11");
  assert.equal(versions.unrelated, "0.1.0-alpha.11");
  assert.equal(fixture.exists("packages/unrelated/CHANGELOG.md"), false);
  assert.match(
    readFileSync(join(fixture.directory, "packages/data/CHANGELOG.md"), "utf8"),
    /@gamekits\/core@0\.1\.0-alpha\.12/
  );
});

function createFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "gamekits-independent-version-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const write = (path, value) => {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(
      join(directory, path),
      typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`
    );
  };
  const sourceConfig = JSON.parse(readFileSync(join(root, ".changeset/config.json"), "utf8"));
  write("package.json", {
    name: "independent-release-fixture",
    private: true,
    workspaces: ["packages/*"]
  });
  write("pnpm-workspace.yaml", 'packages:\n  - "packages/*"\n');
  write(".changeset/config.json", {
    ...sourceConfig,
    changelog: ["@changesets/cli/changelog", null],
    ignore: []
  });
  const versions = {
    core: "0.1.0-alpha.11",
    data: "0.1.0-alpha.11",
    workspace: "0.1.0-alpha.10",
    unrelated: "0.1.0-alpha.11"
  };
  for (const [slug, version] of Object.entries(versions)) {
    write(`packages/${slug}/package.json`, {
      name: `@gamekits/${slug}`,
      version,
      ...(slug === "data" ? { dependencies: { "@gamekits/core": "workspace:*" } } : {}),
      ...(slug === "workspace"
        ? { dependencies: { "@gamekits/core": "workspace:*", "@gamekits/data": "workspace:*" } }
        : {})
    });
  }
  write(".changeset/pre.json", {
    mode: "pre",
    tag: "alpha",
    initialVersions: {
      "@gamekits/core": "0.1.0-alpha.0",
      "@gamekits/data": "0.1.0-alpha.0",
      "@gamekits/unrelated": "0.1.0-alpha.0"
    },
    changesets: ["old-all"]
  });
  write(
    ".changeset/old-all.md",
    '---\n"@gamekits/core": minor\n"@gamekits/data": minor\n"@gamekits/unrelated": minor\n---\n\nAlready released before independent versioning.\n'
  );
  symlinkSync(join(root, "node_modules"), join(directory, "node_modules"), "dir");
  execFileSync("git", ["init", "--quiet"], { cwd: directory });
  return {
    directory,
    read: (path) => JSON.parse(readFileSync(join(directory, path), "utf8")),
    exists: (path) => {
      try {
        readFileSync(join(directory, path));
        return true;
      } catch {
        return false;
      }
    },
    versions: () =>
      Object.fromEntries(
        Object.keys(versions).map((slug) => [
          slug,
          JSON.parse(readFileSync(join(directory, `packages/${slug}/package.json`), "utf8")).version
        ])
      ),
    changeset: (id, slug) =>
      write(`.changeset/${id}.md`, `---\n"@gamekits/${slug}": patch\n---\n\nChange ${slug}.\n`),
    version: () =>
      execFileSync(process.execPath, [cli, "version"], { cwd: directory, stdio: "pipe" })
  };
}
