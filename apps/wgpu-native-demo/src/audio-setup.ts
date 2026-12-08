import { createGameAudio, type GameAudio } from "@gamekits/audio-core";
import type { AudioBackend } from "@gamekits/audio-core/backend";

export const DEMO_BGM_TRACK_ID = "music.ambient_orbit";
export const DEMO_SFX_FOOTSTEP_LEFT = "sfx.footstep_left";
export const DEMO_SFX_FOOTSTEP_RIGHT = "sfx.footstep_right";
export const DEMO_SFX_UI_CLICK = "sfx.ui_click";
export const DEMO_SFX_ACTION_SALUTE = "sfx.action_salute";
export const DEMO_LISTENER_ID = "listener.camera";
export const DEMO_HERO_EMITTER_ID = "emitter.guardian.leader";

export function createDemoGameAudio(backend: AudioBackend): GameAudio {
  return createGameAudio({
    id: "wgpu.demo.audio",
    backend,
    disposeBackend: false,
    buses: [
      { id: "master", volume: 0.8 },
      { id: "music", parentId: "master", volume: 0.55 },
      { id: "sfx", parentId: "master", volume: 0.95 },
      { id: "ui", parentId: "master", volume: 0.75 }
    ],
    music: [
      {
        id: DEMO_BGM_TRACK_ID,
        bus: "music",
        volume: 0.55,
        loop: true,
        source: {
          kind: "asset",
          clips: [
            {
              id: "bgm_ambient_orbit",
              asset: { type: "audio", assetId: "audio.bgm.ambient_orbit" },
              loop: true
            }
          ]
        }
      }
    ],
    sfx: [
      {
        id: DEMO_SFX_FOOTSTEP_LEFT,
        bus: "sfx",
        volume: 0.85,
        pitch: { min: 0.96, max: 1.04 },
        spatial: { minDistance: 2, maxDistance: 68, rolloff: "inverse", rolloffFactor: 1.0 },
        layers: [
          {
            id: "step_l",
            clips: [
              {
                id: "footstep_left",
                asset: { type: "audio", assetId: "audio.footstep_left" }
              }
            ]
          }
        ]
      },
      {
        id: DEMO_SFX_FOOTSTEP_RIGHT,
        bus: "sfx",
        volume: 0.85,
        pitch: { min: 0.96, max: 1.04 },
        spatial: { minDistance: 2, maxDistance: 68, rolloff: "inverse", rolloffFactor: 1.0 },
        layers: [
          {
            id: "step_r",
            clips: [
              {
                id: "footstep_right",
                asset: { type: "audio", assetId: "audio.footstep_right" }
              }
            ]
          }
        ]
      },
      {
        id: DEMO_SFX_UI_CLICK,
        bus: "ui",
        volume: 0.75,
        layers: [
          {
            id: "click",
            clips: [
              {
                id: "ui_click",
                asset: { type: "audio", assetId: "audio.ui_click" }
              }
            ]
          }
        ]
      },
      {
        id: DEMO_SFX_ACTION_SALUTE,
        bus: "sfx",
        volume: 0.9,
        spatial: { minDistance: 2, maxDistance: 72, rolloff: "inverse", rolloffFactor: 1.0 },
        layers: [
          {
            id: "salute",
            clips: [
              {
                id: "action_salute",
                asset: { type: "audio", assetId: "audio.action_salute" }
              }
            ]
          }
        ]
      }
    ]
  });
}
