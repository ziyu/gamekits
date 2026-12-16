import { DetourProjection } from "gamekits-nsh";
import type { NavigationPoint } from "@gamekits/navigation-core";
import type { RecastFieldProjector } from "../../../packages/navigation-recast/src/search/field-projection";

const RECORD_WORDS = 4;

export function createFieldProjector(
  artifact: Uint8Array,
  halfExtents: NavigationPoint
): RecastFieldProjector {
  const query = new DetourProjection(artifact, halfExtents.x, halfExtents.z ?? 0, halfExtents.y);
  let input = new Float32Array(0);
  return {
    project(points, includeFlags) {
      const words = points.length * RECORD_WORDS;
      if (input.length < words) input = new Float32Array(words);
      for (let index = 0; index < points.length; index += 1) {
        const point = points[index]!;
        const offset = index * RECORD_WORDS;
        input[offset] = point.x;
        input[offset + 1] = point.z ?? 0;
        input[offset + 2] = point.y;
      }
      const output = query.project(new Uint8Array(input.buffer, 0, words * 4), includeFlags);
      const refs = new Uint32Array(output.buffer, output.byteOffset, words);
      const positions = new Float32Array(output.buffer, output.byteOffset, words);
      return {
        ref: (index) => refs[index * RECORD_WORDS + 3]!,
        point(index) {
          const offset = index * RECORD_WORDS;
          return { x: positions[offset]!, y: positions[offset + 2]!, z: positions[offset + 1]! };
        }
      };
    },
    dispose() {
      query.dispose();
      input = new Float32Array(0);
    }
  };
}
