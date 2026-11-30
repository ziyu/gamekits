import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  readPublishableWorkspacePackages,
  resolvePublishDependencyRange
} from "./release-workspace-state.mjs";
import test from "node:test";

const { version } = JSON.parse(
  readFileSync(new URL("../packages/core/package.json", import.meta.url))
);
const stale = { "dist-tags": { alpha: "0.1.0-alpha.0" }, versions: {} };
const workspacePackages = readPublishableWorkspacePackages(
  dirname(dirname(fileURLToPath(import.meta.url)))
);
const current = { "dist-tags": { alpha: version }, versions: { [version]: {} } };

function release(
  t,
  {
    metadata,
    npm,
    token = "",
    additionalTags = "",
    prepare = true,
    oidc = true,
    selected,
    savedPlan = false
  }
) {
  const dir = mkdtempSync(join(tmpdir(), "gamekits-release-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const slugs = Object.keys(metadata);
  mkdirSync(join(dir, "tarballs"));
  for (const slug of prepare ? slugs : []) {
    const source = workspacePackages.find((entry) => entry.slug === slug);
    const manifest = { name: source.name, version: source.version };
    for (const field of [
      "dependencies",
      "peerDependencies",
      "optionalDependencies",
      "optionalPeerDependencies"
    ]) {
      if (source.manifest[field])
        manifest[field] = Object.fromEntries(
          Object.entries(source.manifest[field]).map(([name, range]) => [
            name,
            resolvePublishDependencyRange(name, range, workspacePackages)
          ])
        );
    }
    const pkg = join(dir, "packages", slug);
    mkdirSync(pkg, { recursive: true });
    writeFileSync(join(pkg, "package.json"), JSON.stringify(manifest));
    writeFileSync(join(dir, "tarballs", `gamekits-${slug}-${source.version}.tgz`), "");
  }

  const planPath = join(dir, "release-plan.json");
  if (savedPlan) {
    writeFileSync(
      planPath,
      JSON.stringify({
        schemaVersion: 1,
        sourceCommit: "a".repeat(40),
        registry: "https://registry.invalid/",
        packages: slugs.map((slug) => ({
          name: `@gamekits/${slug}`,
          slug,
          version: workspacePackages.find((entry) => entry.slug === slug).version,
          distTag: "alpha",
          requiredDistTags: ["alpha"],
          tagsToUpdate: ["alpha"],
          action: "publish",
          isNewPackage: false,
          versionExists: false,
          primaryTagCurrent: false
        }))
      })
    );
  }
  t.mock.property(process, "env", {
    ...(oidc
      ? {
          ACTIONS_ID_TOKEN_REQUEST_URL: "https://oidc.invalid/",
          ACTIONS_ID_TOKEN_REQUEST_TOKEN: "test"
        }
      : {}),
    GAMEKITS_PUBLISH_PACKAGES: selected ?? slugs.join(","),
    GAMEKITS_RELEASE_DIR: dir,
    ...(savedPlan ? { GAMEKITS_RELEASE_PLAN: planPath } : {}),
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
    const value = Object.hasOwn(metadata, slug)
      ? metadata[slug]
      : {
          "dist-tags": {},
          versions: { [workspacePackages.find((entry) => entry.slug === slug)?.version]: {} }
        };
    return value === undefined ? new Response("not found", { status: 404 }) : Response.json(value);
  });
  const commands = [];
  const exec = t.mock.method(childProcess, "execFileSync", (command, args) => {
    if (command === "git") return "a".repeat(40);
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
    readPlan: () => JSON.parse(readFileSync(planPath, "utf8")),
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
      if (command === "publish" && basename(tarball).startsWith("gamekits-core-")) {
        metadata.core = current;
        throw new Error("E409 cannot modify pre-existing version");
      }
    }
  });
  await run();
  assert.deepEqual(
    commands.map(([command, tarball]) => [command, basename(tarball)]),
    [
      ["publish", `gamekits-core-${version}.tgz`],
      ["publish", `gamekits-ai-core-${version}.tgz`]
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

test("a completed release is a no-op without credentials or prepared tarballs", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: current },
    oidc: false,
    prepare: false
  });
  await run();
  assert.deepEqual(commands, []);
});

test("retagging an existing version does not require tarballs", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: { ...current, "dist-tags": {} } },
    token: "test",
    prepare: false
  });
  await run();
  assert.deepEqual(
    commands.map(([command]) => command),
    ["dist-tag"]
  );
});

test("publishes only the explicit package even when staging contains other tarballs", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: stale, "ai-core": stale },
    selected: "core"
  });
  await run();
  assert.deepEqual(
    commands.map(([command, tarball]) => [command, basename(tarball)]),
    [["publish", `gamekits-core-${version}.tgz`]]
  );
});

test("a newer dist-tag is never moved backwards by a rerun", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: { ...current, "dist-tags": { alpha: "99.0.0-alpha.1" } } },
    prepare: false
  });
  await run();
  assert.deepEqual(commands, []);
});

test("refuses a missing version that would move its primary tag backwards", async (t) => {
  const { run, commands } = release(t, {
    metadata: { core: { versions: {}, "dist-tags": { alpha: "99.0.0-alpha.1" } } }
  });
  await assert.rejects(run, /newer version/);
  assert.deepEqual(commands, []);
});

test("a new package requires bootstrap authorization before any uploads", async (t) => {
  const { run, commands } = release(t, { metadata: { core: undefined } });
  await assert.rejects(run, /NPM_TOKEN bootstrap/);
  assert.deepEqual(commands, []);
});

test("a new package is bootstrapped with a token", async (t) => {
  const { run, commands } = release(t, { metadata: { core: undefined }, token: "test" });
  await run();
  assert.deepEqual(
    commands.map(([command]) => command),
    ["whoami", "publish"]
  );
  assert.ok(commands[1].includes("--userconfig"));
});

test("uses each selected package's own tarball version", async (t) => {
  const { run, commands } = release(t, { metadata: { core: stale, workspace: stale } });
  await run();
  assert.deepEqual(
    commands.map(([command, tarball]) => [command, basename(tarball)]),
    [
      ["publish", `gamekits-core-${version}.tgz`],
      [
        "publish",
        `gamekits-workspace-${workspacePackages.find((entry) => entry.slug === "workspace").version}.tgz`
      ]
    ]
  );
});

test("a concurrently completed plan is saved before GitHub release recovery", async (t) => {
  const { run, commands, readPlan } = release(t, {
    metadata: { core: current },
    savedPlan: true,
    prepare: false
  });
  await run();
  assert.deepEqual(commands, []);
  assert.equal(readPlan().packages[0].action, "none");
  assert.equal(readPlan().packages[0].versionExists, true);
});

test("successful uploads persist their publication receipt without a registry consistency wait", async (t) => {
  const { run, commands, readPlan } = release(t, { metadata: { core: stale }, savedPlan: true });
  await run();
  assert.deepEqual(
    commands.map(([command]) => command),
    ["publish"]
  );
  assert.equal(readPlan().packages[0].published, true);
  assert.equal(readPlan().packages[0].versionExists, true);
});
