#!/usr/bin/env node
/**
 * Reproducibly builds and serves the pre-migration Web Sandbox baseline
 * from the pinned main commit (`scripts/nsh/pins.json#gamekits`) without
 * maintaining parallel UI code inside the active workspace.
 *
 * Usage:
 *   node apps/sandbox/test/baseline-sandbox.mjs build
 *   node apps/sandbox/test/baseline-sandbox.mjs serve [port=4179]
 *   node apps/sandbox/test/baseline-sandbox.mjs clean
 */
import { execFileSync as exec } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from "node:fs";
import { join, resolve } from "node:path";
import pins from "../../../scripts/nsh/pins.json" with { type: "json" };

const [cmd = "build", portArg = "4179"] = process.argv.slice(2);
const baseDir = resolve(".nsh-cache/baseline-sandbox");
const worktreeDir = resolve(baseDir, "src");
const distDir = resolve(worktreeDir, "apps/sandbox/dist");
const manifestPath = resolve(baseDir, "baseline-manifest.json");
const commit = pins.gamekits;

function hashDir(root) {
  const hash = createHash("sha256");
  const walk = (dir) => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else {
        hash.update(full.slice(root.length));
        hash.update(readFileSync(full));
      }
    }
  };
  walk(root);
  return hash.digest("hex");
}

if (cmd === "clean") {
  if (existsSync(worktreeDir)) {
    try {
      exec("git", ["worktree", "remove", "--force", worktreeDir], { stdio: "inherit" });
    } catch {
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  }
  rmSync(baseDir, { recursive: true, force: true });
  console.log("Cleaned baseline sandbox cache:", baseDir);
  process.exit(0);
}

if (cmd === "build") {
  mkdirSync(baseDir, { recursive: true });
  const resolved = exec("git", ["rev-parse", "--verify", `${commit}^{commit}`], {
    encoding: "utf8"
  }).trim();
  if (!existsSync(resolve(worktreeDir, "package.json"))) {
    exec("git", ["worktree", "add", "--detach", worktreeDir, resolved], { stdio: "inherit" });
  }
  exec("corepack", ["pnpm", "install", "--frozen-lockfile", "--prefer-offline"], {
    cwd: worktreeDir,
    stdio: "inherit"
  });
  exec("corepack", ["pnpm", "exec", "turbo", "run", "build", "--filter=sandbox..."], {
    cwd: worktreeDir,
    stdio: "inherit"
  });
  const distSha256 = hashDir(distDir);
  writeFileSync(
    manifestPath,
    JSON.stringify(
      { commit: resolved, distDir, distSha256, builtAt: new Date().toISOString() },
      null,
      2
    ) + "\n"
  );
  console.log({ commit: resolved, distDir, distSha256 });
  process.exit(0);
}

if (cmd === "serve") {
  if (!existsSync(distDir)) {
    throw Error(
      "Baseline sandbox not built yet. Run: node apps/sandbox/test/baseline-sandbox.mjs build"
    );
  }
  console.log(
    `Serving pre-migration Web Sandbox (${commit.slice(0, 10)}) at http://127.0.0.1:${portArg}/`
  );
  exec("python3", ["-m", "http.server", portArg, "--bind", "127.0.0.1", "--directory", distDir], {
    stdio: "inherit"
  });
  process.exit(0);
}

throw Error(`Unknown command '${cmd}'. Use build | serve [port] | clean`);
