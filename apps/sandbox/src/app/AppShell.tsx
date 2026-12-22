import { If, Each, signal, Text, View, type JSX } from "@gamekits/ui-kit";
import { AppSessions } from "@gamekits/ui-kit/sessions";
import { Badge, GAMEKITS_DARK_THEME, ThemeContext, ScrollList } from "@gamekits/ui-kit/controls";
import { DevToolsOverlay } from "@gamekits/ui-kit/devtools";
import type { PlatformRuntime } from "@gamekits/platform-core";
import { createSandboxShellController, prepareScene } from "@app/domain";
import { resolveSandboxScene } from "../scenes/catalog";
import { scenes } from "./scene-registry";

export default function SandboxShell(props: {
  platform: PlatformRuntime;
  launchSearch: string;
  platformDiagnostics(): Record<string, unknown>;
}): JSX.Element {
  const theme = GAMEKITS_DARK_THEME;
  const revision = signal(0);
  const bump = () => revision.update((n) => n + 1);

  const controller = createSandboxShellController({
    platform: props.platform,
    platformDiagnostics: props.platformDiagnostics,
    onChange: bump
  });

  const initial = resolveSandboxScene(props.launchSearch);
  const activeScene = signal(scenes.find((scene) => scene.id === initial.id)!);

  controller.selectScene(initial.id);
  return (
    <ThemeContext.Provider value={theme}>
      <AppSessions uiRuntime={controller.uiRuntime}>
        <View
          testID="sandbox-shell-root"
          style={{
            flex: 1,
            position: "relative",
            display: "flex",
            flexDirection: "row",
            backgroundColor: theme.colors.bgCanvas
          }}
        >
          {/* Left Scene Rail */}
          <View
            testID="scene-rail"
            role="navigation"
            accessibilityLabel="Sandbox scenes"
            style={{
              width: 172,
              flexShrink: 0,
              backgroundColor: theme.colors.bgRail,
              borderRightWidth: 1,
              borderColor: theme.colors.borderSubtle,
              padding: 8,
              gap: 8,
              display: "flex",
              flexDirection: "column"
            }}
          >
            <View
              style={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingBottom: 8,
                borderBottomWidth: 1,
                borderColor: theme.colors.borderSubtle
              }}
            >
              <View style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Badge label="GK" tone="accent" />
                <Text style={{ color: theme.colors.textPrimary, fontSize: 14, fontWeight: "700" }}>
                  SANDBOX
                </Text>
              </View>
            </View>

            <ScrollList testID="scene-rail-list">
              {scenes.map((scene, index) => {
                const selected = () => activeScene() === scene;
                return (
                  <View
                    testID={`scene-btn-${scene.id}`}
                    role="button"
                    focusable
                    accessibilityLabel={`${scene.title} — ${scene.description}`}
                    accessibilityState={{
                      selected: selected(),
                      current: selected() ? "page" : false
                    }}
                    onMouseEnter={() => prepareScene(scene.id)}
                    onFocus={() => prepareScene(scene.id)}
                    onPress={() => {
                      if (selected()) return;
                      controller.selectScene(scene.id);
                      activeScene.set(scene);
                    }}
                    style={{
                      paddingVertical: 7,
                      paddingHorizontal: 9,
                      borderRadius: theme.radius.sm,
                      borderWidth: 1,
                      borderColor: selected()
                        ? theme.colors.borderFocus
                        : theme.colors.borderSubtle,
                      backgroundColor: selected()
                        ? theme.colors.accentMuted
                        : theme.colors.bgSurface,
                      gap: 2
                    }}
                    hoverStyle={{ backgroundColor: theme.colors.bgSurfaceActive }}
                  >
                    <View
                      style={{
                        display: "flex",
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center"
                      }}
                    >
                      <Text
                        style={{ color: theme.colors.textMuted, fontSize: 10, fontWeight: "700" }}
                      >
                        {`${String(index + 1).padStart(2, "0")} · ${scene.shortLabel}`}
                      </Text>
                      <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>
                        {scene.defaultRenderMode.toUpperCase()}
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: theme.colors.textPrimary,
                        fontSize: 12,
                        fontWeight: selected() ? "700" : "500"
                      }}
                    >
                      {scene.title}
                    </Text>
                  </View>
                );
              })}
            </ScrollList>
          </View>

          <View
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: 0,
              display: "flex",
              flexDirection: "row",
              position: "relative",
              overflow: "hidden"
            }}
          >
            <Each of={[activeScene()]} key={(scene) => scene.id}>
              {(current) => current().mount(controller, revision)}
            </Each>
          </View>
          <If when={activeScene().shellTools}>
            <DevToolsOverlay runtime={controller.devtools} uiRuntime={controller.uiRuntime} />
          </If>
        </View>
      </AppSessions>
    </ThemeContext.Provider>
  );
}
