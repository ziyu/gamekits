import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { assertWorkspaceReleaseState } from "./release-workspace-state.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
assertWorkspaceReleaseState({ root });
const changesetDir = join(root, ".changeset");
const config = JSON.parse(readFileSync(join(changesetDir, "config.json"), "utf8"));
const ignoredPackages = new Set(config.ignore ?? []);
const prNumber = process.env.AUTO_CHANGESET_PR_NUMBER?.trim();
const title = firstLine(process.env.AUTO_CHANGESET_TITLE ?? git(["log", "-1", "--pretty=%s"]));
const body = process.env.AUTO_CHANGESET_BODY ?? "";
const labels = new Set(
  (process.env.AUTO_CHANGESET_LABELS ?? "")
    .split(",")
    .map((label) => label.trim().toLowerCase())
    .filter(Boolean)
);
const baseRef = process.env.AUTO_CHANGESET_BASE_REF ?? "HEAD^";
const autoFile = join(
  changesetDir,
  `${prNumber ? `auto-pr-${prNumber}` : `auto-${shortHash(title)}`}.md`
);

if (isVersionChange(title)) {
  console.log("Skipping auto changeset for version commit.");
  process.exit(0);
}

const packageBySlug = loadWorkspacePackages();
// The base branch may advance while a PR is open. Its unrelated new/deleted
// files are not PR changes and must not suppress this branch's changeset.
const diffBase = git(["merge-base", baseRef, "HEAD"]).trim();
const changedFiles = git(["diff", "--name-only", "-z", diffBase, "HEAD", "--"])
  .split("\0")
  .filter(Boolean);
const changedChangesets = changedFiles.filter(isChangesetFile);
const consumedChangesets = readConsumedChangesets();
const manualChangesets = changedChangesets.filter(
  (file) =>
    join(root, file) !== autoFile &&
    existsSync(join(root, file)) &&
    !consumedChangesets.has(file.slice(".changeset/".length, -".md".length))
);
const coveredPackages = new Set(manualChangesets.flatMap(readChangesetPackages));
const affectedPackages = resolveAffectedPackages(changedFiles, packageBySlug).filter(
  (name) => !coveredPackages.has(name)
);
if (affectedPackages.length === 0) {
  console.log("No publishable package changes detected for auto changeset.");
  removeAutoChangeset();
  process.exit(0);
}

mkdirSync(changesetDir, { recursive: true });

const bump = resolveBump();
const summary = resolveSummary();
const content = [
  "---",
  ...affectedPackages.map((name) => `"${name}": ${bump}`),
  "---",
  "",
  summary,
  ""
].join("\n");

if (existsSync(autoFile) && readFileSync(autoFile, "utf8") === content) {
  console.log(`Auto changeset is up to date: ${relativePath(autoFile)}`);
  process.exit(0);
}

writeFileSync(autoFile, content);
console.log(`Wrote auto changeset: ${relativePath(autoFile)}`);

function loadWorkspacePackages() {
  const packagesDir = join(root, "packages");
  const packages = new Map();

  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;

    const manifestPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(manifestPath)) continue;

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    if (!manifest.name || manifest.private || ignoredPackages.has(manifest.name)) continue;

    packages.set(entry.name, manifest.name);
  }

  return packages;
}

function resolveAffectedPackages(files, packages) {
  const names = new Set();

  for (const file of files) {
    const match = /^packages\/([^/]+)\/(.+)$/.exec(file);
    if (!match) continue;

    const [, slug, packageFile] = match;
    const packageName = packages.get(slug);
    if (!packageName || !isReleaseRelevantPackageFile(file, packageFile)) continue;

    names.add(packageName);
  }

  return [...names].sort();
}

function isReleaseRelevantPackageFile(file, packageFile) {
  if (packageFile.startsWith("src/")) {
    return !/(?:^|\/)(?:__tests__|__snapshots__)(?:\/|$)|\.(?:test|spec)\.[^/]+$/.test(packageFile);
  }
  if (/^(?:README(?:\..+)?|LICENSE(?:\..+)?|LICENCE(?:\..+)?)$/i.test(packageFile)) return true;
  const packageDir = file.slice(0, -packageFile.length);
  const manifest = JSON.parse(readFileSync(join(root, packageDir, "package.json"), "utf8"));
  const releaseInputs = manifest.gamekitsBuild?.releaseInputs ?? [];
  if (
    !Array.isArray(releaseInputs) ||
    releaseInputs.some(
      (input) =>
        typeof input !== "string" ||
        input.includes("*") ||
        input.split("/").some((part) => !part || part === "." || part === "..")
    )
  ) {
    throw new Error(
      `${packageDir}gamekitsBuild.releaseInputs must contain exact package-relative file paths.`
    );
  }
  if (releaseInputs.includes(packageFile)) return true;
  if (
    (manifest.files ?? []).some((path) => {
      if (typeof path !== "string" || path.includes("*") || path.startsWith("!")) return false;
      const prefix = path.replace(/^\.\//, "").replace(/\/$/, "");
      return packageFile === prefix || packageFile.startsWith(`${prefix}/`);
    })
  )
    return true;
  if (packageFile !== "package.json") return false;

  let previous;
  try {
    previous = JSON.parse(git(["show", `${diffBase}:${file}`]));
  } catch {
    return true; // A new public package always needs its first release.
  }
  delete previous.version;
  delete manifest.version;
  return !isDeepStrictEqual(previous, manifest);
}

function readConsumedChangesets() {
  const path = join(changesetDir, "pre.json");
  return new Set(existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")).changesets ?? []) : []);
}

function readChangesetPackages(file) {
  const content = readFileSync(join(root, file), "utf8");
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)?.[1];
  if (frontmatter === undefined) throw new Error(`Invalid changeset frontmatter: ${file}.`);
  return frontmatter
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const match = /^\s*["']?([^"'\s]+?)["']?\s*:\s*["']?(major|minor|patch)["']?\s*$/.exec(line);
      if (!match) throw new Error(`Invalid changeset release entry in ${file}: ${line}.`);
      return match[1];
    });
}

function isChangesetFile(file) {
  return file.startsWith(".changeset/") && file.endsWith(".md") && file !== ".changeset/README.md";
}

function resolveBump() {
  if (hasAnyLabel("changeset:major", "semver-major", "release:major")) return "major";
  if (hasAnyLabel("changeset:minor", "semver-minor", "release:minor")) return "minor";
  if (hasAnyLabel("changeset:patch", "semver-patch", "release:patch")) return "patch";
  if (/^[a-z]+(?:\([^)]+\))?!:/.test(title) || /BREAKING CHANGE:/i.test(body)) return "major";
  if (/^feat(?:\([^)]+\))?:/i.test(title)) return "minor";

  return "patch";
}

function hasAnyLabel(...candidates) {
  return candidates.some((candidate) => labels.has(candidate));
}

function resolveSummary() {
  const cleanTitle = title.replace(/^changeset:\s*/i, "").trim();
  if (cleanTitle) return cleanTitle;
  if (prNumber) return `Update GameKits packages from PR #${prNumber}.`;
  return "Update GameKits packages.";
}

function removeAutoChangeset() {
  if (!existsSync(autoFile)) return;

  unlinkSync(autoFile);
  console.log(`Removed auto changeset: ${relativePath(autoFile)}`);
}

function isVersionChange(value) {
  return /^Version GameKits packages\b/.test(firstLine(value));
}

function shortHash(value) {
  return createHash("sha1").update(value).digest("hex").slice(0, 8);
}

function firstLine(value) {
  return value.split(/\r?\n/, 1)[0]?.trim() ?? "";
}

function relativePath(path) {
  return path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
}

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" });
}
