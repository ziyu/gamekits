export const CAMP_PREVIEW = {
  viewport: { width: 260, height: 160 },
  floor: {
    position: { x: 0, y: -26, z: -18 },
    tilt: -1.1,
    scale: { x: 3.2, y: 1.7, z: 1 },
    size: 42,
    color: "#23342f",
    opacity: 0.9
  },
  cube: {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0.55, y: 0.65, z: 0.12 },
    size: 34,
    color: "#8cd6a3",
    opacity: 0.96
  },
  signal: {
    position: { x: 46, y: 18, z: 8 },
    rotation: { x: 0.2, y: 0.3, z: 0 },
    size: 28,
    scale: 0.38,
    color: "#d9b35f"
  }
} as const;

export function sampleCampPreview(elapsedMs: number) {
  const phase = elapsedMs / 1000;
  return {
    cubeRotation: {
      x: CAMP_PREVIEW.cube.rotation.x + Math.sin(phase * 0.7) * 0.18,
      y: phase * 0.85,
      z: CAMP_PREVIEW.cube.rotation.z + Math.cos(phase * 0.5) * 0.08
    },
    cubeOpacity: 0.86 + Math.sin(phase * 1.6) * 0.1,
    signalPosition: {
      ...CAMP_PREVIEW.signal.position,
      y: CAMP_PREVIEW.signal.position.y + Math.sin(phase * 1.8) * 5
    },
    signalRotation: { x: phase, y: phase * 0.6, z: phase * 1.2 }
  };
}
