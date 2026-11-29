import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";

const { version } = JSON.parse(
  readFileSync(new URL("../packages/core/package.json", import.meta.url))
);
const stale = { "dist-tags": { alpha: "old" }, versions: {} };
const current = { "dist-tags": { alpha: version }, versions: { [version]: {} } };

function release(t, { metadata, npm, token = "", additionalTags = "" }) {
  const dir = mkdtempSync(join(tmpdir(), "gamekits-release-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const slugs = Object.keys(metadata);
  mkdirSync(join(dir, "tarballs"));
  for (const slug of slugs) {
    const pkg = join(dir, "packages", slug);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(
      join(pkg, "package.json"),
      JSON.stringify({ name: `@gamekits/${slug}`, version })
    );
    writeFileSync(join(dir, "tarballs", `gamekits-${slug}-${version}.tgz`), "");
  }

  t.mock.property(process, "env", {
    ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc.invalid/",
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: "test",
    GAMEKITS_RELEASE_DIR: dir,
    GAMEKITS_NPM_REGISTRY: "https://registry.invalid/",
    GAMEKITS_NPM_TAG: "alpha",
    GAMEKITS_NPM_ADDITIONAL_TAGS: additionalTags,
    NPM_TOKEN: token
  });
  t.mock.getter(process, "stdin", () => ({ isTTY: true }));
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    const slug = name.slice("@gamekits/".length);
    assert.equal(new Headers(options.headers).get("cache-control"), "no-cache");
    reads.push(slug);
    return Response.json(metadata[slug]);
  });
  const commands = [];
  const exec = t.mock.method(childProcess, "execFileSync", (command, args) => {
    assert.equal(command, "npm");
    commands.push(args);
    return npm?.(args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    exec.mock.restore();
    syncBuiltinESMExports();
  });
  return {
    run: () => import(`./publish-gamekits-release.mjs?fixture=${encodeURIComponent(dir)}`),
    reads,
    commands
  };
}

test("OIDC publish sets the primary tag even while the registry serves old metadata", async (t) => {
  const { run, commands, reads } = release(t, {
    metadata: { core: stale },
    additionalTags: "alpha"
  });
  await run();
  assert.deepEqual(reads, ["core"]);
  assert.deepEqual(
    commands.map((args) => args[0]),
    ["publish"]
  );
  const [args] = commands;
  assert.equal(args[args.indexOf("--tag") + 1], "alpha");
  assert.ok(!args.includes("--userconfig"));
});

test("a rerun skips the current package and publishes the next package via OIDC", async (t) => {
  const { run, commands } = release(t, { metadata: { "ai-core": current, core: stale } });
  await run();
  assert.deepEqual(
    commands.map(([command, tarball]) => [command, basename(tarball)]),
    [["publish", `gamekits-core-${version}.tgz`]]
  );
});

test("a publish conflict rechecks the primary tag and repairs it using the token", async (t) => {
  const metadata = { core: stale };
  const { run, commands } = release(t, {
    metadata,
    token: "test",
    npm: ([command]) => {
      if (command === "publish") {
        metadata.core = { ...current, "dist-tags": {} };
        throw new Error("E403 You cannot publish over the previously published versions");
      }
    }
  });
  await run();
  assert.deepEqual(
    commands.map(([command]) => command),
    ["publish", "dist-tag"]
  );
  assert.deepEqual(commands[1].slice(0, 4), [
    "dist-tag",
    "add",
    `@gamekits/core@${version}`,
    "alpha"
  ]);
  assert.ok(commands[1].includes("--userconfig"));
});

test("a conflict with a current primary tag continues the release without a token", async (t) => {
  const metadata = { "ai-core": stale, core: stale };
  const { run, commands } = release(t, {
    metadata,
    npm: ([command, tarball]) => {
      if (command === "publish" && basename(tarball).startsWith("gamekits-ai-core-")) {
        metadata["ai-core"] = current;
        throw new Error("E409 cannot modify pre-existing version");
      }
    }
  });
  await run();
  assert.deepEqual(
    commands.map(([command, tarball]) => [command, basename(tarball)]),
    [
      ["publish", `gamekits-ai-core-${version}.tgz`],
      ["publish", `gamekits-core-${version}.tgz`]
    ]
  );
});

test("additional tags are repaired after publishing without rewriting the primary tag", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: stale },
    token: "test",
    additionalTags: "preview,alpha,preview"
  });
  await run();
  assert.deepEqual(
    commands.map(([command]) => command),
    ["publish", "dist-tag"]
  );
  assert.deepEqual(commands[1].slice(0, 4), [
    "dist-tag",
    "add",
    `@gamekits/core@${version}`,
    "preview"
  ]);
});

for (const token of ["", "expired"]) {
  test(`reports the required tag repair when NPM_TOKEN is ${token || "missing"}`, async (t) => {
    const { run } = release(t, {
      metadata: { core: { ...current, "dist-tags": {} } },
      token,
      npm: () => {
        throw new Error("E401 Unable to authenticate");
      }
    });
    await assert.rejects(run, (error) => {
      assert.ok(error.message.includes(`@gamekits/core@${version}`));
      assert.match(error.message, /alpha/);
      assert.match(error.message, /NPM_TOKEN/);
      assert.match(error.message, token ? /E401/ : /not set/);
      return true;
    });
  });
}
