import { Canvas, computed, signal, Text, View } from "nsh";
import { Badge, Button, Metric, Panel, Stack } from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import type { UiRuntime } from "@gamekits/ui-core";
import { ACTIONS, ACTOR_ROWS, describeCombatRangeResult, drawCombatRange } from "sandbox-domain";
import type { CombatLabSession } from "./lab-session";
import type { CombatRangeSnapshot } from "../scenes/combat/runtime";
import { useLabSession, type LabLifecycle } from "./use-lab-session";

export function CombatRangeView(props: {
  open: () => Promise<CombatLabSession>;
  uiRuntime: UiRuntime;
  onLifecycle: LabLifecycle;
}) {
  const snapshot = signal<CombatRangeSnapshot | undefined>(undefined);
  const session = useLabSession(
    props.open,
    ({ scene }) => snapshot.set(scene.snapshot()),
    props.onLifecycle
  );
  const controls = computed(() => snapshot()?.running ?? false);
  const title = () => session.error() || (controls() ? "Range live" : "Booting");

  return (
    <View testID="combat-range" style={{ flex: 1, minWidth: 0, gap: 10, padding: 12 }}>
      <Stack direction="row" justify="space-between" align="center">
        <Text style={{ color: "#e9eee9", fontSize: 24, fontWeight: "700" }}>
          Combat Proving Ground
        </Text>
        <Badge label={title} />
      </Stack>
      <Text style={{ color: "#a4b9b1" }}>
        Break the amber drones. Try each delivery pattern, then reset the range.
      </Text>
      <Stack direction="row" gap={12} style={{ flex: 1, minHeight: 0 }}>
        <Stack style={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" justify="space-between">
            <Badge label="Lane A · Open engagement" />
            <Badge label="Lane B · Cover validation" />
          </Stack>
          <Canvas
            testID="combat-canvas"
            focusable
            accessibilityLabel="Combat Range battlefield"
            onFocus={() =>
              props.uiRuntime.setFocus({ scope: "game", target: "combat-canvas", reason: "focus" })
            }
            onBlur={() => props.uiRuntime.setFocus({ scope: "none", reason: "blur" })}
            style={{ flex: 1, minHeight: 220, backgroundColor: "#111a18" }}
            draw={(context, { width, height }) => {
              const value = snapshot();
              if (!value) return;
              drawCombatRange(context, width, height, value);
              context.strokeStyle = "rgba(112, 234, 210, 0.28)";
              context.beginPath();
              context.arc(width / 2, height / 2, 9, 0, 2 * Math.PI);
              context.moveTo(width / 2 - 15, height / 2);
              context.lineTo(width / 2 + 15, height / 2);
              context.moveTo(width / 2, height / 2 - 15);
              context.lineTo(width / 2, height / 2 + 15);
              context.stroke();
              context.font = "700 9px monospace";
              context.fillStyle = "#a4b9b1";
              context.fillText("SHOCK RING", width * 0.61, height * 0.2);
              context.fillText("HARD COVER", width * 0.46, height * 0.83);
            }}
          />
          <Text testID="combat-result" style={{ color: "#b8fff0" }}>
            {snapshot()
              ? describeCombatRangeResult(snapshot()!)
              : "Select a delivery to begin the exercise."}
          </Text>
        </Stack>
        <Panel title="Delivery Deck" style={{ width: 175, flexShrink: 0 }}>
          {ACTIONS.map(({ id, label, detail }) => (
            <Button
              size="sm"
              testID={`combat-${id}`}
              label={label}
              accessibilityLabel={`${label} · ${detail}`}
              disabled={() => !controls()}
              onPress={() => {
                const scene = session.current()?.scene;
                if (!scene) return;
                props.uiRuntime.setFocus({
                  scope: "ui",
                  target: `combat.delivery.${id}`,
                  reason: "sandbox.combat_action"
                });
                scene.perform(id);
                snapshot.set(scene.snapshot());
              }}
            />
          ))}
          <Button
            size="sm"
            testID="combat-reset"
            label="Re-arm range"
            disabled={() => !controls()}
            onPress={() => {
              const scene = session.current()?.scene;
              if (!scene) return;
              scene.reset();
              snapshot.set(scene.snapshot());
            }}
          />
        </Panel>
      </Stack>
      <Stack direction="row" gap={12}>
        <Panel title="Range Roster" style={{ flex: 1 }}>
          <Stack direction="row" wrap gap={4}>
            {ACTOR_ROWS.map(([id, label]) => (
              <Metric
                label={label}
                value={() =>
                  String(snapshot()?.objects.find((object) => object.id === id)?.health ?? "--")
                }
                testID={`combat-health-${id}`}
              />
            ))}
          </Stack>
          <Stack direction="row">
            <Metric label="Targets live" value={() => String(snapshot()?.targetCount ?? 0)} />
            <Metric
              label="Bolts active"
              testID="combat-projectiles"
              value={() => String(snapshot()?.projectiles.length ?? 0)}
            />
          </Stack>
        </Panel>
        <Panel title="Impact Feed" style={{ flex: 1 }}>
          <Each of={snapshot()?.feedback.slice(0, 5) ?? []} key={(entry) => entry.id}>
            {(entry) => <Text style={{ color: "#e9eee9", fontSize: 11 }}>{entry().label}</Text>}
          </Each>
        </Panel>
      </Stack>
      <If when={session.ready()}>
        <DevToolsOverlayNsh runtime={session.current()!.devtools!} uiRuntime={props.uiRuntime} />
      </If>
    </View>
  );
}
