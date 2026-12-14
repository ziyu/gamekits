import { computed, signal, Text, View, type JSX } from "nsh";
import {
  Badge,
  Button,
  Checkbox,
  Collapsible,
  DockPanel,
  GameViewport,
  GAMEKITS_DARK_THEME,
  Metric,
  Modal,
  NshThemeContext,
  Panel,
  ScrollList,
  Slider,
  Stack,
  Tabs,
  TextField,
  type DockPosition
} from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import { subscribeViewportStatus, ViewportApi, WgpuSurface } from "@gamekits/nsh-profile/wgpu";
import {
  createSandboxShellController,
  prepareScene,
  readLaunchSearch,
  openCombatLab,
  requireSandboxNshScene,
  resolveSandboxScene,
  SANDBOX_NSH_SCENES,
  type SandboxNshSceneId
} from "sandbox-domain";
import { TinyCampView } from "./TinyCampView";
import { CharacterControllerLabView } from "./CharacterControllerLabView";
import { AnimatorLabView } from "./AnimatorLabView";
import { AudioLabView } from "./AudioLabView";
import { CombatRangeView } from "./CombatRangeView";
import { AiLabView } from "./AiLabView";
import { NavigationLabView } from "./NavigationLabView";
import { ProjectileLabView } from "./ProjectileLabView";
type InspectorTab = "lifecycle" | "controls" | "events";

export function SandboxShell(): JSX.Element {
  const theme = GAMEKITS_DARK_THEME;
  const revision = signal(0);
  const bump = () => revision.update((n) => n + 1);

  const controller = createSandboxShellController({
    viewportApi: ViewportApi,
    subscribeStatus: subscribeViewportStatus,
    onChange: bump
  });

  const activeSceneId = signal<SandboxNshSceneId>(resolveSandboxScene(readLaunchSearch()).id);
  const inspectorOpen = signal(true);
  const inspectorDock = signal<DockPosition>("right");
  const inspectorTab = signal<InspectorTab>("lifecycle");
  const briefingOpen = signal(false);
  const chineseNote = signal("");
  const savedNote = signal("");

  const activeScene = computed(() => requireSandboxNshScene(activeSceneId()));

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
            {SANDBOX_NSH_SCENES.map((scene, index) => {
              const selected = () => activeSceneId() === scene.id;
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
                    if (activeSceneId() !== scene.id) {
                      activeSceneId.set(scene.id);
                    }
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
          <Each of={[activeSceneId()]} key={(id) => id}>
            {(sceneAccessor) => {
              const id = sceneAccessor();
              if (id === "combat") {
                return (
                  <CombatRangeView
                    open={() =>
                      openCombatLab({
                        platform: controller.platform,
                        uiRuntime: controller.uiRuntime
                      })
                    }
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              if (id === "animator-lab") {
                return (
                  <AnimatorLabView
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              if (id === "audio-lab") {
                return (
                  <AudioLabView
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              if (id === "ai-lab") {
                return (
                  <AiLabView
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              if (id === "navigation-lab") {
                return (
                  <NavigationLabView
                    platform={controller.platform}
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              if (id === "multiplayer-projectile-lab") {
                return (
                  <ProjectileLabView
                    devtools={controller.devtools}
                    uiRuntime={controller.uiRuntime}
                    onLifecycle={(event) => controller.labLifecycle(id, event)}
                  />
                );
              }
              const session = controller.createSceneSession(id);
              if (session.kind === "tiny-camp" && session.tinyCamp) {
                return (
                  <TinyCampView
                    session={session.tinyCamp}
                    surface={WgpuSurface}
                    uiRuntime={controller.uiRuntime}
                    revision={revision}
                    devtoolsSummary={() => {
                      const snap = controller.devtools.snapshot();
                      return {
                        sources: snap.dataSources.length,
                        panels: snap.panels.length,
                        traces: snap.traces.length,
                        diagnostics: snap.diagnostics.length,
                        profiler: snap.profiler.length
                      };
                    }}
                  />
                );
              }
              if (session.kind === "character-controller-lab" && session.characterLab) {
                return (
                  <CharacterControllerLabView
                    session={session.characterLab}
                    surface={WgpuSurface}
                    uiRuntime={controller.uiRuntime}
                    revision={revision}
                  />
                );
              }
              return (
                <View
                  style={{
                    flex: 1,
                    minWidth: 0,
                    minHeight: 0,
                    display: "flex",
                    flexDirection: inspectorDock() === "right" ? "row" : "column",
                    position: "relative",
                    overflow: "hidden"
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      minWidth: 160,
                      minHeight: 160,
                      display: "flex",
                      flexDirection: "column",
                      position: "relative"
                    }}
                  >
                    {/* Top HUD Header */}
                    <View
                      testID="stage-hud-bar"
                      style={{
                        display: "flex",
                        flexDirection: "row",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        paddingVertical: 8,
                        paddingHorizontal: 10,
                        backgroundColor: theme.colors.bgSurface,
                        borderBottomWidth: 1,
                        borderColor: theme.colors.borderSubtle,
                        gap: 6
                      }}
                    >
                      <View style={{ gap: 2, minWidth: 120, flexShrink: 1 }}>
                        <Text
                          testID="active-scene-title"
                          style={{
                            color: theme.colors.textPrimary,
                            fontSize: 14,
                            fontWeight: "700"
                          }}
                        >
                          {activeScene().title}
                        </Text>
                        <Text style={{ color: theme.colors.textMuted, fontSize: 11 }}>
                          {activeScene().description}
                        </Text>
                      </View>
                      <View
                        style={{
                          display: "flex",
                          flexDirection: "row",
                          gap: 6,
                          alignItems: "center"
                        }}
                      >
                        <Button
                          size="sm"
                          testID="mode-2d-btn"
                          label="2D"
                          active={() => counters().renderMode === "2d"}
                          onPress={() => controller.setRenderMode("2d")}
                        />
                        <Button
                          size="sm"
                          testID="mode-3d-btn"
                          label="3D"
                          active={() => counters().renderMode === "3d"}
                          onPress={() => controller.setRenderMode("3d")}
                        />
                        <Button
                          size="sm"
                          testID="pause-btn"
                          label={counters().paused ? "Resume" : "Pause"}
                          onPress={() => controller.setPaused(!counters().paused)}
                        />
                        <Button
                          size="sm"
                          testID="briefing-btn"
                          label="Briefing"
                          onPress={() => {
                            controller.uiRuntime.setFocus({
                              scope: "modal",
                              target: "briefing",
                              reason: "open"
                            });
                            briefingOpen.set(true);
                          }}
                        />
                        <Button
                          size="sm"
                          variant="ghost"
                          testID="inspector-toggle-btn"
                          label={inspectorOpen() ? "Hide Inspector" : "Inspector"}
                          onPress={() => inspectorOpen.update((v) => !v)}
                        />
                      </View>
                    </View>

                    {/* Mounted GameViewport — recreates cleanly on every scene switch (dispose -> boot) */}
                    <View style={{ flex: 1, minWidth: 120, minHeight: 160, position: "relative" }}>
                      <GameViewport
                        testID="sandbox-stage"
                        session={session}
                        surface={WgpuSurface}
                        uiRuntime={controller.uiRuntime}
                        label={`${session.scene.title} interactive viewport`}
                        captureKeys={["left", "right", "up", "down", "w", "a", "s", "d", "space"]}
                      />
                      <View
                        style={{
                          position: "absolute",
                          left: 10,
                          top: 10,
                          paddingVertical: 5,
                          paddingHorizontal: 10,
                          borderRadius: theme.radius.sm,
                          backgroundColor: theme.colors.bgOverlay,
                          borderWidth: 1,
                          borderColor: theme.colors.borderSubtle,
                          display: "flex",
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 10
                        }}
                      >
                        <Text
                          testID="stage-telemetry"
                          style={{
                            color: theme.colors.textPrimary,
                            fontSize: 11,
                            fontVariant: ["tabular-nums"]
                          }}
                        >
                          {`scene=${activeSceneId()} · mode=${counters().renderMode} · ticks=${counters().tickCount} · p50=${counters().p50FrameMs}ms p95=${counters().p95FrameMs}ms`}
                        </Text>
                        <Text
                          testID="stage-picks"
                          style={{
                            color: theme.colors.accent,
                            fontSize: 11,
                            fontWeight: "700",
                            fontVariant: ["tabular-nums"]
                          }}
                        >
                          {`picks=${counters().pickCount}`}
                        </Text>
                      </View>
                    </View>
                  </View>

                  {/* Dockable Inspector Panel */}
                  <If when={inspectorOpen()}>
                    <DockPanel
                      testID="sandbox-inspector"
                      title="W0 Shell Inspector"
                      subtitle={`gen #${counters().generation} · scope=${counters().focusScope}`}
                      position={inspectorDock}
                      onTogglePosition={() =>
                        inspectorDock.set(inspectorDock() === "right" ? "bottom" : "right")
                      }
                      onClose={() => inspectorOpen.set(false)}
                    >
                      <Tabs<InspectorTab>
                        testID="inspector-tabs"
                        items={[
                          { id: "lifecycle", label: "Lifecycle" },
                          { id: "controls", label: "Controls" },
                          { id: "events", label: "Events" }
                        ]}
                        activeId={inspectorTab}
                        onSelect={(tab) => inspectorTab.set(tab)}
                      />

                      <If when={inspectorTab() === "lifecycle"}>
                        <ScrollList testID="lifecycle-scroll">
                          <Stack gap={8}>
                            <Stack direction="row" wrap gap={6}>
                              <Metric
                                testID="metric-boot"
                                label="Boots"
                                value={() => String(counters().bootCount)}
                              />
                              <Metric
                                testID="metric-dispose"
                                label="Disposes"
                                value={() => String(counters().disposeCount)}
                              />
                              <Metric
                                testID="metric-active"
                                label="Active"
                                value={() => String(counters().activeSessions)}
                              />
                              <Metric
                                testID="metric-slots"
                                label="GPU Slots"
                                value={() => String(counters().liveViewportSlots)}
                              />
                            </Stack>
                            <Panel title="Lifecycle Log">
                              <Stack gap={3}>
                                <Each of={counters().lifecycleLog}>
                                  {(entry) => (
                                    <Text
                                      style={{ color: theme.colors.textSecondary, fontSize: 11 }}
                                    >
                                      {entry()}
                                    </Text>
                                  )}
                                </Each>
                              </Stack>
                            </Panel>
                          </Stack>
                        </ScrollList>
                      </If>

                      <If when={inspectorTab() === "controls"}>
                        <ScrollList testID="controls-scroll">
                          <Stack gap={10}>
                            <TextField
                              testID="chinese-note-input"
                              label="场景备注（支持中文 IME）"
                              placeholder="输入中文备注…"
                              value={chineseNote}
                              onChange={(val) => chineseNote.set(val)}
                              onSubmit={() => savedNote.set(chineseNote())}
                              uiRuntime={controller.uiRuntime}
                            />
                            <Stack direction="row" gap={6}>
                              <Button
                                size="sm"
                                variant="primary"
                                testID="save-note-btn"
                                label="记录备注"
                                onPress={() => savedNote.set(chineseNote())}
                              />
                              <Button
                                size="sm"
                                testID="reset-stage-btn"
                                label="Reset Stage"
                                onPress={() => controller.resetActiveScene()}
                              />
                            </Stack>
                            <Text
                              testID="saved-note-value"
                              style={{ color: theme.colors.textSecondary, fontSize: 12 }}
                            >
                              {`已记录: ${savedNote() || "无"}`}
                            </Text>
                            <Slider
                              testID="sim-speed-slider"
                              label="Simulation Speed"
                              min={0.25}
                              max={2}
                              step={0.25}
                              value={() => counters().simSpeed}
                              onChange={(v) => controller.setSimSpeed(v)}
                              formatValue={(v) => `${v.toFixed(2)}x`}
                            />
                            <Checkbox
                              testID="grid-checkbox"
                              label="Show Stage Grid"
                              checked={() => counters().showGrid}
                              onChange={(v) => controller.setShowGrid(v)}
                            />
                            <Collapsible
                              testID="caps-collapsible"
                              title="Scene Capabilities"
                              defaultOpen
                            >
                              <Stack direction="row" wrap gap={6}>
                                {activeScene().capabilities.map((cap) => (
                                  <Badge label={cap} tone="neutral" />
                                ))}
                              </Stack>
                            </Collapsible>
                          </Stack>
                        </ScrollList>
                      </If>

                      <If when={inspectorTab() === "events"}>
                        <ScrollList
                          testID="events-scroll"
                          isEmpty={() => counters().recentEvents.length === 0}
                          emptyText="Interact with viewport (click/key/wheel/touch)"
                        >
                          <Stack gap={4}>
                            <Each of={counters().recentEvents}>
                              {(ev) => (
                                <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                                  {ev()}
                                </Text>
                              )}
                            </Each>
                          </Stack>
                        </ScrollList>
                      </If>
                    </DockPanel>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
        <If
          when={
            activeSceneId() !== "combat" &&
            activeSceneId() !== "audio-lab" &&
            activeSceneId() !== "animator-lab" &&
            activeSceneId() !== "ai-lab" &&
            activeSceneId() !== "navigation-lab"
          }
        >
          <DevToolsOverlayNsh runtime={controller.devtools} uiRuntime={controller.uiRuntime} />
        </If>

        <Modal
          testID="briefing-modal"
          open={briefingOpen}
          title={`${activeScene().title} · Briefing`}
          uiRuntime={controller.uiRuntime}
          onClose={() => briefingOpen.set(false)}
        >
          <Stack gap={8}>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 13 }}>
              {activeScene().description}
            </Text>
            <Text
              testID="briefing-note-echo"
              style={{ color: theme.colors.textPrimary, fontSize: 13 }}
            >
              {`备注: ${savedNote() || chineseNote() || "尚无备注"}`}
            </Text>
            <Stack direction="row" wrap gap={6}>
              {activeScene().capabilities.map((cap) => (
                <Badge label={cap} tone="accent" />
              ))}
            </Stack>
          </Stack>
        </Modal>
      </View>
    </NshThemeContext.Provider>
  );
}
