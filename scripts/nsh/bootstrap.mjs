import { execFileSync as exec } from "node:child_process";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import pins from "./pins.json" with { type: "json" };
const platform = `${process.platform}-${process.arch}`;
const archivesByPlatform = {
  "darwin-arm64": ["nsh-macos-arm64", "nsh-web", "nsh-ios-macos-arm64"],
  "linux-x64": ["nsh-linux-x86_64", "nsh-web"]
};
const archives = archivesByPlatform[platform];
if (!archives) throw new Error(`No pinned NSH SDK archives for ${platform}`);
const cache = ".nsh-cache";
mkdirSync(`${cache}/release`, { recursive: true });
for (const name of archives) {
  const sha = pins.archives[name];
  const file = `${cache}/${name}.tar.gz`;
  if (!existsSync(file))
    exec(
      "curl",
      [
        "-fL",
        "--retry",
        "2",
        `https://github.com/longbridge/nsh/releases/download/v${pins.version}/${name}.tar.gz`,
        "-o",
        file
      ],
      { stdio: "inherit" }
    );
  if (createHash("sha256").update(readFileSync(file)).digest("hex") !== sha)
    throw new Error(`Bad release digest: ${file}`);
  exec("tar", ["xzf", file, "-C", `${cache}/release`]);
}
