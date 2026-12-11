import { execFileSync as exec } from "node:child_process";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import pins from "./pins.json" with { type: "json" };
if (process.platform !== "darwin" || process.arch !== "arm64")
  throw new Error("Bootstrap currently pins the Apple Silicon workstation SDK");
const cache = ".nsh-cache";
mkdirSync(`${cache}/release`, { recursive: true });
for (const [name, sha] of Object.entries(pins.archives)) {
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
