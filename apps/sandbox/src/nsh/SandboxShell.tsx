import { computed, signal, Text, View, type JSX } from "nsh";
import { Badge, GAMEKITS_DARK_THEME, NshThemeContext, ScrollList } from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import { subscribeViewportStatus, ViewportApi } from "@gamekits/nsh-profile/wgpu";
import {
  createSandboxShellController,
  prepareScene,
  readLaunchSearch,
  resolveSandboxScene
} from "sandbox-domain";
import { scenes } from "./scene-registry";

export function SandboxShell(): JSX.Element {
  const theme = GAMEKITS_DARK_THEME;
  const revision = signal(0);
  const bump = () => revision.update((n) => n + 1);

  const controller = createSandboxShellController({
    viewportApi: ViewportApi,
    subscribeStatus: subscribeViewportStatus,
    onChange: bump
  });

  const initial = resolveSandboxScene(readLaunchSearch());
  const activeScene = signal(scenes.find((scene) => scene.id === initial.id)!);

  const counters = computed(() => {
    revision();
    return controller.counters();
  });
  return (
    <NshThemeContext.Provider value={theme}>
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
            <Badge
              testID="rail-status-badge"
              label={() => (counters().activeSessions === 1 ? "ready" : "boot")}
              tone="success"
            />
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
                    if (!selected()) activeScene.set(scene);
                  }}
                  style={{
                    paddingVertical: 7,
                    paddingHorizontal: 9,
                    borderRadius: theme.radius.sm,
                    borderWidth: 1,
                    borderColor: selected() ? theme.colors.borderFocus : theme.colors.borderSubtle,
                    backgroundColor: selected() ? theme.colors.accentMuted : theme.colors.bgSurface,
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

          <View
            style={{
              paddingTop: 8,
              borderTopWidth: 1,
              borderColor: theme.colors.borderSubtle,
              gap: 4
            }}
          >
            <Text
              testID="rail-lifecycle-summary"
              style={{ color: theme.colors.textSecondary, fontSize: 11 }}
            >
              {`boot ${counters().bootCount} · dispose ${counters().disposeCount} · live ${counters().activeSessions}`}
            </Text>
            <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>
              {`slots ${counters().liveViewportSlots} · ${counters().gpuFormat}`}
            </Text>
            <Text
              testID="rail-frame-stats"
              style={{ color: theme.colors.textMuted, fontSize: 10, fontVariant: ["tabular-nums"] }}
            >
              {`p50 ${counters().p50FrameMs}ms · p95 ${counters().p95FrameMs}ms`}
            </Text>
          </View>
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
            {(current) => {
              const scene = current();
              return scene.mount(controller, revision, (event) =>
                controller.labLifecycle(scene.id, event)
              );
            }}
          </Each>
        </View>
        <If when={activeScene().shellTools}>
          <DevToolsOverlayNsh runtime={controller.devtools} uiRuntime={controller.uiRuntime} />
        </If>
      </View>
    </NshThemeContext.Provider>
  );
}
