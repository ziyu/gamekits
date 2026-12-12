import { cleanup, effect, signal, Text, View, type JSX } from "nsh";
import {
  createDevToolsPanelProjection,
  createDevToolsPerformanceProjection,
  type DevToolsPanelDefinition,
  type DevToolsRuntime,
  type DevToolsSnapshot
} from "@gamekits/devtools";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  Badge,
  Button,
  DockPanel,
  Metric,
  Panel,
  ScrollList,
  Stack,
  Tabs,
  useNshTheme,
  useUiSnapshot,
  type DockPosition
} from "@gamekits/nsh-ui";
import { createDevToolsUiBridge } from "../runtime/bridge";

export type DevToolsOverlayNshProps = {
  runtime: DevToolsRuntime;
  uiRuntime: UiRuntime;
  title?: string;
  refreshIntervalMs?: number;
  defaultDockPosition?: DockPosition;
};

/**
 * Same-source NSH DevTools skeleton (Web + Native).
 * Uses only `@gamekits/devtools`, `@gamekits/ui-core`, and `@gamekits/nsh-ui` — zero React/DOM/CSS.
 */
export function DevToolsOverlayNsh(props: DevToolsOverlayNshProps): JSX.Element {
  const theme = useNshTheme();
  const bridge = createDevToolsUiBridge({
    devtools: props.runtime,
    ui: props.uiRuntime,
    shell: { title: props.title ?? "GameKits DevTools" }
  });
  const uiSnap = useUiSnapshot(props.uiRuntime);
  const snapshot = signal<DevToolsSnapshot>(props.runtime.snapshot());
  const activePanelId = signal<string | undefined>(snapshot().panels[0]?.id);
  const dockPosition = signal<DockPosition>(props.defaultDockPosition ?? "right");
  const pinCollapsed = signal(false);

  const isShellOpen = () => uiSnap().openPanels.some((panel) => panel.id === bridge.shellPanelId);

  const refresh = () => {
    const next = props.runtime.snapshot();
    snapshot.set(next);
    if (!activePanelId() && next.panels[0]) {
      activePanelId.set(next.panels[0].id);
    }
  };

  effect(() => {
    if (!isShellOpen() && pinCollapsed()) return;
    const intervalMs = props.refreshIntervalMs ?? (isShellOpen() ? 500 : 1200);
    const timer = setInterval(refresh, intervalMs);
    cleanup(() => clearInterval(timer));
  });
  const activePanel = (): DevToolsPanelDefinition | undefined => {
    const panels = snapshot().panels;
    return panels.find((panel) => panel.id === activePanelId()) ?? panels[0];
  };

  const openPanel = (panelId?: string) => {
    if (panelId) activePanelId.set(panelId);
    bridge.openShell(panelId);
    bridge.focusShell();
    refresh();
  };

  const closeShell = () => {
    bridge.closeShell();
    if (props.uiRuntime.snapshot().focus.scope === "devtools") {
      props.uiRuntime.setFocus({ scope: "none", reason: "devtools.close" });
    }
  };

  const perfSummary = () => {
    const model = createDevToolsPerformanceProjection(snapshot());
    const delta = model.latestFrame?.deltaMs;
    const fps = delta && delta > 0 ? Math.round(1000 / delta) : 0;
    return {
      fpsLabel: delta ? `${fps} fps` : "idle",
      deltaLabel: delta ? `${delta.toFixed(1)} ms` : "--",
      warnings: model.overBudgetSpans.length
    };
  };

  return (
    <View
      testID="devtools-nsh-overlay"
      style={{
        position: "absolute",
        right: 0,
        bottom: 0,
        ...(isShellOpen() && dockPosition() === "right" ? { top: 0 } : {}),
        ...(isShellOpen() && dockPosition() === "bottom" ? { left: 0 } : {}),
        display: "flex",
        flexDirection: "column",
        alignItems: isShellOpen() && dockPosition() === "bottom" ? "stretch" : "flex-end",
        justifyContent: "flex-end",
        pointerEvents: "box-none"
      }}
    >
      <If when={!isShellOpen()}>
        <View
          testID="devtools-nsh-dock-tray"
          style={{
            padding: 10,
            display: "flex",
            flexDirection: "row",
            alignItems: "center",
            gap: 8
          }}
        >
          <View
            testID="devtools-nsh-pin-perf"
            role="button"
            focusable
            accessibilityLabel="Pinned Performance Summary"
            onPress={() => openPanel("devtools.performance")}
            style={{
              display: "flex",
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: theme.radius.md,
              backgroundColor: theme.colors.bgOverlay,
              borderWidth: 1,
              borderColor: theme.colors.borderStrong
            }}
          >
            <Text
              style={{
                color: theme.colors.textSecondary,
                fontSize: theme.fontSize.xs,
                fontWeight: "700"
              }}
            >
              PERF
            </Text>
            <If when={!pinCollapsed()}>
              <Text
                style={{
                  color: theme.colors.textPrimary,
                  fontSize: theme.fontSize.xs,
                  fontVariant: ["tabular-nums"]
                }}
              >
                {`${perfSummary().fpsLabel} · ${perfSummary().deltaLabel}`}
              </Text>
            </If>
            <If when={perfSummary().warnings > 0}>
              <Badge label={() => `${perfSummary().warnings} warn`} tone="warning" />
            </If>
          </View>
          <Button
            size="sm"
            variant="ghost"
            testID="devtools-nsh-pin-toggle"
            label={pinCollapsed() ? "Expand Pin" : "Collapse Pin"}
            onPress={() => pinCollapsed.update((v) => !v)}
          />
          <Button
            size="sm"
            variant="primary"
            testID="devtools-nsh-launcher"
            label={`DevTools (${snapshot().panels.length})`}
            onPress={() => openPanel(activePanelId())}
          />
        </View>
      </If>

      <If when={isShellOpen()}>
        <DockPanel
          testID="devtools-nsh-shell"
          title={props.title ?? "GameKits DevTools"}
          subtitle={`${snapshot().panels.length} panels · ${snapshot().traces.length} traces`}
          position={dockPosition}
          style={{
            width: dockPosition() === "right" ? 360 : "100%",
            height: dockPosition() === "bottom" ? 260 : "100%"
          }}
          onTogglePosition={() => dockPosition.set(dockPosition() === "right" ? "bottom" : "right")}
          onClose={closeShell}
          headerExtra={
            <Button
              size="sm"
              variant="ghost"
              label="Refresh"
              testID="devtools-nsh-refresh"
              onPress={refresh}
            />
          }
        >
          <Tabs
            testID="devtools-nsh-tabs"
            items={snapshot().panels.map((panel) => ({
              id: panel.id,
              label: panel.label
            }))}
            activeId={() => activePanel()?.id ?? ""}
            onSelect={(id) => activePanelId.set(id)}
          />
          <ScrollList
            testID="devtools-nsh-panel-body"
            isEmpty={() => !activePanel()}
            emptyText="No DevTools panels registered."
          >
            <Each of={activePanel() ? [activePanel()!] : []} key={(panel) => panel.id}>
              {(panelAccessor) => {
                const projection = () => createDevToolsPanelProjection(snapshot(), panelAccessor());
                const perf = () => createDevToolsPerformanceProjection(snapshot());
                return (
                  <Stack gap={8}>
                    <Stack direction="row" wrap gap={6}>
                      <Metric label="Sources" value={() => String(projection().sources.length)} />
                      <Metric label="Traces" value={() => String(projection().traces.length)} />
                      <Metric
                        label="Diagnostics"
                        value={() => String(projection().diagnostics.length)}
                      />
                      <Metric label="Commands" value={() => String(snapshot().commands.length)} />
                    </Stack>

                    <If when={panelAccessor().id === "devtools.performance"}>
                      <Panel title="Performance Snapshot">
                        <Stack direction="row" wrap gap={6}>
                          <Metric label="Latest Delta" value={() => perfSummary().deltaLabel} />
                          <Metric
                            label="Live Spans"
                            value={() => String(perf().liveSpans.length)}
                          />
                          <Metric
                            label="Lifecycle Spans"
                            value={() => String(perf().lifecycleSpans.length)}
                          />
                          <Metric
                            label="Over Budget"
                            value={() => String(perf().overBudgetSpans.length)}
                          />
                        </Stack>
                      </Panel>
                    </If>

                    <If when={panelAccessor().id === "gamekits.devtools.commands"}>
                      <Panel title="Registered Commands">
                        <Stack gap={6}>
                          <Each of={snapshot().commands} key={(cmd) => cmd.id}>
                            {(cmd) => (
                              <Button
                                size="sm"
                                label={cmd().label}
                                testID={`devtools-cmd-${cmd().id}`}
                                onPress={() => {
                                  void props.runtime.executeCommand(cmd().id).then(refresh);
                                }}
                              />
                            )}
                          </Each>
                        </Stack>
                      </Panel>
                    </If>

                    <Panel
                      title={panelAccessor().label}
                      subtitle={panelAccessor().sourceKinds?.join(", ") || "custom"}
                    >
                      <Stack gap={4}>
                        <Each of={projection().sources.slice(0, 6)} key={(s) => s.id}>
                          {(source) => (
                            <View
                              style={{
                                padding: 6,
                                borderRadius: theme.radius.sm,
                                backgroundColor: theme.colors.bgCanvas,
                                borderWidth: 1,
                                borderColor: theme.colors.borderSubtle
                              }}
                            >
                              <Text
                                style={{
                                  color: theme.colors.textPrimary,
                                  fontSize: theme.fontSize.xs,
                                  fontWeight: "600"
                                }}
                              >
                                {`${source().label} (${source().kind})`}
                              </Text>
                              <Text style={{ color: theme.colors.textMuted, fontSize: 11 }}>
                                {source().id}
                              </Text>
                            </View>
                          )}
                        </Each>
                        <Each of={projection().traces.slice(-5)} key={(t) => t.id}>
                          {(trace) => (
                            <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                              {`[${trace().severity}] ${trace().source}: ${trace().label}`}
                            </Text>
                          )}
                        </Each>
                      </Stack>
                    </Panel>
                  </Stack>
                );
              }}
            </Each>
          </ScrollList>
        </DockPanel>
      </If>
    </View>
  );
}
