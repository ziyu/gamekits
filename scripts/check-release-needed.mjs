import { appendFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { assertWorkspaceReleaseState } from "./release-workspace-state.mjs";
import {
  createReleasePlan,
  releasePlanOptions,
  releaseSourceCommit,
  selectReleasePackages,
  writeReleasePlan
} from "./release-plan.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const workspacePackages = assertWorkspaceReleaseState({ root });
const packages = selectReleasePackages(workspacePackages);
const sourceCommit = releaseSourceCommit(root);
const plan = await createReleasePlan({
  packages,
  workspacePackages,
  sourceCommit,
  ...releasePlanOptions()
});
const pending = plan.packages.filter((entry) => entry.action !== "none");
const missing = pending.filter((entry) => entry.action === "publish");
const stale = pending.filter((entry) => entry.action === "retag");
const planPath =
  process.env.GAMEKITS_RELEASE_PLAN ??
  (process.env.GAMEKITS_RELEASE_DIR && join(process.env.GAMEKITS_RELEASE_DIR, "release-plan.json"));
if (planPath) writeReleasePlan(planPath, plan);

writeOutput("should-publish", String(pending.length > 0));
writeOutput("publish-packages", pending.map((entry) => entry.slug).join(","));
writeOutput("missing-packages", missing.map((entry) => `${entry.name}@${entry.version}`).join(","));
writeOutput(
  "stale-dist-tags",
  stale.map((entry) => `${entry.name}:${entry.tagsToUpdate.join("+")}`).join(",")
);
if (planPath) writeOutput("plan-path", planPath);

if (pending.length === 0) {
  console.log(
    `All ${packages.length} selected package version(s) are published; no npm work is needed.`
  );
} else {
  for (const entry of pending) {
    console.log(
      `${entry.action}: ${entry.name}@${entry.version} (${entry.tagsToUpdate.join(", ")}).`
    );
  }
}

function writeOutput(name, value) {
  if (!process.env.GITHUB_OUTPUT) {
    console.log(`${name}=${value}`);
    return;
  }
  appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
