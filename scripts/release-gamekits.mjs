import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertWorkspaceReleaseState } from "./release-workspace-state.mjs";
import {
  assertReleasePlanSelection,
  createReleasePlan,
  readReleasePlan,
  releasePlanOptions,
  releaseSourceCommit,
  selectReleasePackages,
  writeReleasePlan
} from "./release-plan.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const packages = assertWorkspaceReleaseState({ root });
const options = releasePlanOptions();
const sourceCommit = releaseSourceCommit(root);
const plan = process.env.GAMEKITS_RELEASE_PLAN
  ? readReleasePlan(process.env.GAMEKITS_RELEASE_PLAN, {
      packages,
      registry: options.registry,
      sourceCommit
    })
  : await createReleasePlan({
      packages: selectReleasePackages(packages),
      workspacePackages: packages,
      sourceCommit,
      ...options
    });
assertReleasePlanSelection(plan, packages);
const pending = plan.packages.filter((entry) => entry.action !== "none");

if (pending.length === 0) {
  console.log("No package versions or dist-tags need publishing; skipping build and publish.");
} else {
  const releaseDir =
    process.env.GAMEKITS_RELEASE_DIR ?? mkdtempSync(join(tmpdir(), "gamekits-release-"));
  const planPath = process.env.GAMEKITS_RELEASE_PLAN ?? join(releaseDir, "release-plan.json");
  writeReleasePlan(planPath, plan);
  const env = { ...process.env, GAMEKITS_RELEASE_PLAN: planPath, GAMEKITS_RELEASE_DIR: releaseDir };
  const unpublished = pending.filter((entry) => entry.action === "publish");
  if (unpublished.length > 0) {
    console.log(
      `Verifying ${unpublished.map((entry) => `${entry.name}@${entry.version}`).join(", ")}.`
    );
    run(["pnpm", "verify:release:gamekits"], {
      ...env,
      GAMEKITS_RELEASE_PACKAGES: unpublished.map((entry) => entry.slug).join(",")
    });
  }
  run(["pnpm", "publish:release:gamekits"], env);
}

function run(args, env) {
  execFileSync("corepack", args, { cwd: root, env, stdio: "inherit" });
}
