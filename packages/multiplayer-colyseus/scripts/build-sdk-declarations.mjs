import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { rewriteDeclarationImports } from "../../../scripts/declaration-artifacts.mjs";

const packageDirectory = fileURLToPath(new URL("../", import.meta.url));
const upstream = JSON.parse(
  readFileSync(join(packageDirectory, "colyseus-sdk-types.json"), "utf8")
);
const sdkTypeEntry = "../vendor/colyseus-sdk/index.js";

function sha256(contents) {
  return createHash("sha256").update(contents).digest("hex");
}

/** Preserve the native overloads instead of re-emitting their invalid inferred defaults. */
export function repairHttpDelDeclaration(source) {
  const file = ts.createSourceFile("HTTP.d.ts", source, ts.ScriptTarget.Latest, true);
  const classes = file.statements.filter(
    (node) => ts.isClassDeclaration(node) && node.name?.text === "HTTP"
  );
  const http = classes[0];
  const aliases = http?.members.filter(
    (node) => ts.isPropertyDeclaration(node) && node.name.getText(file) === "del"
  );
  const alias = aliases?.[0];
  const overloads = http?.members.filter(
    (node) => ts.isMethodDeclaration(node) && node.name.getText(file) === "delete"
  );
  if (
    classes.length !== 1 ||
    http.typeParameters?.length !== 1 ||
    http.typeParameters[0].name.text !== "R" ||
    aliases.length !== 1 ||
    !alias.type ||
    !ts.isTypeLiteralNode(alias.type) ||
    alias.type.members.length !== 2 ||
    !alias.type.members.every(ts.isCallSignatureDeclaration) ||
    overloads.length !== 2
  ) {
    throw new Error(
      "Colyseus HTTP.del declaration changed; review the upstream compatibility patch"
    );
  }
  return `${source.slice(0, alias.type.getStart(file))}HTTP<R>["delete"]${source.slice(alias.type.end)}`;
}

function verifyTypeDependencies(declarations, manifest) {
  const dependencies = manifest.dependencies ?? {};
  for (const [path, contents] of declarations) {
    const file = ts.createSourceFile(path, contents, ts.ScriptTarget.Latest, true);
    function visit(node) {
      const specifier =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
            ? node.argument.literal
            : undefined;
      if (
        specifier &&
        ts.isStringLiteral(specifier) &&
        !specifier.text.startsWith(".") &&
        !specifier.text.startsWith("node:")
      ) {
        const parts = specifier.text.split("/");
        const name = parts.slice(0, specifier.text.startsWith("@") ? 2 : 1).join("/");
        if (!dependencies[name]) {
          throw new Error(
            `Colyseus SDK declaration dependency is not published: ${name} (${path})`
          );
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
}

function verifySdkEntry(source) {
  const file = ts.createSourceFile("sdk/index.d.ts", source, ts.ScriptTarget.Latest, true);
  const statement = file.statements[0];
  if (
    file.statements.length !== 1 ||
    !ts.isExportDeclaration(statement) ||
    statement.exportClause ||
    !statement.moduleSpecifier ||
    !ts.isStringLiteral(statement.moduleSpecifier) ||
    ![upstream.name, sdkTypeEntry].includes(statement.moduleSpecifier.text)
  ) {
    throw new Error("The Colyseus SDK entry must re-export the complete upstream SDK");
  }
}

/** Generate owned declarations without changing an installed dependency or its runtime. */
export function prepareColyseusSdkDeclarations({ packageRoot = packageDirectory, sdkRoot } = {}) {
  const manifestPath = join(packageRoot, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const nativeRoot =
    sdkRoot ?? dirname(createRequire(manifestPath).resolve(`${upstream.name}/package.json`));
  const nativeManifest = JSON.parse(readFileSync(join(nativeRoot, "package.json"), "utf8"));
  if (
    manifest.dependencies?.[upstream.name] !== upstream.version ||
    nativeManifest.name !== upstream.name ||
    nativeManifest.version !== upstream.version ||
    nativeManifest.license !== "MIT"
  ) {
    throw new Error(
      `Colyseus SDK declarations require the pinned official ${upstream.name}@${upstream.version}`
    );
  }

  const build = join(nativeRoot, "build");
  const declarations = readdirSync(build, { recursive: true })
    .filter((path) => path.endsWith(".d.ts"))
    .sort()
    .map((path) => [path.replaceAll("\\", "/"), readFileSync(join(build, path), "utf8")]);
  const license = readFileSync(join(nativeRoot, "LICENSE"), "utf8");
  if (
    declarations.length !== upstream.declarationCount ||
    sha256(JSON.stringify(declarations)) !== upstream.declarationsSha256 ||
    sha256(license) !== upstream.licenseSha256
  ) {
    throw new Error(
      "Colyseus SDK declaration source or license changed; review and repin its provenance"
    );
  }
  verifyTypeDependencies(declarations, manifest);
  const sdkEntry = join(packageRoot, "dist/sdk/index.d.ts");
  verifySdkEntry(readFileSync(sdkEntry, "utf8"));
  const patched = declarations.map(([path, source]) => [
    path,
    path === "HTTP.d.ts" ? repairHttpDelDeclaration(source) : source
  ]);

  const staging = mkdtempSync(join(tmpdir(), "gamekits-colyseus-declarations-"));
  try {
    for (const [path, source] of patched) {
      const destination = join(staging, path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, source);
    }
    rewriteDeclarationImports(staging);
    writeFileSync(join(staging, "LICENSE"), license);
    writeFileSync(
      join(staging, "PROVENANCE.json"),
      `${JSON.stringify({ ...upstream, runtime: "Unmodified official SDK re-export", normalization: "Relative declaration imports use Node-compatible extensions" }, null, 2)}\n`
    );
    const destination = join(packageRoot, "dist/vendor/colyseus-sdk");
    rmSync(destination, { recursive: true, force: true });
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(staging, destination, { recursive: true });
    writeFileSync(sdkEntry, `export * from "${sdkTypeEntry}";\n`);
    // This entry and the upstream declarations are generated without source maps.
    // Keeping tsc's map here would point at the replaced upstream module specifier.
    rmSync(`${sdkEntry}.map`, { force: true });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  return { declarations: declarations.length, upstreamVersion: upstream.version };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = prepareColyseusSdkDeclarations();
  console.log(
    `Prepared ${result.declarations} Colyseus SDK declarations from ${result.upstreamVersion}`
  );
}
