import { computed, signal, Text, View, type JSX } from "nsh";
import {
  Badge,
  Button,
  Collapsible,
  DockPanel,
  GameViewport,
  Metric,
  Panel,
  ScrollList,
  Stack,
  useNshTheme,
  type DockPosition
} from "@gamekits/nsh-ui";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  CHARACTER_CONTROLLER_LAB_STATIONS,
  type CharacterControllerLabSession
} from "sandbox-domain";
function TimerRow(props: { label: string; valueMs: () => number; maxMs: number }): JSX.Element {
  const theme = useNshTheme();
  const pct = () => Math.max(0, Math.min(100, Math.round((props.valueMs() / props.maxMs) * 100)));
  return (
    <View style={{ gap: 3 }}>
      <View
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center"
        }}
      >
        <Text style={{ color: theme.colors.textMuted, fontSize: 10, fontWeight: "700" }}>
          {props.label}
        </Text>
        <Text
          style={{
            color: props.valueMs() > 0 ? theme.colors.accent : theme.colors.textSecondary,
            fontSize: 10,
            fontVariant: ["tabular-nums"]
          }}
        >
          {`${props.valueMs()}ms`}
        </Text>
      </View>
      <View
        style={{
          height: 5,
          borderRadius: 3,
          backgroundColor: theme.colors.bgSurface,
          borderWidth: 1,
          borderColor: theme.colors.borderSubtle,
          overflow: "hidden"
        }}
      >
        <View
          style={{
            height: 5,
            width: `${pct()}%`,
            backgroundColor: props.valueMs() > 0 ? theme.colors.accent : theme.colors.borderSubtle
          }}
        />
      </View>
    </View>
  );
}

export function CharacterControllerLabView(props: {
  session: CharacterControllerLabSession;
  surface: (props: { slot: number; style: { flex: number } }) => JSX.Element;
  uiRuntime: UiRuntime;
  revision: () => number;
}): JSX.Element {
  const theme = useNshTheme();
  const inspectorOpen = signal(true);
  const inspectorDock = signal<DockPosition>("right");
  const ui = computed(() => {
    props.revision();
    return props.session.state();
  });

  return (
    <View
      testID="cc-lab-root"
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
      {/* Left Workspace Column: Masthead + 3D Viewport + Stations/Trace Footer */}
      <View
        style={{
          flex: 1,
          minWidth: 180,
          minHeight: 180,
          display: "flex",
          flexDirection: "column",
          position: "relative"
        }}
      >
        {/* Masthead */}
        <View
          testID="cc-masthead"
          style={{
            display: "flex",
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            paddingVertical: 7,
            paddingHorizontal: 10,
            backgroundColor: theme.colors.bgSurface,
            borderBottomWidth: 1,
            borderColor: theme.colors.borderSubtle,
            gap: 8
          }}
        >
          <View style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Badge label="3D PARK" tone="accent" />
            <Text style={{ color: theme.colors.textPrimary, fontSize: 13, fontWeight: "700" }}>
              Character Controller Lab
            </Text>
            <Badge
              testID="cc-physics-badge"
              label={`Rapier3D · ${ui().physicsImpl}`}
              tone={ui().loading ? "warning" : "success"}
            />
          </View>
          <View style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>
              compile → observe → step → PhysicsScene
            </Text>
            <Button
              testID="cc-inspector-toggle"
              size="sm"
              variant="ghost"
              label={inspectorOpen() ? "Hide Console" : "Console"}
              onPress={() => inspectorOpen.update((v) => !v)}
            />
          </View>
        </View>

        {/* 3D Proving Park Viewport */}
        <View style={{ flex: 1, minHeight: 200, position: "relative" }}>
          <GameViewport
            testID="cc-stage"
            session={props.session.viewport}
            surface={props.surface}
            uiRuntime={props.uiRuntime}
            label="Character Controller Lab 3D game viewport"
            captureKeys={["w", "a", "s", "d", "up", "down", "left", "right", "space"]}
          />
          <Each of={ui().labels} key={(label) => label.id}>
            {(label) => (
              <View
                testID={`cc-label-${label().id}`}
                style={{
                  position: "absolute",
                  pointerEvents: "none",
                  left: label().left,
                  top: label().top,
                  width: label().width,
                  paddingVertical: 2,
                  borderWidth: 1,
                  borderColor: label().color,
                  backgroundColor: "rgba(9, 15, 12, 0.88)"
                }}
              >
                <Text
                  style={{
                    textAlign: "center",
                    color: "#f4f0e2",
                    fontSize: label().size,
                    fontWeight: "700"
                  }}
                >
                  {label().text}
                </Text>
              </View>
            )}
          </Each>

          {/* Loading banner */}
          <If when={ui().loading}>
            <View
              testID="cc-loading-overlay"
              style={{
                position: "absolute",
                left: 16,
                right: 16,
                top: 16,
                padding: 12,
                borderRadius: theme.radius.md,
                backgroundColor: theme.colors.bgOverlay,
                borderWidth: 1,
                borderColor: theme.colors.accent,
                gap: 4
              }}
            >
              <Text style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "700" }}>
                SPINNING UP RAPIER3D
              </Text>
              <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                {ui().loadingDetail}
              </Text>
            </View>
          </If>

          {/* Top-left live HUD */}
          <View
            testID="cc-viewport-hud"
            style={{
              position: "absolute",
              left: 10,
              top: 10,
              display: "flex",
              flexDirection: "row",
              gap: 12,
              paddingVertical: 6,
              paddingHorizontal: 10,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.colors.bgOverlay,
              borderWidth: 1,
              borderColor: theme.colors.borderSubtle
            }}
          >
            <View>
              <Text style={{ color: theme.colors.textMuted, fontSize: 9, fontWeight: "700" }}>
                LIVE MOTOR
              </Text>
              <Text
                testID="cc-mode-hud"
                style={{ color: theme.colors.accent, fontSize: 12, fontWeight: "700" }}
              >
                {ui().mode}
              </Text>
            </View>
            <View>
              <Text style={{ color: theme.colors.textMuted, fontSize: 9, fontWeight: "700" }}>
                SUPPORT
              </Text>
              <Text
                testID="cc-support-hud"
                style={{ color: theme.colors.textPrimary, fontSize: 12, fontWeight: "700" }}
              >
                {ui().groundLabel}
              </Text>
            </View>
            <View>
              <Text style={{ color: theme.colors.textMuted, fontSize: 9, fontWeight: "700" }}>
                SPEED
              </Text>
              <Text
                testID="cc-speed-hud"
                style={{
                  color: theme.colors.textPrimary,
                  fontSize: 12,
                  fontWeight: "700",
                  fontVariant: ["tabular-nums"]
                }}
              >
                {`${ui().speedMs.toFixed(2)} M/S`}
              </Text>
            </View>
            <View>
              <Text style={{ color: theme.colors.textMuted, fontSize: 9, fontWeight: "700" }}>
                CAMERA
              </Text>
              <Text
                testID="cc-camera-hud"
                style={{
                  color: ui().cameraPose.occluded
                    ? theme.colors.warning
                    : theme.colors.textSecondary,
                  fontSize: 11,
                  fontVariant: ["tabular-nums"]
                }}
              >
                {`d=${ui().cameraPose.renderedDistance.toFixed(1)}m${ui().cameraPose.occluded ? " OCCL" : ""}`}
              </Text>
            </View>
          </View>

          {/* Controls hint strip */}
          <View
            style={{
              position: "absolute",
              left: 10,
              bottom: 10,
              paddingVertical: 4,
              paddingHorizontal: 8,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.colors.bgOverlay,
              borderWidth: 1,
              borderColor: theme.colors.borderSubtle
            }}
          >
            <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
              WASD Move · Drag Look · Wheel Zoom · Space Jump · Shift Dive
            </Text>
          </View>
        </View>

        {/* Bottom Footer: 5 Calibration Stations + Semantic Trace */}
        <View
          testID="cc-footer"
          style={{
            backgroundColor: theme.colors.bgSurface,
            borderTopWidth: 1,
            borderColor: theme.colors.borderSubtle,
            padding: 8,
            gap: 8
          }}
        >
          <View
            testID="cc-stations"
            style={{ display: "flex", flexDirection: "row", flexWrap: "wrap", gap: 6 }}
          >
            {CHARACTER_CONTROLLER_LAB_STATIONS.map((station) => (
              <Button
                testID={`cc-station-${station.id}`}
                size="sm"
                active={() => ui().activeStation === station.id}
                label={`${station.index} ${station.title}`}
                onPress={() => props.session.moveToStation(station.id)}
              />
            ))}
          </View>
          <View style={{ gap: 2 }}>
            <Text style={{ color: theme.colors.textMuted, fontSize: 10, fontWeight: "700" }}>
              SEMANTIC TRACE
            </Text>
            <View testID="cc-trace-list" style={{ gap: 2 }}>
              <Each of={ui().traceLines.slice(0, 5)} key={(t) => `${t.tick}-${t.code}`}>
                {(entry) => (
                  <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                    {`T${entry().tick} · ${entry().label}`}
                  </Text>
                )}
              </Each>
            </View>
          </View>
        </View>
      </View>

      {/* Right Dockable Motor Console */}
      <If when={inspectorOpen()}>
        <DockPanel
          testID="cc-console"
          title="Motor Console"
          subtitle={`tick ${String(ui().tick).padStart(5, "0")} · ${ui().grounded ? "GROUNDED" : "NO SUPPORT"}`}
          position={inspectorDock}
          onTogglePosition={() =>
            inspectorDock.set(inspectorDock() === "right" ? "bottom" : "right")
          }
          onClose={() => inspectorOpen.set(false)}
        >
          <ScrollList testID="cc-console-scroll">
            <Stack gap={10}>
              <Panel title="Motor State">
                <Stack gap={6}>
                  <View
                    style={{
                      display: "flex",
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center"
                    }}
                  >
                    <Text
                      testID="cc-mode-large"
                      style={{ color: theme.colors.accent, fontSize: 16, fontWeight: "700" }}
                    >
                      {ui().mode}
                    </Text>
                    <Badge
                      testID="cc-ground-badge"
                      label={ui().grounded ? "GROUNDED" : "NO SUPPORT"}
                      tone={ui().grounded ? "success" : "warning"}
                    />
                  </View>
                  <Stack direction="row" wrap gap={6}>
                    <Metric label="Tick" value={String(ui().tick).padStart(5, "0")} />
                    <Metric label="Queries" value={String(ui().queryCount)} />
                    <Metric label="Slope" value={ui().slopeLabel} />
                    <Metric label="Facing" value={`${ui().facingDeg}°`} />
                    <Metric label="Contacts" value={String(ui().contactsCount)} />
                    <Metric label="Course" value={String(ui().courseCount)} />
                  </Stack>
                </Stack>
              </Panel>

              <Panel title="Fixed-Tick Windows">
                <Stack gap={6}>
                  <TimerRow label="COYOTE" valueMs={() => ui().timers.coyoteMs} maxMs={120} />
                  <TimerRow
                    label="JUMP BUFFER"
                    valueMs={() => ui().timers.jumpBufferMs}
                    maxMs={140}
                  />
                  <TimerRow label="DIVE" valueMs={() => ui().timers.diveMs} maxMs={300} />
                  <TimerRow label="RECOVERY" valueMs={() => ui().timers.recoveryMs} maxMs={240} />
                  <TimerRow label="STAGGER" valueMs={() => ui().timers.staggerMs} maxMs={620} />
                </Stack>
              </Panel>

              <Panel title="Fault Injection & Step">
                <Stack direction="row" wrap gap={6}>
                  <Button
                    testID="cc-stagger-btn"
                    size="sm"
                    label="STAGGER"
                    onPress={() => props.session.queueStagger()}
                  />
                  <Button
                    testID="cc-impact-btn"
                    size="sm"
                    label="IMPACT"
                    onPress={() => props.session.applyExternalImpulse()}
                  />
                  <Button
                    testID="cc-pause-btn"
                    size="sm"
                    label={ui().paused ? "RESUME" : "PAUSE"}
                    onPress={() => props.session.setPaused(!ui().paused)}
                  />
                  <Button
                    testID="cc-step-btn"
                    size="sm"
                    label="STEP"
                    onPress={() => props.session.singleStep()}
                  />
                  <Button
                    testID="cc-reset-btn"
                    size="sm"
                    variant="ghost"
                    label="RESET"
                    onPress={() => props.session.reset()}
                  />
                </Stack>
              </Panel>

              <Panel title="3D Camera & Occlusion">
                <Stack direction="row" wrap gap={6}>
                  <Metric
                    label="Yaw"
                    value={`${ui().cameraPose.state.yaw.toFixed(2)}r`}
                    testID="cc-camera-yaw"
                  />
                  <Metric label="Pitch" value={`${ui().cameraPose.state.pitch.toFixed(2)}r`} />
                  <Metric label="Dist" value={`${ui().cameraPose.renderedDistance.toFixed(2)}m`} />
                  <Metric label="Occluded" value={ui().cameraPose.occluded ? "YES" : "NO"} />
                </Stack>
              </Panel>

              <Collapsible title="State Diagnostics JSON" defaultOpen={false}>
                <Text
                  testID="cc-diagnostics-json"
                  style={{
                    color: theme.colors.textSecondary,
                    fontSize: 10,
                    fontVariant: ["tabular-nums"]
                  }}
                >
                  {ui().diagnosticsJson}
                </Text>
              </Collapsible>
            </Stack>
          </ScrollList>
        </DockPanel>
      </If>
    </View>
  );
}
