import { cleanup, effect, keymap, signal, Text, View, type JSX } from "nsh";
import {
  type DevToolsPanelDefinition,
  createDevToolsPerformanceProjection,
  type DevToolsRuntime,
  type DevToolsSnapshot
} from "@gamekits/devtools";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  Badge,
  Button,
  DockPanel,
  ScrollList,
  Tabs,
  useNshTheme,
  useUiSnapshot,
  type DockPosition
} from "@gamekits/nsh-ui";
import { createDevToolsUiBridge } from "../../../../packages/devtools-ui/src/runtime/bridge";
import { DevToolsPanel } from "./DevToolsPanel";

export type DevToolsOverlayNshProps = {
  runtime: DevToolsRuntime;
  uiRuntime: UiRuntime;
  title?: string;
  refreshIntervalMs?: number;
  defaultDockPosition?: DockPosition;
};

const commandsPanel = { id: "gamekits.devtools.commands", label: "Commands" };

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
  const dockWidth = signal(360);
  const dockHeight = signal(260);
  let dockDrag:
    | { pointer: number; start: number; size: number; position: DockPosition }
    | undefined;
  const pinCollapsed = signal(false);

  const isShellOpen = () => uiSnap().openPanels.some((panel) => panel.id === bridge.shellPanelId);

  const refresh = () => {
    const next = props.runtime.snapshot({ includeSourceSnapshots: isShellOpen() });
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
    if (activePanelId() === commandsPanel.id && snapshot().commands.length > 0)
      return commandsPanel;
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
    dockDrag = undefined;
    if (props.uiRuntime.snapshot().focus.scope === "devtools") {
      props.uiRuntime.setFocus({ scope: "none", reason: "devtools.close" });
    }
  };

  cleanup(() => {
    if (isShellOpen()) closeShell();
  });

  keymap.bind(
    "f12",
    () => {
      if (isShellOpen()) closeShell();
      else openPanel(activePanelId());
    },
    { when: "notEditing" }
  );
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
        maxWidth: "100%",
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
            width: dockPosition() === "right" ? dockWidth() : "100%",
            height: dockPosition() === "bottom" ? dockHeight() : "100%",
            maxWidth: "100%"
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
            items={[
              ...snapshot().panels,
              ...(snapshot().commands.length &&
              !snapshot().panels.some(({ id }) => id === commandsPanel.id)
                ? [commandsPanel]
                : [])
            ]}
            activeId={() => activePanel()?.id ?? ""}
            onSelect={(id) => {
              activePanelId.set(id);
              bridge.focusShell();
            }}
          />
          <ScrollList
            testID="devtools-nsh-panel-body"
            isEmpty={() => !activePanel()}
            emptyText="No DevTools panels registered."
          >
            <Each of={activePanel() ? [activePanel()!] : []} key={(panel) => panel.id}>
              {(panel) => (
                <DevToolsPanel
                  panel={panel}
                  snapshot={snapshot}
                  runtime={props.runtime}
                  refresh={refresh}
                />
              )}
            </Each>
          </ScrollList>
        </DockPanel>
        <View
          testID="devtools-nsh-resize"
          accessibilityLabel="Resize GameKits DevTools"
          style={{
            position: "absolute",
            backgroundColor: theme.colors.borderStrong,
            ...(dockPosition() === "right"
              ? { left: 0, top: 0, bottom: 0, width: 6 }
              : { left: 0, right: 0, top: 0, height: 6 })
          }}
          onTouchStart={({ identifier, pageX, pageY }) => {
            if (dockDrag) return;
            const position = dockPosition();
            dockDrag = {
              pointer: identifier,
              start: position === "right" ? pageX : pageY,
              size: position === "right" ? dockWidth() : dockHeight(),
              position
            };
            bridge.focusShell();
          }}
          onTouchMove={({ identifier, pageX, pageY }) => {
            if (dockDrag?.pointer !== identifier) return;
            const { position, start, size } = dockDrag;
            if (position === "right") {
              dockWidth.set(Math.max(280, Math.min(980, size + start - pageX)));
            } else {
              dockHeight.set(Math.max(200, Math.min(640, size + start - pageY)));
            }
          }}
          onTouchEnd={({ identifier }) => {
            if (dockDrag?.pointer === identifier) dockDrag = undefined;
          }}
          onTouchCancel={() => {
            dockDrag = undefined;
          }}
        />
      </If>
    </View>
  );
}
