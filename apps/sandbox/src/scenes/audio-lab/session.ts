import {
  createConfiguredAppHost,
  createStandardAppProfile,
  defineGameApp
} from "@gamekits/app-host";
import { createAssetManager } from "@gamekits/asset";
import type { GameAudio } from "@gamekits/audio-core";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { servicesProfile } from "@gamekits/nsh-profile/services";
import { createHash } from "crypto";
import { content } from "sandbox-audio-content";
import { AUDIO_LAB_ASSET_GROUP } from "./audio-assets";
import { AUDIO_LAB_AUDIO_CONFIG } from "./audio-catalog";
import { openAudioLabConsole, type AudioLabConsoleSession } from "./console-session";
import type { AudioLabConsoleSink } from "./console-state";

const app = defineGameApp({
  id: "sandbox.audio-lab",
  services: [
    { id: "assets" },
    { id: "audio", dependencies: ["assets"] },
    { id: "devtools", dependencies: ["assets", "audio"] }
  ]
});

export type AudioLabNshSession = AudioLabConsoleSession & {
  devtools: DevToolsRuntime | undefined;
  afterTick(): void;
  meter(reset?: boolean): Record<string, unknown>;
};

export async function openAudioLab(ui: AudioLabConsoleSink): Promise<AudioLabNshSession> {
  const ports = servicesProfile(app.id);
  try {
    const manifest = new Map(content.map((asset) => [asset.id, asset]));
    const assets = createAssetManager({
      maxConcurrentLoads: 2,
      adapter: {
        id: "sandbox.audio-lab.pcm",
        supports: (asset) => asset.type === "audio" && manifest.has(asset.id),
        async load(asset, options) {
          const item = manifest.get(asset.id);
          if (!item) throw new Error(`Missing Audio Lab PCM: ${asset.id}`);
          const response = await fetch(item.url);
          if (!response.ok)
            throw new Error(`Audio Lab PCM request failed: ${asset.id} (${response.status})`);
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (
            bytes.byteLength !== item.bytes ||
            createHash("sha256").update(bytes).digest("hex") !== item.sha256
          ) {
            throw new Error(`Audio Lab PCM integrity check failed: ${asset.id}`);
          }
          options?.signal?.throwIfAborted();
          await ports.prepare(asset.id, bytes);
        },
        unload: (asset) => ports.release(asset.id)
      }
    });
    assets.registerMany(
      content.map((asset) => ({
        id: asset.id,
        type: "audio",
        group: AUDIO_LAB_ASSET_GROUP,
        source: { type: "resource", path: asset.url },
        estimatedBytes: asset.bytes
      }))
    );

    const context: { audio?: GameAudio | undefined; devtools?: DevToolsRuntime | undefined } = {};
    const profile = createStandardAppProfile<typeof context>({
      id: "sandbox.audio-lab.nsh",
      expose({ context: target, state }) {
        target.audio = state.audio;
        target.devtools = state.devtools;
      },
      services: {
        assets: { manager: assets, preloadGroups: () => [AUDIO_LAB_ASSET_GROUP] },
        audio: { backend: ports.backend, config: AUDIO_LAB_AUDIO_CONFIG },
        devtools: { includeSources: ["host", "assets", "audio"] }
      }
    });
    const { host } = createConfiguredAppHost({ app, profile, context });
    const session = openAudioLabConsole(() => {
      if (!context.audio) throw new Error("Audio Lab GameAudio service was not exposed");
      return { host, audio: context.audio, assets, ui, dispose: ports.closeStore };
    });
    return {
      ...session,
      devtools: context.devtools,
      afterTick: () => ports.poll(),
      meter: ports.meter
    };
  } catch (error) {
    await ports.closeStore();
    throw error;
  }
}
