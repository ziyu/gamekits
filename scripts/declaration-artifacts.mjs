import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { decode, encode } from "@jridgewell/sourcemap-codec";
import ts from "typescript";

const declarationSuffix = /\.d\.(?:ts|mts|cts)$/;
const declarationExtensions = [".d.ts", ".d.mts", ".d.cts"];

function collectFiles(directory, files = new Set()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectFiles(path, files);
    } else if (entry.isFile()) {
      files.add(path);
    }
  }
  return files;
}

function isWithinDirectory(directory, path) {
  const pathFromDirectory = relative(directory, path);
  return (
    pathFromDirectory !== ".." &&
    !pathFromDirectory.startsWith(`..${sep}`) &&
    !isAbsolute(pathFromDirectory)
  );
}

function declarationTarget(path, files) {
  if (declarationSuffix.test(path)) {
    return files.has(path) ? path : undefined;
  }

  const extension = /\.(?:[cm]?[jt]s|[jt]sx)$/.exec(path)?.[0];
  if (extension) {
    const declarationExtension =
      extension === ".mjs" || extension === ".mts"
        ? ".d.mts"
        : extension === ".cjs" || extension === ".cts"
          ? ".d.cts"
          : ".d.ts";
    const candidate = `${path.slice(0, -extension.length)}${declarationExtension}`;
    return files.has(candidate) ? candidate : undefined;
  }

  // Keep TypeScript's file-before-directory preference. Every candidate must
  // exist in this package's output; workspace source paths are never consulted.
  for (const base of [path, join(path, "index")]) {
    const candidates = declarationExtensions
      .map((extension) => `${base}${extension}`)
      .filter((candidate) => files.has(candidate));
    if (candidates.length > 1) {
      throw new Error(`Ambiguous declaration target: ${path}`);
    }
    if (candidates.length === 1) {
      return candidates[0];
    }
  }

  return undefined;
}

function resolveSpecifier(specifier, declarationPath, directory, files) {
  if (
    specifier !== "." &&
    specifier !== ".." &&
    !specifier.startsWith("./") &&
    !specifier.startsWith("../")
  ) {
    return specifier;
  }

  const path = resolve(dirname(declarationPath), specifier);
  if (!isWithinDirectory(directory, path)) {
    throw new Error(`Declaration import escapes dist: ${declarationPath}: ${specifier}`);
  }

  const target = declarationTarget(path, files);
  if (!target) {
    throw new Error(`Cannot resolve declaration import: ${declarationPath}: ${specifier}`);
  }

  const runtimePath = target
    .replace(/\.d\.ts$/, ".js")
    .replace(/\.d\.mts$/, ".mjs")
    .replace(/\.d\.cts$/, ".cjs");
  const relativePath = relative(dirname(declarationPath), runtimePath).split(sep).join("/");
  return relativePath.startsWith("../") ? relativePath : `./${relativePath}`;
}

function moduleSpecifier(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal;
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isModuleDeclaration(node)) {
    return node.name;
  }
  return undefined;
}

function createEdit(sourceFile, node, specifier) {
  const start = node.getStart(sourceFile);
  const oldText = sourceFile.text.slice(start, node.end);
  const quote = oldText[0];
  const escaped = JSON.stringify(specifier).slice(1, -1);
  const newText = `${quote}${quote === "'" ? escaped.replaceAll("'", "\\'") : escaped}${quote}`;

  // Most changes only append an extension. Keeping the edit minimal also keeps
  // source-map anchors on the original quote and following tokens accurate.
  let prefix = 0;
  while (
    prefix < oldText.length &&
    prefix < newText.length &&
    oldText[prefix] === newText[prefix]
  ) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < oldText.length - prefix &&
    suffix < newText.length - prefix &&
    oldText[oldText.length - suffix - 1] === newText[newText.length - suffix - 1]
  ) {
    suffix += 1;
  }

  return {
    start: start + prefix,
    end: node.end - suffix,
    text: newText.slice(prefix, newText.length - suffix)
  };
}

function remapOffset(offset, edits) {
  let delta = 0;
  for (const edit of edits) {
    if (offset < edit.start) {
      break;
    }
    if (offset < edit.end) {
      return edit.start + delta + Math.min(offset - edit.start, edit.text.length);
    }
    delta += edit.text.length - (edit.end - edit.start);
  }
  return offset + delta;
}

function rewriteDeclarationMap(path, sourceFile, nextSourceFile, edits) {
  const map = JSON.parse(readFileSync(path, "utf8"));
  if (map.version !== 3 || typeof map.mappings !== "string" || map.sections) {
    throw new Error(`Unsupported declaration source map: ${path}`);
  }

  const oldLines = sourceFile.getLineStarts();
  const mappings = [];
  for (const [line, segments] of decode(map.mappings).entries()) {
    for (const segment of segments) {
      const oldOffset = oldLines[line] + segment[0];
      if (oldLines[line] === undefined || oldOffset > sourceFile.text.length) {
        throw new Error(`Invalid declaration source-map position: ${path}:${line + 1}`);
      }
      const position = nextSourceFile.getLineAndCharacterOfPosition(remapOffset(oldOffset, edits));
      while (mappings.length <= position.line) {
        mappings.push([]);
      }
      mappings[position.line].push([position.character, ...segment.slice(1)]);
    }
  }

  return `${JSON.stringify({ ...map, mappings: encode(mappings) })}\n`;
}

/** Make emitted declarations consumable by both Node ESM and bundler resolvers. */
export function rewriteDeclarationImports(distDirectory) {
  const directory = resolve(distDirectory);
  const files = collectFiles(directory);
  const writes = new Map();
  let rewrittenSpecifiers = 0;
  let rewrittenDeclarations = 0;

  for (const path of files) {
    if (!declarationSuffix.test(path)) {
      continue;
    }
    const source = readFileSync(path, "utf8");
    const sourceFile = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const edits = [];
    function visit(node) {
      const specifier = moduleSpecifier(node);
      if (specifier && ts.isStringLiteral(specifier)) {
        const resolved = resolveSpecifier(specifier.text, path, directory, files);
        if (resolved !== specifier.text) {
          edits.push(createEdit(sourceFile, specifier, resolved));
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(sourceFile);
    if (edits.length === 0) {
      continue;
    }
    edits.sort((left, right) => left.start - right.start);
    let nextSource = source;
    for (const edit of edits.toReversed()) {
      nextSource = `${nextSource.slice(0, edit.start)}${edit.text}${nextSource.slice(edit.end)}`;
    }
    writes.set(path, nextSource);
    const mapPath = `${path}.map`;
    if (files.has(mapPath)) {
      const nextSourceFile = ts.createSourceFile(path, nextSource, ts.ScriptTarget.Latest, true);
      writes.set(mapPath, rewriteDeclarationMap(mapPath, sourceFile, nextSourceFile, edits));
    }
    rewrittenSpecifiers += edits.length;
    rewrittenDeclarations += 1;
  }

  // Resolve every declaration before writing anything, so a missing output or
  // malformed map fails the build without partially rewritten declarations.
  for (const [path, contents] of writes) {
    writeFileSync(path, contents);
  }
  return { rewrittenDeclarations, rewrittenSpecifiers };
}
