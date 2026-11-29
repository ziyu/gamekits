import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  prepareColyseusSdkDeclarations,
  repairHttpDelDeclaration
} from "./build-sdk-declarations.mjs";

const packageRoot = fileURLToPath(new URL("../", import.meta.url));
const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
const sdkRoot = dirname(
  createRequire(join(packageRoot, "package.json")).resolve("@colyseus/sdk/package.json")
);

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "gamekits-sdk-types-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "dist/sdk"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify(manifest));
  writeFileSync(join(root, "dist/sdk/index.d.ts"), 'export * from "@colyseus/sdk";\n');
  writeFileSync(join(root, "dist/sdk/index.d.ts.map"), "stale tsc entry map");
  return root;
}

test("generates complete, idempotent SDK declarations without changing the installed SDK", (t) => {
  const root = fixture(t);
  const http = readFileSync(join(sdkRoot, "build/HTTP.d.ts"), "utf8");
  const result = prepareColyseusSdkDeclarations({ packageRoot: root, sdkRoot });
  assert.deepEqual(result, { declarations: 23, upstreamVersion: "0.17.43" });
  const generated = join(root, "dist/vendor/colyseus-sdk");
  const declarations = readFileSync(join(generated, "HTTP.d.ts"), "utf8");
  assert.match(declarations, /del: HTTP<R>\["delete"\];/);
  assert.equal((declarations.match(/\n    delete</g) ?? []).length, 2);
  assert.match(readFileSync(join(generated, "Client.d.ts"), "utf8"), /from '\.\/HTTP\.js'/);
  assert.match(readFileSync(join(generated, "index.d.ts"), "utf8"), /import '\.\/legacy\.js'/);
  assert.equal(
    readFileSync(join(generated, "LICENSE"), "utf8"),
    readFileSync(join(sdkRoot, "LICENSE"), "utf8")
  );
  assert.equal(
    JSON.parse(readFileSync(join(generated, "PROVENANCE.json"), "utf8")).version,
    "0.17.43"
  );
  assert.equal(existsSync(join(root, "dist/sdk/index.d.ts.map")), false);
  prepareColyseusSdkDeclarations({ packageRoot: root, sdkRoot });
  assert.equal(readFileSync(join(generated, "HTTP.d.ts"), "utf8"), declarations);
  assert.equal(readFileSync(join(sdkRoot, "build/HTTP.d.ts"), "utf8"), http);
});

test("rejects a runtime version range before publishing compatibility declarations", (t) => {
  const root = fixture(t);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({
      ...manifest,
      dependencies: { ...manifest.dependencies, "@colyseus/sdk": "^0.17.43" }
    })
  );
  assert.throws(
    () => prepareColyseusSdkDeclarations({ packageRoot: root, sdkRoot }),
    /pinned official/
  );
  assert.equal(existsSync(join(root, "dist/vendor")), false);
});

test("rejects upstream declaration drift without partially replacing package output", (t) => {
  const root = fixture(t);
  const changedSdk = join(root, "upstream");
  mkdirSync(changedSdk);
  for (const path of ["build", "LICENSE", "package.json"]) {
    cpSync(join(sdkRoot, path), join(changedSdk, path), { recursive: true });
  }
  writeFileSync(join(changedSdk, "build/HTTP.d.ts"), "export {};\n");
  assert.throws(
    () => prepareColyseusSdkDeclarations({ packageRoot: root, sdkRoot: changedSdk }),
    /source or license changed/
  );
  assert.equal(existsSync(join(root, "dist/vendor")), false);
  assert.equal(
    readFileSync(join(root, "dist/sdk/index.d.ts"), "utf8"),
    'export * from "@colyseus/sdk";\n'
  );
});

test("fails explicitly if the native HTTP alias no longer has the reviewed shape", () => {
  const http = readFileSync(join(sdkRoot, "build/HTTP.d.ts"), "utf8");
  assert.throws(
    () => repairHttpDelDeclaration(http.replace("del: {", "removed: {")),
    /HTTP.del declaration changed/
  );
  assert.throws(
    () => repairHttpDelDeclaration(repairHttpDelDeclaration(http)),
    /HTTP.del declaration changed/
  );
});
