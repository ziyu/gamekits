import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const internalWorkspaceScope = "@gamekits/";
const publicPackageScope = "@gamekits/";
const dependencyFields = [
  "dependencies",
  "peerDependencies",
  "optionalDependencies",
  "optionalPeerDependencies"
];
const semverPattern =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function readPublishableWorkspacePackages(root) {
  const packagesDir = join(root, "packages");

  return readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const manifestPath = join(packagesDir, entry.name, "package.json");
      if (!existsSync(manifestPath)) {
        return undefined;
      }

      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (manifest.private === true) {
        return undefined;
      }

      return {
        manifest,
        manifestPath,
        name: manifest.name,
        publicName:
          typeof manifest.name === "string" ? publicPackageName(manifest.name) : manifest.name,
        slug: entry.name,
        version: manifest.version
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.slug.localeCompare(right.slug));
}

export function validateWorkspaceReleaseState({ changesetConfig, packages }) {
  const issues = [];
  const packageNames = packages.map((entry) => entry.name);
  const publishableNames = new Set(packageNames);

  if (packages.length === 0) {
    issues.push("No publishable packages were found under packages/.");
  }

  const duplicatePackageNames = duplicates(packageNames.filter((name) => typeof name === "string"));
  if (duplicatePackageNames.length > 0) {
    issues.push(`Duplicate publishable package names: ${duplicatePackageNames.join(", ")}.`);
  }

  for (const entry of packages) {
    const expectedName = `${internalWorkspaceScope}${entry.slug}`;
    if (entry.name !== expectedName) {
      issues.push(
        `${entry.manifestPath} must be named ${expectedName}; found ${String(entry.name)}.`
      );
    }
    if (typeof entry.version !== "string" || !semverPattern.test(entry.version)) {
      issues.push(
        `${entry.name ?? entry.slug} has an invalid release version: ${String(entry.version)}.`
      );
    }
    for (const field of dependencyFields) {
      for (const [name, range] of Object.entries(entry.manifest[field] ?? {})) {
        if (!name.startsWith(internalWorkspaceScope) && !String(range).startsWith("workspace:")) {
          continue;
        }
        try {
          resolvePublishDependencyRange(name, range, packages);
        } catch (error) {
          issues.push(`${entry.name} ${field}: ${error.message}`);
        }
      }
    }
  }

  for (const field of ["fixed", "linked"]) {
    if (!Array.isArray(changesetConfig[field]) || changesetConfig[field].length !== 0) {
      issues.push(`Changesets ${field} must be an empty array for independent package releases.`);
    }
  }

  const ignoredPublishable = (Array.isArray(changesetConfig.ignore) ? changesetConfig.ignore : [])
    .filter((name) => publishableNames.has(name))
    .sort();
  if (ignoredPublishable.length > 0) {
    issues.push(
      `Publishable packages cannot be ignored by Changesets: ${ignoredPublishable.join(", ")}.`
    );
  }

  return issues;
}

export function assertWorkspaceReleaseState({ root }) {
  const packages = readPublishableWorkspacePackages(root);
  const changesetConfig = JSON.parse(readFileSync(join(root, ".changeset", "config.json"), "utf8"));
  const issues = validateWorkspaceReleaseState({ changesetConfig, packages });

  if (issues.length > 0) {
    throw new Error(`Invalid workspace release state:\n- ${issues.join("\n- ")}`);
  }

  return packages;
}

export function resolveReleasePackages({ packages, packageSlugs, releaseVersion }) {
  if (packageSlugs !== undefined && !Array.isArray(packageSlugs)) {
    throw new Error("Release package slugs must be an array.");
  }
  const slugs = packageSlugs ?? packages.map(({ slug }) => slug);
  if (duplicates(slugs).length > 0)
    throw new Error("Release package slugs must not contain duplicates.");
  const bySlug = new Map(packages.map((entry) => [entry.slug, entry]));
  return slugs.map((slug) => {
    if (typeof slug !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || !bySlug.has(slug)) {
      throw new Error(`Unknown or non-publishable release package: ${String(slug)}.`);
    }
    const entry = bySlug.get(slug);
    if (releaseVersion !== undefined && entry.version !== releaseVersion) {
      throw new Error(
        `${entry.name} has version ${entry.version}; expected ${releaseVersion}. Release versions cannot be overridden.`
      );
    }
    return entry;
  });
}

export function resolvePublishDependencyRange(name, range, workspacePackages) {
  if (typeof range !== "string" || range.length === 0) {
    throw new Error(`Invalid dependency range for ${name}: ${String(range)}.`);
  }
  const isWorkspaceRange = range.startsWith("workspace:");
  if (!name.startsWith(internalWorkspaceScope) && !isWorkspaceRange) return range;
  const dependency = workspacePackages.find((entry) => entry.name === name);
  if (!dependency) throw new Error(`Dependency ${name} is not a publishable workspace package.`);
  if (!isWorkspaceRange) return range;
  const specifier = range.slice("workspace:".length);
  if (specifier === "*") return dependency.version;
  if (specifier === "^" || specifier === "~") return `${specifier}${dependency.version}`;
  // Explicit semver ranges keep their authored meaning. The frozen workspace install
  // validates their resolution; do not replace them
  // with the publishing package's version or reimplement npm's range grammar here.
  if (!/^[~^<>=*0-9]/.test(specifier) || /[/:\\]/.test(specifier)) {
    throw new Error(`Unsupported workspace dependency range for ${name}: ${range}.`);
  }
  return specifier;
}

export function assertPreparedReleaseState({ packageSlugs, releaseDir, workspacePackages }) {
  const issues = [];
  const packages = resolveReleasePackages({ packages: workspacePackages, packageSlugs });

  for (const { slug, version, manifest: source } of packages) {
    const manifestPath = join(releaseDir, "packages", slug, "package.json");
    const tarballPath = join(releaseDir, "tarballs", `gamekits-${slug}-${version}.tgz`);
    if (!existsSync(manifestPath)) {
      issues.push(`Missing prepared manifest for ${slug}: ${manifestPath}.`);
      continue;
    }

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const expectedName = `${publicPackageScope}${slug}`;
    if (manifest.name !== expectedName) {
      issues.push(`${manifestPath} must be named ${expectedName}; found ${String(manifest.name)}.`);
    }
    if (manifest.version !== version) {
      issues.push(
        `${manifest.name ?? slug} prepared version is ${String(manifest.version)}; expected ${version}.`
      );
    }

    for (const field of dependencyFields) {
      const sourceRanges = source[field] ?? {};
      const preparedRanges = manifest[field] ?? {};
      for (const name of new Set([...Object.keys(sourceRanges), ...Object.keys(preparedRanges)])) {
        const expectedRange =
          sourceRanges[name] === undefined
            ? undefined
            : resolvePublishDependencyRange(name, sourceRanges[name], workspacePackages);
        if (preparedRanges[name] !== expectedRange) {
          issues.push(
            `${manifest.name} ${field}.${name} is ${String(preparedRanges[name])}; expected ${String(expectedRange)}.`
          );
        }
      }
    }

    if (!existsSync(tarballPath)) {
      issues.push(`Missing prepared tarball for ${manifest.name ?? slug}: ${tarballPath}.`);
    }
  }

  if (issues.length > 0) {
    throw new Error(`Invalid prepared release state:\n- ${issues.join("\n- ")}`);
  }
}

export function publicPackageName(name) {
  return name.replace(/^@gamekits\//, publicPackageScope);
}

function duplicates(values) {
  const seen = new Set();
  const duplicateValues = new Set();
  for (const value of values) {
    if (seen.has(value)) {
      duplicateValues.add(value);
    }
    seen.add(value);
  }
  return [...duplicateValues].sort();
}
