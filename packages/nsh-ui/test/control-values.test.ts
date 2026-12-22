import { expect, it } from "vitest";
import { clampStep } from "../src/values";

it("steps from a nonzero minimum without accumulating binary rounding errors", () => {
  let position = 0.05;
  for (let index = 0; index < 6; index++) position = clampStep(position + 0.1, 0.05, 1, 0.1);
  expect(position).toBe(0.65);
  expect(clampStep(-1, 0.05, 1, 0.1)).toBe(0.05);
  expect(clampStep(1.05, 0.05, 1, 0.1)).toBe(1);
});
