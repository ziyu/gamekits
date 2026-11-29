import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { decode, encode } from "@jridgewell/sourcemap-codec";
import ts from "typescript";
import { rewriteDeclarationImports } from "./declaration-artifacts.mjs";

function createFixture(context, files) {
  const directory = mkdtempSync(join(tmpdir(), "gamekits-declarations-"));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [path, content] of Object.entries(files)) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return directory;
}

test("normalizes real declaration module references without rewriting other strings", (context) => {
  const directory = createFixture(context, {
    "index.d.ts": [
      'import type { Thing } from "./types";',
      "export { Other } from './folder';",
      'export type Nested = import("./types").Thing;',
      'export type Native = import("./native.mts").Native;',
      'import Legacy = require("./legacy.cjs");',
      'declare module "./types" { interface Thing { optional?: boolean; } }',
      'export * from "./shared";',
      'export * from "./.hidden";',
      'export * from "./explicit.js";',
      'export type External = import("@gamekits/core").Clock;',
      'import type { Vector3 } from "three";',
      'export type Literal = "./types";',
      '// export * from "./missing";',
      ""
    ].join("\n"),
    "types.d.ts": "export interface Thing { value: number; }\n",
    "folder/index.d.ts": "export interface Other { value: string; }\n",
    "native.d.mts": "export interface Native { value: number; }\n",
    "legacy.d.cts": "declare const legacy: number; export = legacy;\n",
    "shared.d.ts": "export type File = number;\n",
    "shared/index.d.ts": "export type Directory = number;\n",
    ".hidden.d.ts": "export type Hidden = number;\n",
    "explicit.d.ts": "export type Explicit = number;\n"
  });

  assert.deepEqual(rewriteDeclarationImports(directory), {
    rewrittenDeclarations: 1,
    rewrittenSpecifiers: 7
  });
  const output = readFileSync(join(directory, "index.d.ts"), "utf8");
  assert.match(output, /import type \{ Thing \} from "\.\/types\.js"/);
  assert.match(output, /export \{ Other \} from '\.\/folder\/index\.js'/);
  assert.match(output, /import\("\.\/types\.js"\)\.Thing/);
  assert.match(output, /import\("\.\/native\.mjs"\)\.Native/);
  assert.match(output, /require\("\.\/legacy\.cjs"\)/);
  assert.match(output, /declare module "\.\/types\.js"/);
  assert.match(output, /export \* from "\.\/shared\.js"/);
  assert.match(output, /export \* from "\.\/\.hidden\.js"/);
  assert.match(output, /export \* from "\.\/explicit\.js"/);
  assert.match(output, /import\("@gamekits\/core"\)\.Clock/);
  assert.match(output, /from "three"/);
  assert.match(output, /export type Literal = "\.\/types"/);
  assert.match(output, /\/\/ export \* from "\.\/missing"/);
  assert.deepEqual(rewriteDeclarationImports(directory), {
    rewrittenDeclarations: 0,
    rewrittenSpecifiers: 0
  });
  assert.equal(readFileSync(join(directory, "index.d.ts"), "utf8"), output);
});

test("updates declaration map generated positions and preserves original source coordinates", (context) => {
  const source =
    'export type Pair = import("./types").Thing | import("./folder").Other;\r\n' +
    'export type Last = import("./types").Thing;\r\n';
  const sourceLines = source.split("\r\n");
  const markers = [['"./types"', ").Thing", " | ", ").Other"], [").Thing"]];
  const mappings = markers.map((lineMarkers, line) =>
    lineMarkers.map((marker) => [sourceLines[line].indexOf(marker), 0, line + 10, 23])
  );
  const map = {
    version: 3,
    file: "index.d.ts",
    sourceRoot: "../src/",
    sources: ["index.ts"],
    names: [],
    sourcesContent: ["original source"],
    mappings: encode(mappings)
  };
  const directory = createFixture(context, {
    "index.d.ts": source,
    "index.d.ts.map": JSON.stringify(map),
    "types.d.ts": "export interface Thing {}\n",
    "folder/index.d.ts": "export interface Other {}\n"
  });

  rewriteDeclarationImports(directory);
  const outputLines = readFileSync(join(directory, "index.d.ts"), "utf8").split("\r\n");
  const outputMap = JSON.parse(readFileSync(join(directory, "index.d.ts.map"), "utf8"));
  const outputMappings = decode(outputMap.mappings);
  for (const [line, segments] of outputMappings.entries()) {
    for (const [index, segment] of segments.entries()) {
      const marker = markers[line][index].replace('"./types"', '"./types.js"');
      assert.equal(segment[0], outputLines[line].indexOf(marker));
      assert.deepEqual(segment.slice(1), mappings[line][index].slice(1));
    }
  }
  assert.deepEqual({ ...outputMap, mappings: "" }, { ...map, mappings: "" });
});

test("fails on missing relative targets before writing any declaration", (context) => {
  const source = 'export * from "./target";\n';
  const directory = createFixture(context, {
    "a.d.ts": source,
    "target.d.ts": "export type Value = number;\n",
    "z.d.ts": 'export * from "./absent";\n'
  });
  assert.throws(
    () => rewriteDeclarationImports(directory),
    /Cannot resolve declaration import.*absent/
  );
  assert.equal(readFileSync(join(directory, "a.d.ts"), "utf8"), source);
});

test("rejects imports that escape the published declaration tree", (context) => {
  const directory = createFixture(context, {
    "dist/index.d.ts": 'export * from "../source";\n',
    "source.d.ts": "export type Value = number;\n"
  });
  assert.throws(() => rewriteDeclarationImports(join(directory, "dist")), /import escapes dist/);
});

test("rejects ambiguous declaration extensions and invalid maps", (context) => {
  const directory = createFixture(context, {
    "index.d.ts": 'export * from "./target";\n',
    "target.d.ts": "export type Value = number;\n",
    "target.d.mts": "export type Value = number;\n"
  });
  assert.throws(() => rewriteDeclarationImports(directory), /Ambiguous declaration target/);
  rmSync(join(directory, "target.d.mts"));
  writeFileSync(join(directory, "index.d.ts.map"), JSON.stringify({ version: 3, mappings: null }));
  assert.throws(() => rewriteDeclarationImports(directory), /Unsupported declaration source map/);
  assert.equal(readFileSync(join(directory, "index.d.ts"), "utf8"), 'export * from "./target";\n');
});

test("emitted package declarations compile under strict NodeNext and Bundler", (context) => {
  const directory = createFixture(context, {
    "package.json": JSON.stringify({ private: true, type: "module" }),
    "consumer.ts":
      'import type { Thing } from "fixture";\nconst value: Thing = { value: 7 };\nvoid value;\n',
    "node_modules/fixture/package.json": JSON.stringify({
      name: "fixture",
      type: "module",
      exports: { ".": { types: "./dist/index.d.ts", import: "./dist/index.js" } }
    }),
    "node_modules/fixture/dist/index.d.ts": 'export type { Thing } from "./nested";\n',
    "node_modules/fixture/dist/nested/index.d.ts": 'export type { Thing } from "../types";\n',
    "node_modules/fixture/dist/types.d.ts": "export interface Thing { value: number; }\n"
  });
  function diagnostics(module, moduleResolution) {
    const program = ts.createProgram([join(directory, "consumer.ts")], {
      target: ts.ScriptTarget.ES2022,
      module,
      moduleResolution,
      strict: true,
      skipLibCheck: false,
      noEmit: true,
      types: []
    });
    return ts.getPreEmitDiagnostics(program);
  }

  assert.ok(diagnostics(ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext).length > 0);
  rewriteDeclarationImports(join(directory, "node_modules/fixture/dist"));
  for (const [module, moduleResolution] of [
    [ts.ModuleKind.NodeNext, ts.ModuleResolutionKind.NodeNext],
    [ts.ModuleKind.ESNext, ts.ModuleResolutionKind.Bundler]
  ]) {
    const errors = diagnostics(module, moduleResolution);
    assert.equal(
      errors.length,
      0,
      ts.formatDiagnosticsWithColorAndContext(errors, {
        getCanonicalFileName: (path) => path,
        getCurrentDirectory: () => directory,
        getNewLine: () => "\n"
      })
    );
  }
});
