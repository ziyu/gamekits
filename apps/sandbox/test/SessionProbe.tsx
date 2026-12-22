import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { SessionObserverContext, type SessionObserver } from "@gamekits/nsh-ui";
import { ViewportApi, liveWorlds } from "@app/domain";
import { WindowRoot } from "@gamekits/nsh-profile/window";
import App from "../src/app/AppShell";

function SessionProbe() {
  const mounted = signal(true);
  const hosts = new Set<object>();
  let opened = 0;
  let disposed = 0;
  const summary = signal("");
  const resources = signal("");
  const observe: SessionObserver = (event, host) => {
    if (event === "started") {
      if (!hosts.has(host)) opened++;
      hosts.add(host);
    } else {
      disposed++;
      hosts.delete(host);
    }
    summary.set(`boot ${opened} · dispose ${disposed} · live ${hosts.size}`);
    resources.set(`worlds ${liveWorlds()} · slots ${ViewportApi.liveCount()}`);
  };
  return (
    <Window id="main" title="GameKits Sandbox" defaultSize={{ width: 1280, height: 800 }}>
      <SessionObserverContext.Provider value={observe}>
        <If when={mounted()}>
          <WindowRoot render={(props) => <App {...props} />} />
        </If>
      </SessionObserverContext.Provider>
      <View style={{ position: "absolute", bottom: 0, left: 0 }}>
        <Text>{summary()}</Text>
        <Text>{resources()}</Text>
        <View role="button" testID="unmount" onPress={() => mounted.set(false)}>
          <Text>Unmount</Text>
        </View>
      </View>
    </Window>
  );
}

mount(SessionProbe);
