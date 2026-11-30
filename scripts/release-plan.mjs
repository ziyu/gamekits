import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname } from "node:path";
import {
  inferDistTag,
  parseAdditionalDistTags,
  resolveRequiredDistTags,
  validateDistTagPolicy
} from "./release-dist-tags.mjs";
import { fetchPackageMetadata } from "./release-registry.mjs";
import {
  resolvePublishDependencyRange,
  resolveReleasePackages
} from "./release-workspace-state.mjs";

export const defaultRegistry = "https://registry.npmjs.org";

export function releaseSourceCommit(root, env = process.env) {
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  if (env.GITHUB_SHA !== undefined && env.GITHUB_SHA !== commit) {
    throw new Error(`GITHUB_SHA ${env.GITHUB_SHA} does not match checked out commit ${commit}.`);
  }
  return commit;
}

export function parsePackageSlugs(value, name = "GAMEKITS_PUBLISH_PACKAGES") {
  if (value === undefined) return undefined;
  const slugs = value.split(",").map((slug) => slug.trim());
  if (slugs.some((slug) => !slug)) {
    throw new Error(`${name} must contain a non-empty comma-separated list of package slugs.`);
  }
  if (new Set(slugs).size !== slugs.length) {
    throw new Error(`${name} must not contain duplicate package slugs.`);
  }
  return slugs;
}

export function selectReleasePackages(packages, env = process.env) {
  return resolveReleasePackages({
    packages,
    packageSlugs: parsePackageSlugs(env.GAMEKITS_PUBLISH_PACKAGES),
    releaseVersion: env.GAMEKITS_RELEASE_VERSION
  });
}

export function assertReleasePlanSelection(plan, packages, env = process.env) {
  const slugs = plan.packages.map((entry) => entry.slug);
  resolveReleasePackages({
    packages,
    packageSlugs: slugs,
    releaseVersion: env.GAMEKITS_RELEASE_VERSION
  });
  if (env.GAMEKITS_PUBLISH_PACKAGES !== undefined) {
    const selected = selectReleasePackages(packages, env)
      .map((entry) => entry.slug)
      .sort();
    if (JSON.stringify(selected) !== JSON.stringify([...slugs].sort())) {
      throw new Error("GAMEKITS_PUBLISH_PACKAGES does not match the saved release plan.");
    }
  }
  if (
    env.GAMEKITS_NPM_TAG !== undefined &&
    plan.packages.some((entry) => entry.distTag !== env.GAMEKITS_NPM_TAG)
  ) {
    throw new Error("GAMEKITS_NPM_TAG does not match the saved release plan.");
  }
  if (env.GAMEKITS_NPM_ADDITIONAL_TAGS !== undefined) {
    const additionalDistTags = parseAdditionalDistTags(env.GAMEKITS_NPM_ADDITIONAL_TAGS);
    for (const entry of plan.packages) {
      const requested = resolveRequiredDistTags({ additionalDistTags, distTag: entry.distTag });
      const saved =
        entry.requiredDistTags ??
        resolveRequiredDistTags({ additionalDistTags: entry.tagsToUpdate, distTag: entry.distTag });
      if (JSON.stringify(requested) !== JSON.stringify([...saved].sort())) {
        throw new Error("GAMEKITS_NPM_ADDITIONAL_TAGS does not match the saved release plan.");
      }
    }
  }
}

export async function createReleasePlan({
  packages,
  workspacePackages = packages,
  plannedPackages = packages,
  registry = defaultRegistry,
  sourceCommit,
  distTag,
  additionalDistTags = [],
  fetchMetadata = fetchPackageMetadata
}) {
  const plans = [];
  const metadataByName = new Map();
  async function metadataFor(name) {
    if (!metadataByName.has(name)) metadataByName.set(name, await fetchMetadata(registry, name));
    return metadataByName.get(name);
  }
  for (const entry of packages) {
    const tag = distTag ?? inferDistTag(entry.version);
    const tags = resolveRequiredDistTags({ additionalDistTags, distTag: tag });
    for (const value of tags) assertDistTag(value);
    validateDistTagPolicy({ additionalDistTags, distTag: tag, version: entry.version });
    const metadata = await metadataFor(entry.name);
    const versionExists = Boolean(metadata?.versions?.[entry.version]);
    const currentTag = metadata?.["dist-tags"]?.[tag];
    if (!versionExists && currentTag && compareVersions(currentTag, entry.version) > 0) {
      throw new Error(
        `Refusing to publish ${entry.name}@${entry.version}: dist-tag "${tag}" already points to newer version ${currentTag}.`
      );
    }
    const tagsToUpdate = tags.filter((value) =>
      shouldUpdateDistTag(metadata?.["dist-tags"]?.[value], entry.version)
    );
    const registryGitHead = metadata?.versions?.[entry.version]?.gitHead;
    plans.push({
      name: entry.name,
      slug: entry.slug,
      version: entry.version,
      distTag: tag,
      isNewPackage: metadata === undefined,
      versionExists,
      primaryTagCurrent: currentTag === entry.version,
      requiredDistTags: tags,
      tagsToUpdate,
      action: !versionExists ? "publish" : tagsToUpdate.length > 0 ? "retag" : "none",
      ...(typeof registryGitHead === "string" && /^[a-f\d]{40,64}$/i.test(registryGitHead)
        ? { registryGitHead }
        : {})
    });
  }
  for (const plan of plans.filter((entry) => entry.action === "publish")) {
    const manifest = packages.find((entry) => entry.name === plan.name).manifest;
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const [name, range] of Object.entries(manifest?.[field] ?? {})) {
        if (!name.startsWith("@gamekits/")) continue;
        if (field === "peerDependencies" && manifest.peerDependenciesMeta?.[name]?.optional)
          continue;
        const version = resolvePublishDependencyRange(name, range, workspacePackages);
        // Exact workspace references require that exact artifact. General semver
        // ranges keep their authored meaning and are checked by the frozen workspace install.
        if (!/^\d+\.\d+\.\d+(?:[-+][\da-zA-Z.+-]+)?$/.test(version)) continue;
        if (plannedPackages.some((entry) => entry.name === name && entry.version === version))
          continue;
        const metadata = await metadataFor(name);
        if (!metadata?.versions?.[version]) {
          throw new Error(
            `${plan.name}@${plan.version} requires unpublished ${name}@${version}. Include that dependency in GAMEKITS_PUBLISH_PACKAGES.`
          );
        }
      }
    }
  }
  return { schemaVersion: 1, registry, sourceCommit, packages: plans };
}

export function releasePlanOptions(env = process.env) {
  return {
    registry: env.GAMEKITS_NPM_REGISTRY ?? defaultRegistry,
    distTag: env.GAMEKITS_NPM_TAG,
    additionalDistTags: parseAdditionalDistTags(env.GAMEKITS_NPM_ADDITIONAL_TAGS)
  };
}

export function readReleasePlan(path, { packages, registry, sourceCommit } = {}) {
  const plan = JSON.parse(readFileSync(path, "utf8"));
  if (plan?.schemaVersion !== 1 || !Array.isArray(plan.packages)) {
    throw new Error(`Invalid release plan: ${path}.`);
  }
  if (typeof plan.sourceCommit !== "string" || !/^[a-f\d]{40,64}$/i.test(plan.sourceCommit)) {
    throw new Error(`Invalid source commit in release plan: ${path}.`);
  }
  if (typeof plan.registry !== "string" || !/^https?:\/\//.test(plan.registry)) {
    throw new Error(`Invalid registry in release plan: ${path}.`);
  }
  if (registry !== undefined && trimSlash(plan.registry) !== trimSlash(registry)) {
    throw new Error(`Release plan registry ${plan.registry} does not match ${registry}.`);
  }
  if (sourceCommit !== undefined && plan.sourceCommit !== sourceCommit) {
    throw new Error(
      `Release plan belongs to ${plan.sourceCommit}; current commit is ${sourceCommit}.`
    );
  }
  const names = new Set();
  for (const entry of plan.packages) {
    if (
      typeof entry.slug !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.slug) ||
      entry.name !== `@gamekits/${entry.slug}` ||
      names.has(entry.name) ||
      !["publish", "retag", "none"].includes(entry.action) ||
      typeof entry.isNewPackage !== "boolean" ||
      typeof entry.versionExists !== "boolean" ||
      !Array.isArray(entry.tagsToUpdate) ||
      (entry.action !== "publish" && !entry.versionExists) ||
      (entry.published !== undefined && typeof entry.published !== "boolean") ||
      (entry.registryGitHead !== undefined && !/^[a-f\d]{40,64}$/i.test(entry.registryGitHead)) ||
      (entry.requiredDistTags !== undefined && !Array.isArray(entry.requiredDistTags))
    ) {
      throw new Error(`Invalid package entry in release plan: ${JSON.stringify(entry)}.`);
    }
    parseVersion(entry.version);
    assertDistTag(entry.distTag);
    for (const tag of entry.tagsToUpdate) assertDistTag(tag);
    for (const tag of entry.requiredDistTags ?? []) assertDistTag(tag);
    validateDistTagPolicy({
      additionalDistTags: entry.tagsToUpdate,
      distTag: entry.distTag,
      version: entry.version
    });
    names.add(entry.name);
    if (packages) {
      const workspacePackage = packages.find((candidate) => candidate.name === entry.name);
      if (!workspacePackage || workspacePackage.version !== entry.version) {
        throw new Error(
          `${entry.name}@${entry.version} in the release plan does not match the workspace.`
        );
      }
    }
  }
  return plan;
}

export function writeReleasePlan(path, plan) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(plan, null, 2)}\n`);
}

export function orderReleasePackages(entries, workspacePackages) {
  const selected = new Map(entries.map((entry) => [entry.name, entry]));
  const workspace = new Map(workspacePackages.map((entry) => [entry.name, entry]));
  const visiting = new Set();
  const visited = new Set();
  const ordered = [];
  function visit(name) {
    if (visited.has(name)) return;
    if (visiting.has(name)) throw new Error(`Circular release dependency at ${name}.`);
    const entry = workspace.get(name);
    if (!entry) throw new Error(`Unknown release dependency: ${name}.`);
    visiting.add(name);
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      for (const dependency of Object.keys(entry.manifest[field] ?? {}).sort()) {
        if (dependency.startsWith("@gamekits/")) visit(dependency);
      }
    }
    visiting.delete(name);
    visited.add(name);
    if (selected.has(name)) ordered.push(selected.get(name));
  }
  for (const entry of [...entries].sort((left, right) => left.slug.localeCompare(right.slug))) {
    visit(entry.name);
  }
  return ordered;
}

export function shouldUpdateDistTag(currentVersion, targetVersion) {
  return (
    currentVersion === undefined ||
    (currentVersion !== targetVersion && compareVersions(currentVersion, targetVersion) <= 0)
  );
}

export function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = compareNumeric(a.numbers[index], b.numbers[index]);
    if (difference !== 0) return difference;
  }
  if (!a.prerelease.length || !b.prerelease.length) {
    return a.prerelease.length ? -1 : b.prerelease.length ? 1 : 0;
  }
  const length = Math.max(a.prerelease.length, b.prerelease.length);
  for (let index = 0; index < length; index += 1) {
    const first = a.prerelease[index];
    const second = b.prerelease[index];
    if (first === undefined) return -1;
    if (second === undefined) return 1;
    if (first === second) continue;
    const firstNumeric = /^\d+$/.test(first);
    const secondNumeric = /^\d+$/.test(second);
    if (firstNumeric && secondNumeric) return compareNumeric(first, second);
    if (firstNumeric !== secondNumeric) return firstNumeric ? -1 : 1;
    return first < second ? -1 : 1;
  }
  return 0;
}

function parseVersion(version) {
  const match =
    typeof version === "string" &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*))?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.exec(
      version
    );
  if (!match || match[4]?.split(".").some((part) => /^0\d+$/.test(part))) {
    throw new Error(`Invalid release version: ${String(version)}.`);
  }
  return { numbers: match.slice(1, 4), prerelease: match[4]?.split(".") ?? [] };
}

function compareNumeric(left, right) {
  return BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0;
}

function assertDistTag(tag) {
  if (typeof tag !== "string" || !/^[a-zA-Z][a-zA-Z\d._-]*$/.test(tag)) {
    throw new Error(`Invalid npm dist-tag: ${String(tag)}.`);
  }
}

function trimSlash(value) {
  return value.replace(/\/+$/, "");
}
