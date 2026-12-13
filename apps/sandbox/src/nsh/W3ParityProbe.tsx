import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "@gamekits/nsh-ui";
import {
  replayAiLabOnNsh,
  replayNavigationLabOnNsh,
  replayProjectileLabOnNsh,
  runBlackglass
} from "sandbox-domain";

const replays = {
  AI: replayAiLabOnNsh,
  Navigation: replayNavigationLabOnNsh,
  Projectile: replayProjectileLabOnNsh,
  Blackglass: runBlackglass
};

function Probe() {
  const result = signal("ready");
  const payload = signal("");
  const pending = signal(false);
  async function run(id: keyof typeof replays) {
    if (pending()) return;
    pending.set(true);
    result.set(`${id} running`);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      payload.set(JSON.stringify(await replays[id]()));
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
        <Text>{result()}</Text>
        <Text style={{ position: "absolute", bottom: 0, height: 1, color: "transparent" }}>
          {payload()}
        </Text>
      </View>
    </Window>
  );
}

mount(Probe);
