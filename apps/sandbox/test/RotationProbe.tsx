import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { AppSessions, SessionObserverContext, type SessionObserver } from "@gamekits/nsh-ui";
import { WindowRoot } from "@gamekits/nsh-profile/window";
import { ViewportApi, createSandboxShellController, liveWorlds } from "@app/domain";
import { scenes } from "../src/app/scene-registry";

const cycle = ["tiny-camp", "combat", "animator-lab"] as const;
const visits = [
  ...Array.from({ length: 20 }, () => cycle).flat(),
  "ai-lab",
  "navigation-lab"
] as const;

function RotationProbe(context: Parameters<Parameters<typeof WindowRoot>[0]["render"]>[0]) {
  const revision = signal(0);
  const controller = createSandboxShellController({
    ...context,
    onChange: () => revision.update((n) => n + 1)
  });
  const current = signal(scenes.find((scene) => scene.id === visits[0])!);
  const mounted = signal(true);
  const status = signal("");
  const hosts = new Set<object>();
  let opened = 0;
  let disposed = 0;
  let failed = false;
  function advance() {
    const next = scenes.find((scene) => scene.id === visits[opened])!;
    controller.selectScene(next.id);
    current.set(next);
  }
  const observe: SessionObserver = (event, host) => {
    if (failed) return;
    const starting = event === "started";
    const index = starting ? opened++ : disposed++;
    const id = visits[index];
    const expected = id === "combat" ? "combat-range" : id;
    const known = hosts.has(host);
    if (starting) hosts.add(host);
    else hosts.delete(host);
    const live = starting ? 1 : 0;
    const slots = starting ? (id === "tiny-camp" ? 2 : id === "animator-lab" ? 1 : 0) : 0;
    const worlds = liveWorlds();
    const actualSlots = ViewportApi.liveCount();
    const summary = `boot ${opened} · dispose ${disposed} · live ${hosts.size} · worlds ${worlds} · slots ${actualSlots}`;
    if (
      host.id.split(":")[0] !== `sandbox.${expected}` ||
      known === starting ||
      opened - disposed !== live ||
      hosts.size !== live ||
      worlds !== live ||
      actualSlots !== slots
    ) {
      failed = true;
      status.set(`Failed ${event} ${id} ${host.id} ${summary}`);
      return;
    }
    status.set(summary);
    // Let the keyed production view bind its surface and draw before switching.
    // An external press waits for animation quiescence on every action.
    if (starting && opened <= 60) requestAnimationFrame(() => requestAnimationFrame(advance));
  };
  return (
    <SessionObserverContext.Provider value={observe}>
      <If when={mounted()}>
        <AppSessions uiRuntime={controller.uiRuntime}>
          <Each of={[current()]} key={(scene) => scene.id}>
            {(scene) => scene().mount(controller, revision)}
          </Each>
        </AppSessions>
      </If>
      <View style={{ position: "absolute", left: 0, bottom: 0, backgroundColor: "#ffffff" }}>
        <Text>{status()}</Text>
        <View role="button" testID="navigation" onPress={advance}>
          <Text>Navigation</Text>
        </View>
        <View role="button" testID="unmount" onPress={() => mounted.set(false)}>
          <Text>Unmount</Text>
        </View>
      </View>
    </SessionObserverContext.Provider>
  );
}

mount(() => (
  <Window id="main" title="Rotations" defaultSize={{ width: 1280, height: 800 }}>
    <WindowRoot render={(context) => <RotationProbe {...context} />} />
  </Window>
));
