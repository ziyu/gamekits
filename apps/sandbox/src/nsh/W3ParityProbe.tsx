import { Canvas, mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "@gamekits/nsh-ui";
import {
  drawNavigationMap,
  measureAiLab,
  measureBlackglass,
  type BlackglassTiming,
  probeBlackglassBatch,
  replayAiLabOnNsh,
  replayNavigationLabOnNsh,
  replayProjectileLabOnNsh,
  runBlackglass
} from "sandbox-domain";

const replays = {
  AI: replayAiLabOnNsh,
  Navigation: replayNavigationLabOnNsh,
  Projectile: replayProjectileLabOnNsh,
  Blackglass: runBlackglass,
  "Blackglass batch": probeBlackglassBatch,
  "AI timing": measureAiLab
};

function Probe() {
  const result = signal("ready");
  const payload = signal("");
  const pending = signal(false);
  const rendering = signal<BlackglassTiming | undefined>(undefined);
  const drawTimes: number[] = [];
  async function run(id: keyof typeof replays | "Blackglass timing") {
    if (pending()) return;
    pending.set(true);
    result.set(`${id} running`);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      if (id === "Blackglass timing") {
        const { snapshot, debugView, ...times } = await measureBlackglass();
        drawTimes.length = 0;
        const frameWallMs: number[] = [];
        for (let i = 0; i < 8; i += 1) {
          const began = performance.now();
          rendering.set({ snapshot, debugView, ...times });
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          frameWallMs.push(performance.now() - began);
        }
        const timing = JSON.stringify({ ...times, drawTimes, frameWallMs });
        console.log("GAMEKITS_W4_BLACKGLASS_TIMING", timing);
        payload.set(timing);
      } else {
        const value = JSON.stringify(await replays[id]());
        payload.set(value);
      }
      result.set(`${id} complete`);
    } catch (error) {
      result.set(`${id} failed: ${String(error)}`);
      console.error(`GAMEKITS_W3_PARITY ${id} error`, error);
    } finally {
      pending.set(false);
    }
  }
  return (
    <Window id="w3" title="Sandbox W3 replay" defaultSize={{ width: 640, height: 480 }}>
      <View style={{ flex: 1, gap: 8, padding: 16 }}>
        {(Object.keys(replays) as (keyof typeof replays)[]).map((id) => (
          <Button
            label={`Run ${id}`}
            testID={`w3-${id}`}
            disabled={pending}
            onPress={() => {
              void run(id);
            }}
          />
        ))}
        <Button
          label="Run Blackglass timing"
          testID="w4-blackglass-timing"
          disabled={pending}
          onPress={() => void run("Blackglass timing")}
        />
        <If when={rendering() !== undefined}>
          <Canvas
            style={{ flex: 1, minHeight: 120 }}
            draw={(context, bounds) => {
              const value = rendering();
              if (!value) return;
              const start = performance.now();
              drawNavigationMap(context, bounds.width, bounds.height, value.snapshot, {
                showNavigationOverlay: true,
                backendDebugView: value.debugView
              });
              drawTimes.push(performance.now() - start);
            }}
          />
        </If>
        <Text>{result()}</Text>
        <Text style={{ position: "absolute", bottom: 0, height: 1, color: "transparent" }}>
          {payload()}
        </Text>
      </View>
    </Window>
  );
}

mount(Probe);
