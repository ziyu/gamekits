import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const app = fileURLToPath(new URL("../", import.meta.url));
const packages = resolve(app, "../../packages");
const require = createRequire(import.meta.url);
const compiler = require.resolve("typescript/bin/tsc");
const standardLibrary = join(dirname(require.resolve("typescript/package.json")), "lib") + sep;
function inputs(directory) {
  return execFileSync(process.execPath, [compiler, "--noEmit", "--listFiles", "-p", directory], {
    encoding: "utf8"
  })
    .trim()
    .split(/\r?\n/);
}

test("the installed UI Kit types compile the production consumer without a host SDK", () => {
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), "gamekits-ui-consumer-"));
  try {
    const files = inputs(app);
    const components = new Set(
      files
        .filter((file) => file.startsWith(packages + sep))
        .map((file) => relative(packages, file).split(sep)[0])
    );
    for (const file of files.filter(
      (file) => file.startsWith(app) && !file.includes(sep + "node_modules" + sep)
    )) {
      const dest = join(temporary, relative(app, file));
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(file, dest);
    }
    cpSync(join(app, "tsconfig.json"), join(temporary, "tsconfig.json"));
    for (const name of components) {
      const source = join(packages, name),
        dest = join(temporary, "node_modules", "@gamekits", name);
      mkdirSync(dest, { recursive: true });
      cpSync(join(source, "package.json"), join(dest, "package.json"));
      const shipped = name === "ui-kit" ? "src" : "dist";
      cpSync(join(source, shipped), join(dest, shipped), { recursive: true });
    }
    for (const file of inputs(temporary)) {
      assert.ok(file.startsWith(temporary + sep) || file.startsWith(standardLibrary), file);
      assert.doesNotMatch(file, /[/\\](?:\.nsh|nsh-ui|nsh)[/\\]/);
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
});
