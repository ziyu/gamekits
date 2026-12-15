import { Canvas, cleanup, effect, signal, Text, View } from "nsh";
import { Badge, Button, Metric, Panel, ScrollList, Slider, Stack } from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import { ViewportApi, WgpuSurface, subscribeViewportStatus } from "@gamekits/nsh-profile/wgpu";
import type { UiRuntime } from "@gamekits/ui-core";
import { openAnimatorLab } from "sandbox-domain";
import type { AnimatorLabController, AnimatorLabSnapshot } from "./runtime";
import { useAppSession } from "@gamekits/nsh-ui";

export function AnimatorLabView(props: { uiRuntime: UiRuntime }) {
  const snapshot = signal<AnimatorLabSnapshot | undefined>(undefined);
  const rendererStatus = signal("");
  const session = useAppSession(
    () => openAnimatorLab(ViewportApi, props.uiRuntime),
    ({ scene }) => snapshot.set(scene.snapshot())
  );
  effect(() => {
    const current = session.current();
    if (!current) return;
    cleanup(
      subscribeViewportStatus(current.slot, (status) =>
        rendererStatus.set(status.state === "ready" ? status.backend : status.reason)
      )
    );
  });
  const invoke = (operation: (scene: AnimatorLabController) => void) => {
    const scene = session.current()?.scene;
    if (!scene) return;
    props.uiRuntime.setFocus({
      scope: "ui",
      target: "animator-lab-controls",
      reason: "sandbox.animator_control"
    });
    operation(scene);
    snapshot.set(scene.snapshot());
  };
  const disabled = () => !snapshot()?.running;
  const labelStyle = { color: "#b1ede5", fontSize: 12 };

  return (
    <View testID="animator-lab" style={{ flex: 1, minWidth: 0, padding: 12, gap: 10 }}>
      <Stack direction="row" justify="space-between" align="center">
        <Text style={{ color: "#e4fff8", fontSize: 24, fontWeight: "700" }}>MOTION BAY</Text>
        <Badge
          label={() =>
            session.error() ||
            (snapshot()?.running
              ? `Channel live · GEN ${snapshot()?.generation}`
              : "Booting motion channel")
          }
        />
        <Metric
          label="Adapter frames"
          value={() => String(snapshot()?.runtime.adapter.appliedFrames ?? 0)}
        />
      </Stack>
      <Stack direction="row" style={{ flex: 1, minHeight: 0 }}>
        <Panel
          title="Playback window"
          subtitle="Signal Runner / R-01"
          style={{ flex: 1, minWidth: 0 }}
        >
          <View
            testID="animator-stage"
            focusable
            accessibilityLabel="Animator Lab playback viewport"
            onFocus={() =>
              props.uiRuntime.setFocus({ scope: "game", target: "animator-stage", reason: "focus" })
            }
            onBlur={() => props.uiRuntime.setFocus({ scope: "none", reason: "blur" })}
            style={{ flex: 1, minHeight: 240, position: "relative", backgroundColor: "#071115" }}
          >
            <If when={session.current()}>
              {(current) => <WgpuSurface slot={current().slot} style={{ flex: 1 }} />}
            </If>
            <Canvas
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: 0,
                bottom: 0,
                pointerEvents: "none"
              }}
              draw={(context, { width, height }) => {
                const x = width / 2;
                const y = height / 2;
                const radius = Math.min(125, x * 0.8, y * 0.8);
                context.strokeStyle = "rgba(183, 255, 60, 0.24)";
                context.beginPath();
                context.arc(x, y, radius, 0, 2 * Math.PI);
                context.moveTo(x - radius - 18, y);
                context.lineTo(x + radius + 18, y);
                context.moveTo(x, y - radius - 18);
                context.lineTo(x, y + radius + 18);
                context.stroke();
                context.strokeStyle = "rgba(101, 241, 209, 0.18)";
                context.setLineDash([2, 3]);
                for (const inset of [20, 50]) {
                  context.beginPath();
                  context.arc(x, y, Math.max(1, radius - inset), 0, 2 * Math.PI);
                  context.stroke();
                }
              }}
            />
          </View>
          <Text style={labelStyle} testID="animator-renderer">
            {rendererStatus()}
          </Text>
          <Text style={labelStyle} testID="animator-notice">
            {snapshot()?.notice ?? "Booting motion channel…"}
          </Text>
          <Stack direction="row" wrap>
            {(["locomotion", "action"] as const).map((id) => (
              <Metric
                label={id.toUpperCase()}
                testID={`animator-layer-${id}`}
                value={() => {
                  const frame = snapshot()?.frame?.layers.find((layer) => layer.layerId === id);
                  return frame
                    ? `${frame.clipId.split(".").at(-1)?.toUpperCase()} · ${frame.kind} · ${Math.round(frame.normalizedTime * 100)}%${frame.seek ? " · seek" : ""}`
                    : "Awaiting frame";
                }}
              />
            ))}
          </Stack>
        </Panel>
        <ScrollList style={{ width: 300, flexShrink: 0 }}>
          <Stack gap={10}>
            <Panel title="Test controls">
              <Slider
                label="Speed"
                min={0}
                max={1}
                step={0.01}
                testID="animator-speed"
                value={() => snapshot()?.speed ?? 0}
                onChange={(value) => invoke((scene) => scene.setSpeed(value))}
              />
              <Stack direction="row" wrap>
                {(
                  [
                    ["Idle", 0],
                    ["Run", 0.42],
                    ["Sprint", 0.92]
                  ] as const
                ).map(([label, speed]) => (
                  <Button
                    size="sm"
                    label={label}
                    testID={`animator-${label.toLowerCase()}`}
                    disabled={disabled}
                    onPress={() => invoke((scene) => scene.setSpeed(speed))}
                  />
                ))}
              </Stack>
              <Stack direction="row" wrap>
                <Button
                  size="sm"
                  label="Fire"
                  testID="animator-fire"
                  disabled={disabled}
                  onPress={() => invoke((scene) => scene.triggerFire())}
                />
                <Button
                  size="sm"
                  label="Burst ×3"
                  testID="animator-burst"
                  disabled={disabled}
                  onPress={() => invoke((scene) => scene.triggerBurst())}
                />
                <Button
                  size="sm"
                  label="Hit reaction"
                  testID="animator-hit"
                  disabled={disabled}
                  onPress={() => invoke((scene) => scene.triggerHit())}
                />
              </Stack>
              <Slider
                label="Restore point"
                min={0}
                max={1}
                step={0.01}
                testID="animator-phase"
                value={() => snapshot()?.phaseProgress ?? 0.64}
                formatValue={(value) => `${Math.round(value * 100)}%`}
                onChange={(value) => invoke((scene) => scene.seekGameplayPhase(value))}
              />
              <Button
                size="sm"
                label="Release phase authority"
                testID="animator-cancel"
                disabled={disabled}
                onPress={() => invoke((scene) => scene.cancelGameplayPhase())}
              />
              <If
                when={snapshot()?.auto}
                else={
                  <Button
                    size="sm"
                    label="Run auto check"
                    testID="animator-auto"
                    disabled={disabled}
                    onPress={() => invoke((scene) => scene.toggleAuto())}
                  />
                }
              >
                <Button
                  size="sm"
                  label="Pause auto run"
                  testID="animator-auto-pause"
                  onPress={() => invoke((scene) => scene.toggleAuto())}
                />
              </If>
              <Button
                size="sm"
                label="Reset gen"
                testID="animator-reset"
                disabled={disabled}
                onPress={() => invoke((scene) => scene.resetGeneration())}
              />
            </Panel>
            <Panel title="Signal Ledger">
              <Text
                style={labelStyle}
              >{`${snapshot()?.runtime.activeOneShots ?? 0} one-shots · ${snapshot()?.runtime.queuedOneShots ?? 0} queued · ${snapshot()?.runtime.activeGameplayPhases ?? 0} phases · ${snapshot()?.runtime.emittedMarkers ?? 0} markers`}</Text>
              <Text style={labelStyle}>Marker receiver</Text>
              <Each of={snapshot()?.markers.slice(-5).reverse() ?? []} key={(entry) => entry.id}>
                {(entry) => (
                  <Text
                    style={labelStyle}
                  >{`${(entry().timestamp / 1000).toFixed(2)}s · ${entry().markerId} · ${entry().clipId.split(".").at(-1)}`}</Text>
                )}
              </Each>
              <Text style={labelStyle}>Animator trace</Text>
              <Each
                of={snapshot()?.traces.slice(-6).reverse() ?? []}
                key={(entry) => entry.sequence}
              >
                {(entry) => (
                  <Text
                    style={labelStyle}
                  >{`${entry().sequence} · ${entry().label.replace("animator.", "")} · ${entry().kind}`}</Text>
                )}
              </Each>
            </Panel>
          </Stack>
        </ScrollList>
      </Stack>
      <If when={session.ready()}>
        <DevToolsOverlayNsh runtime={session.current()!.devtools!} uiRuntime={props.uiRuntime} />
      </If>
    </View>
  );
}
