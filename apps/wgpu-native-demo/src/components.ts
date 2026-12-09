import { defineComponent } from "@gamekits/world";

export type Transform3DData = {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
  sx: number;
  sy: number;
  sz: number;
};

export type OrbitalMotionData = {
  ringRadius: number;
  baseAngle: number;
  angularSpeed: number;
  baseY: number;
  waveAmp: number;
  waveFreq: number;
  wavePhase: number;
  spinX: number;
  spinY: number;
};

export type VisualBindingData = {
  objectId: string;
  meshKind: "cube" | "pillar" | "mesh";
  assetId?: string | undefined;
};

export const Transform3D = defineComponent<Transform3DData>({
  id: "wgpu.transform3d",
  create: (data) => ({
    x: data?.x ?? 0,
    y: data?.y ?? 0,
    z: data?.z ?? 0,
    rx: data?.rx ?? 0,
    ry: data?.ry ?? 0,
    rz: data?.rz ?? 0,
    sx: data?.sx ?? 1,
    sy: data?.sy ?? 1,
    sz: data?.sz ?? 1
  })
});

export const OrbitalMotion = defineComponent<OrbitalMotionData>({
  id: "wgpu.orbital_motion",
  create: (data) => ({
    ringRadius: data?.ringRadius ?? 10,
    baseAngle: data?.baseAngle ?? 0,
    angularSpeed: data?.angularSpeed ?? 0.4,
    baseY: data?.baseY ?? 1,
    waveAmp: data?.waveAmp ?? 1.2,
    waveFreq: data?.waveFreq ?? 1.8,
    wavePhase: data?.wavePhase ?? 0,
    spinX: data?.spinX ?? 0.5,
    spinY: data?.spinY ?? 0.9
  })
});

export const VisualBinding = defineComponent<VisualBindingData>({
  id: "wgpu.visual_binding",
  create: (data) => ({
    objectId: data?.objectId ?? "",
    meshKind: data?.meshKind ?? "mesh",
    assetId: data?.assetId
  })
});
