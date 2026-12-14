export const clips = {
  quietRuins: "field.bed",
  shotA: "field.pulseA",
  shotB: "field.pulseB",
  beacon: "field.buoy",
  scoutLine: "field.scout",
  operatorLine: "field.operator"
} as const;
export const ids = {
  music: { quietRuins: "field.music" },
  sfx: { weapon: "field.pulse", beacon: "field.beacon" },
  dialogue: { scout: "field.scout", operator: "field.operator" }
};
const clip = (assetId: string, loop = false) => ({
  id: assetId,
  asset: { type: "audio" as const, assetId },
  loop
});
const dialogue = (id: string, assetId: string, priority: number) => ({
  id,
  speakerId: id,
  subtitleKey: id,
  source: { kind: "asset" as const, clips: [clip(assetId)] },
  duckingSnapshotId: "radio",
  priority
});
export const config = {
  id: "field.audio",
  music: [
    {
      id: ids.music.quietRuins,
      source: { kind: "asset" as const, clips: [clip(clips.quietRuins, true)] },
      loop: true,
      bpm: 60,
      beatsPerBar: 4,
      markers: [
        { id: "chime", positionMs: 6000 },
        { id: "loop", positionMs: 11950 }
      ]
    }
  ],
  sfx: [
    {
      id: ids.sfx.weapon,
      bus: "sfx",
      concurrency: ["burst"],
      layers: [
        {
          id: "pulse",
          selection: "sequence" as const,
          clips: [clip(clips.shotA), clip(clips.shotB)]
        }
      ]
    },
    {
      id: ids.sfx.beacon,
      bus: "sfx/ambience",
      loop: true,
      spatial: {
        minDistance: 1,
        maxDistance: 12,
        rolloff: "linear" as const,
        rolloffFactor: 1,
        distanceCulling: true
      },
      layers: [{ id: "signal", clips: [clip(clips.beacon, true)] }]
    }
  ],
  dialogue: [
    dialogue(ids.dialogue.scout, clips.scoutLine, 4),
    dialogue(ids.dialogue.operator, clips.operatorLine, 10)
  ],
  concurrency: [
    { id: "burst", maxInstances: 3, resolution: "stop-oldest" as const, retriggerMs: 35 }
  ],
  mixSnapshots: [
    {
      id: "radio",
      priority: 20,
      buses: [
        { busId: "music", volume: 0.28 },
        { busId: "sfx", volume: 0.62 }
      ]
    }
  ],
  dedupeWindowMs: 300,
  diagnosticLimit: 96
};
