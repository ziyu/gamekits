import type { JSX } from "nsh";
import type { PlatformRuntime } from "@gamekits/platform-core";
import { WindowContext } from "@gamekits/nsh-ui";
import { createTargetPlatform } from "./platform";
import { readLaunchSearch } from "./launch";
import { surfaceBinding } from "@gamekits/nsh-profile/surface";

export function createWindowContext() {
  const platform = createTargetPlatform();
  const context = {
    platform,
    launchSearch: readLaunchSearch(),
    platformDiagnostics: () => ({
      id: platform.id,
      os: platform.os,
      lifecycle: platform.lifecycleState(),
      window: platform.windowSnapshot()
    })
  };
  return context;
}
export function WindowRoot(props: {
  render: (context: {
    platform: PlatformRuntime;
    launchSearch: string;
    platformDiagnostics(): Record<string, unknown>;
  }) => JSX.Element;
}) {
  const context = createWindowContext();
  return (
    <WindowContext.Provider value={{ platform: context.platform, ...surfaceBinding }}>
      {props.render(context)}
    </WindowContext.Provider>
  );
}
