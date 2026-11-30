import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const scriptsRoot = dirname(fileURLToPath(import.meta.url));
const releaseInputs = ["scripts/build-sdk-declarations.mjs", "colyseus-sdk-types.json"];

function fixture(t, inputs = releaseInputs) {
  const root = mkdtempSync(join(tmpdir(), "gamekits-auto-changeset-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, contents) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  };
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
      { cwd: root, stdio: "pipe" }
    );
  git("init", "--quiet");
  const names = ["core", "multiplayer-colyseus"];
  for (const slug of names) {
    write(
      `packages/${slug}/package.json`,
      JSON.stringify(
        {
          name: `@gamekits/${slug}`,
          version: "0.1.0-alpha.9",
          gamekitsBuild: slug === "multiplayer-colyseus" ? { releaseInputs: inputs } : {}
        },
        null,
        2
      )
    );
  }
  write(".changeset/config.json", JSON.stringify({ fixed: [], linked: [], ignore: [] }));
  for (const path of [...releaseInputs, "scripts/build-sdk-declarations.test.mjs"]) {
    write(`packages/multiplayer-colyseus/${path}`, "initial fixture\n");
  }
  mkdirSync(join(root, "scripts"));
  for (const file of ["create-auto-changeset.mjs", "release-workspace-state.mjs"]) {
    copyFileSync(join(scriptsRoot, file), join(root, "scripts", file));
  }
  git("add", ".");
  git("commit", "--quiet", "-m", "Initial release fixture");
  return {
    root,
    git,
    write,
    change(path) {
      write(`packages/multiplayer-colyseus/${path}`, "changed fixture\n");
      git("add", ".");
      git("commit", "--quiet", "-m", "Change one build input");
    },
    generate(env = {}) {
      return execFileSync(process.execPath, ["scripts/create-auto-changeset.mjs"], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          AUTO_CHANGESET_BASE_REF: "HEAD^",
          AUTO_CHANGESET_PR_NUMBER: "123",
          AUTO_CHANGESET_TITLE: "fix: publish SDK declarations",
          AUTO_CHANGESET_BODY: "",
          AUTO_CHANGESET_LABELS: "",
          ...env
        },
        stdio: "pipe"
      });
    }
  };
}

for (const input of releaseInputs) {
  test(`automatically versions an isolated production input change: ${input}`, (t) => {
    const repo = fixture(t);
    repo.change(input);
    repo.generate();
    const changeset = readFileSync(join(repo.root, ".changeset/auto-pr-123.md"), "utf8");
    assert.match(changeset, /"@gamekits\/multiplayer-colyseus": patch/);
    assert.doesNotMatch(changeset, /"@gamekits\/core":/);
  });
}

test("does not version undeclared test-only package scripts", (t) => {
  const repo = fixture(t);
  repo.change("scripts/build-sdk-declarations.test.mjs");
  assert.match(repo.generate(), /No publishable package changes/);
  assert.equal(existsSync(join(repo.root, ".changeset/auto-pr-123.md")), false);
});

test("rejects release input globs instead of silently omitting a build change", (t) => {
  const repo = fixture(t, ["scripts/*.mjs"]);
  repo.change("scripts/build-sdk-declarations.mjs");
  assert.throws(() => repo.generate(), /exact package-relative file paths/);
});

test("compares a PR with its merge base when main gains an unrelated changeset", (t) => {
  const repo = fixture(t);
  repo.git("checkout", "-b", "feature");
  repo.change(releaseInputs[0]);
  repo.git("checkout", "-b", "advanced-main", "HEAD^");
  repo.write(".changeset/main-only.md", '---\n"@gamekits/core": patch\n---\n\nMain-only change\n');
  repo.git("add", ".");
  repo.git("commit", "--quiet", "-m", "Advance main");
  repo.git("checkout", "feature");
  repo.generate({ AUTO_CHANGESET_BASE_REF: "advanced-main" });
  const changeset = readFileSync(join(repo.root, ".changeset/auto-pr-123.md"), "utf8");
  assert.match(changeset, /"@gamekits\/multiplayer-colyseus": patch/);
  assert.doesNotMatch(changeset, /"@gamekits\/core":/);
});

test("manual changesets cover only their own packages", (t) => {
  const repo = fixture(t);
  repo.write(".changeset/manual-core.md", '---\n"@gamekits/core": minor\n---\n\nCore change\n');
  repo.change(releaseInputs[0]);
  repo.generate();
  const changeset = readFileSync(join(repo.root, ".changeset/auto-pr-123.md"), "utf8");
  assert.match(changeset, /"@gamekits\/multiplayer-colyseus": patch/);
  assert.doesNotMatch(changeset, /"@gamekits\/core":/);
});

test("deleted and consumed prerelease changesets cannot suppress new changes", (t) => {
  const repo = fixture(t);
  repo.write(
    ".changeset/consumed.md",
    '---\n"@gamekits/multiplayer-colyseus": patch\n---\n\nOld change\n'
  );
  repo.write(
    ".changeset/deleted.md",
    '---\n"@gamekits/multiplayer-colyseus": patch\n---\n\nDeleted change\n'
  );
  repo.write(".changeset/pre.json", JSON.stringify({ changesets: ["consumed"] }));
  repo.git("add", ".");
  repo.git("commit", "--quiet", "-m", "Already consumed state");
  rmSync(join(repo.root, ".changeset/deleted.md"));
  repo.write(
    ".changeset/consumed.md",
    '---\n"@gamekits/multiplayer-colyseus": patch\n---\n\nOld change reformatted\n'
  );
  repo.change(releaseInputs[0]);
  repo.generate();
  assert.match(
    readFileSync(join(repo.root, ".changeset/auto-pr-123.md"), "utf8"),
    /"@gamekits\/multiplayer-colyseus": patch/
  );
});

test("a version-only manifest edit does not create another release", (t) => {
  const repo = fixture(t);
  const path = "packages/multiplayer-colyseus/package.json";
  const manifest = JSON.parse(readFileSync(join(repo.root, path), "utf8"));
  manifest.version = "0.1.0-alpha.10";
  repo.write(path, JSON.stringify(manifest));
  repo.git("add", ".");
  repo.git("commit", "--quiet", "-m", "Bump only one package");
  assert.match(repo.generate(), /No publishable package changes/);
  assert.equal(existsSync(join(repo.root, ".changeset/auto-pr-123.md")), false);
});

test("published static files trigger a release, but source test-only edits do not", (t) => {
  const repo = fixture(t);
  const path = "packages/multiplayer-colyseus/package.json";
  const manifest = JSON.parse(readFileSync(join(repo.root, path), "utf8"));
  manifest.files = ["dist", "public"];
  repo.write(path, JSON.stringify(manifest));
  repo.git("add", ".");
  repo.git("commit", "--quiet", "-m", "Declare public files");
  repo.change("public/nested/launch.js");
  repo.generate();
  assert.match(
    readFileSync(join(repo.root, ".changeset/auto-pr-123.md"), "utf8"),
    /multiplayer-colyseus/
  );
  rmSync(join(repo.root, ".changeset/auto-pr-123.md"));
  repo.change("src/launcher.test.ts");
  assert.match(repo.generate(), /No publishable package changes/);
});
