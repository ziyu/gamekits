import type { CharacterControllerLabCourseObjectRole } from "./course";

export const CHARACTER_LAB_TORSO = { radius: 0.34, cylinderHeight: 0.62 } as const;
export const CHARACTER_LAB_HEAD_RADIUS = 0.29;
export const CHARACTER_LAB_LABEL_SIZE = { width: 3.7, height: 0.64 } as const;

export function characterLabLabelHeight(role: CharacterControllerLabCourseObjectRole): number {
  if (role === "ceiling") return 1.35;
  if (role === "platform" || role === "bumper" || role === "hazard") return 1.9;
  return 1.45;
}
