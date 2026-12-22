import type { CombatRangeAction, CombatRangeSnapshot } from "./runtime";

export const ACTIONS: Array<{
  id: CombatRangeAction;
  index: string;
  label: string;
  detail: string;
}> = [
  { id: "melee", index: "01", label: "Melee Sweep", detail: "short overlap" },
  { id: "hitscan", index: "02", label: "Pulse Shot", detail: "instant ray" },
  { id: "projectile", index: "03", label: "Arc Bolt", detail: "physical projectile" },
  { id: "area", index: "04", label: "Shock Ring", detail: "multi-target area" },
  { id: "cover", index: "05", label: "Cover Test", detail: "blocker lane" },
  { id: "heal", index: "06", label: "Field Repair", detail: "ally direct" }
];

export const ACTOR_ROWS = [
  ["close-target", "Close Drone"],
  ["area-target-left", "Ring Drone A"],
  ["area-target", "Ring Drone B"],
  ["area-target-right", "Ring Drone C"],
  ["covered-target", "Covered Drone"],
  ["support-drone", "Support Drone"]
] as const;

export function describeResult(snapshot: CombatRangeSnapshot): string {
  if (snapshot.lastAction === "reset") {
    return "Range re-armed. All targets restored; active bolts cleared.";
  }
  const result = snapshot.lastResult;
  if (!result) {
    return "Select a delivery to begin the exercise.";
  }
  if (result.status === "rejected") {
    return `Delivery rejected: ${result.message}`;
  }
  if (result.projectile) {
    return "Arc bolt launched. Its entity now advances through the physical lane.";
  }
  if (result.blockedBy) {
    return "Cover held. The physical query stopped before the protected drone.";
  }
  if (result.hits.length === 0) {
    return "Delivery resolved without an eligible target.";
  }
  const names = result.hits.map((hit) => readableActor(hit.targetActorId)).join(", ");
  if (snapshot.lastAction === "area") {
    return `Shock Ring locked ${result.hits.length} hostile targets: ${names}.`;
  }
  return `${actionLabel(snapshot.lastAction)} connected with ${names}.`;
}

function actionLabel(action: CombatRangeSnapshot["lastAction"]): string {
  return ACTIONS.find((entry) => entry.id === action)?.label ?? "Delivery";
}

function readableActor(actorId: string): string {
  return actorId.split(".").at(-1)?.replaceAll("-", " ") ?? actorId;
}
