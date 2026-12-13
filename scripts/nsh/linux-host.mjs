import { execFileSync as exec } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pins from "./pins.json" with { type: "json" };

const crate = `nsh-platform-linux-${pins.version}`;
const checksum = "7bb86716ab993e9cfe562cfe9b3fcf135b80d16f7a0d7db8304ed9dda071d9b6";
const patch = fileURLToPath(new URL(`./patches/${crate}.patch`, import.meta.url));

export function stageLinuxHost(cache, stage) {
  const patchHash = createHash("sha256").update(readFileSync(patch)).digest("hex");
  const sourceCache = resolve(cache, "linux-host");
  const patched = resolve(sourceCache, `${crate}-${patchHash}`);
  if (!existsSync(patched)) {
    mkdirSync(sourceCache, { recursive: true });
    const temporary = mkdtempSync(resolve(sourceCache, "build-"));
    try {
      const archive = resolve(temporary, `${crate}.crate`);
      const cached = resolve(
        cache,
        "cargo/registry/cache/index.crates.io-1949cf8c6b5b557f",
        `${crate}.crate`
      );
      if (existsSync(cached)) {
        writeFileSync(archive, readFileSync(cached));
      } else {
        exec("curl", [
          "-fsSL",
          "-o",
          archive,
          `https://static.crates.io/crates/nsh-platform-linux/${crate}.crate`
        ]);
      }
      if (createHash("sha256").update(readFileSync(archive)).digest("hex") !== checksum) {
        throw Error(`NSH Linux host crate checksum mismatch: ${crate}`);
      }
      exec("tar", ["-xzf", archive, "-C", temporary]);
      const source = resolve(temporary, crate);
      exec("git", ["apply", patch], {
        cwd: source,
        env: { ...process.env, GIT_CEILING_DIRECTORIES: temporary }
      });
      try {
        renameSync(source, patched);
      } catch (error) {
        if (!existsSync(patched)) throw error;
      }
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  const config = resolve(stage, ".cargo");
  mkdirSync(config, { recursive: true });
  writeFileSync(resolve(config, "config.toml"), `paths = [${JSON.stringify(patched)}]\n`);
  return patchHash;
}
