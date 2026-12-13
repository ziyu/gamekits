import { createConfiguredAppHost } from "@gamekits/app-host";
import { audioLabAppDefinition } from "./app-definition";
import { createAudioLabWebProfile, type AudioLabAppContext } from "./app-profile";
import { createAudioLabAssetBundle } from "./audio-assets";
import { openAudioLabConsole } from "./console-session";
import { renderAudioLabUi } from "./ui";
import "./styles.css";

export async function mount(root: HTMLElement): Promise<void> {
  const bundle = createAudioLabAssetBundle();
  const session = await openAudioLabConsole((actions) => {
    const ui = renderAudioLabUi(root, actions);
    const context: AudioLabAppContext = { driverRoot: ui.driverRoot };
    const { host } = createConfiguredAppHost({
      app: audioLabAppDefinition,
      profile: createAudioLabWebProfile(bundle),
      context
    });
    if (!context.audio) throw new Error("Audio Lab profile did not expose the GameAudio service");
    return {
      audio: context.audio,
      assets: context.assets,
      host,
      ui,
      dispose() {
        bundle.dispose();
        ui.dispose();
      }
    };
  });
  let frameHandle: number;
  let previous: number | undefined;
  const frame = (now: number) => {
    session.tick(previous === undefined ? 0 : Math.max(0, Math.min(now - previous, 64)), now);
    previous = now;
    frameHandle = requestAnimationFrame(frame);
  };
  frameHandle = requestAnimationFrame(frame);
  window.addEventListener(
    "pagehide",
    () => {
      cancelAnimationFrame(frameHandle);
      void session.dispose();
    },
    { once: true }
  );
}
