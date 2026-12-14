import type { Physics2d, Physics3d } from "./physics-types";
import { loadPhysics2d } from "@gamekits/nsh-profile/physics2d";
import { loadPhysics3d } from "@gamekits/nsh-profile/physics3d";
export type SurveyPhysics = Physics2d & Physics3d;
export async function loadPhysics(groups?: Record<string, number>): Promise<SurveyPhysics> {
  const [flat, space] = await Promise.all([loadPhysics2d(groups), loadPhysics3d(groups)]);
  return { ...flat, three: space.three };
}
