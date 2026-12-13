import { Canvas, cleanup, effect, keymap, signal, Text, View, type ViewRef } from "nsh";
import {
  Badge,
  Button,
  Checkbox,
  Metric,
  Panel,
  ScrollList,
  Slider,
  Stack,
  useUiFocusScope
} from "@gamekits/nsh-ui";
import type { DevToolsRuntime } from "@gamekits/devtools";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  describeCorrection,
  drawProjectileBattlefield,
  exportTextFile,
  formatBytes,
  MULTIPLAYER_PROJECTILE_WEAPONS,
  openProjectileLab,
  projectileBattlefieldPoint
} from "sandbox-domain";
import type { MultiplayerProjectileLabSnapshot } from "../scenes/multiplayer-projectile-lab/runtime";
import { useLabSession, type LabLifecycle } from "./use-lab-session";

const text = { color: "#cfdecf", fontSize: 12 };

export function ProjectileLabView(props: {
  uiRuntime: UiRuntime;
  devtools: DevToolsRuntime;
  onLifecycle: LabLifecycle;
}) {
  const snapshot = signal<MultiplayerProjectileLabSnapshot | undefined>(undefined);
  const exportStatus = signal("");
  const focus = useUiFocusScope(props.uiRuntime);
  const session = useLabSession(
    () => openProjectileLab(props.devtools),
    ({ scene }) => snapshot.set(scene.snapshot()),
    props.onLifecycle
  );
  const scene = () => session.current()?.scene;
  let canvas: ViewRef | undefined;
  let size = { width: 0, height: 0 };

  const focusBattlefield = () => {
    const current = focus();
    if (current === "devtools" || current === "text-input" || current === "modal") return;
    props.uiRuntime.setFocus({ scope: "game", target: "mp-canvas", reason: "focus" });
  };
  effect(() => {
    if (focus() !== "game") return;
    const keyOptions = { forFocus: true, when: "notEditing", overFocused: true } as const;
    const bindings: Record<string, () => void> = {
      space: () => {
        void scene()?.fire();
      }
    };
    for (const [index, weapon] of MULTIPLAYER_PROJECTILE_WEAPONS.entries()) {
      bindings[String(index + 1)] = () => scene()?.selectWeapon(weapon.id);
    }
    cleanup(keymap.bind(bindings, keyOptions));
  });
  async function exportEvents() {
    const events = scene()?.exportProjectileEvents();
    if (!events?.shots.length) return;
    try {
      exportStatus.set(
        await exportTextFile(
          `projectile-events-g${events.generation}-t${events.tick}.json`,
          `${JSON.stringify(events, null, 2)}\n`
        )
      );
    } catch (error) {
      exportStatus.set(`Export failed: ${String(error)}`);
    }
  }

  return (
    <View testID="projectile-lab" style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
      <Stack direction="row" justify="space-between" align="center">
        <Text style={{ color: "#f6ddb1", fontSize: 25, fontWeight: "700" }}>
          Projectile Combat Field
        </Text>
        <Badge label={() => session.error() || `${snapshot()?.peers ?? 0} LOCAL PEERS`} />
      </Stack>
      <Stack direction="row" gap={10} style={{ flex: 1, minHeight: 0 }}>
        <Stack style={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" justify="space-between">
            <Badge label="OWNER PREDICTED VIEW" tone="success" />
            <Badge label="Authority ghost" tone="warning" />
            <Badge label="Remote ghost" tone="accent" />
            <If when={focus() === "game"}>
              <Badge
                label={() =>
                  `Keyboard active · ${MULTIPLAYER_PROJECTILE_WEAPONS.find(({ id }) => id === snapshot()?.selectedWeaponId)?.name ?? ""}`
                }
              />
            </If>
          </Stack>
          <View
            style={{ flex: 1, minHeight: 240, position: "relative", backgroundColor: "#151a19" }}
          >
            <Canvas
              style={{ flex: 1 }}
              draw={(context, bounds) => {
                size = bounds;
                const value = snapshot();
                if (value && bounds.width > 68 && bounds.height > 68) {
                  drawProjectileBattlefield(context, bounds.width, bounds.height, value);
                }
              }}
            />
            <View
              testID="mp-canvas"
              ref={(ref) => {
                canvas = ref;
              }}
              role="button"
              focusable
              accessibilityLabel="Combat range. Click a hostile unit to select it."
              style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
              onFocus={focusBattlefield}
              onBlur={() => {
                if (focus() === "game") props.uiRuntime.setFocus({ scope: "none", reason: "blur" });
              }}
              onPress={({ position, clickCount }) => {
                if (!clickCount || size.width <= 68 || size.height <= 68) return;
                canvas?.focus();
                focusBattlefield();
                if (focus() !== "game") return;
                scene()?.selectTargetAt(
                  projectileBattlefieldPoint(size.width, size.height, position.x, position.y)
                );
              }}
            />
          </View>
          <Stack direction="row" wrap align="center">
            <Button
              label={snapshot()?.canFire ? "FIRE WEAPON" : "CYCLING…"}
              variant="primary"
              testID="mp-fire"
              disabled={() => !snapshot()?.canFire}
              onPress={() => {
                void scene()?.fire();
              }}
            />
            <Button
              label="RESET ENCOUNTER / GENERATION"
              testID="mp-reset"
              size="sm"
              onPress={() => scene()?.reset()}
            />
            <Checkbox
              label="AUTO ENGAGE"
              testID="mp-auto-fire"
              checked={() => snapshot()?.autoFire ?? false}
              onChange={(value) => scene()?.setAutoFire(value)}
            />
            <Checkbox
              label="Authority cover desync"
              testID="mp-fault"
              checked={() => snapshot()?.faultInjection ?? false}
              onChange={(value) => scene()?.setFaultInjection(value)}
            />
            <Button
              label="Export projectile events"
              size="sm"
              testID="mp-export-events"
              disabled={() => !snapshot()?.shots.length}
              onPress={() => void exportEvents()}
            />
          </Stack>
          <If when={exportStatus()}>
            <Text style={text} testID="mp-export-status">
              {exportStatus()}
            </Text>
          </If>
          <Stack direction="row" wrap>
            <Metric
              label="Active target"
              value={() =>
                snapshot()?.targets.find((target) => target.selected)?.callsign ?? "NO CONTACT"
              }
            />
            <Metric
              label="Network result"
              value={() => (snapshot()?.matchStatus ?? "idle").toUpperCase()}
            />
            <Metric
              label="Reconciliation"
              value={() => (snapshot() ? describeCorrection(snapshot()!) : "WAITING")}
            />
            <Metric label="Damage confirmed" value={() => `${snapshot()?.damageDealt ?? 0} DMG`} />
            <Metric label="Targets down" value={() => `${snapshot()?.defeatedTargets ?? 0} / 4`} />
            <Metric
              label="Packet queues"
              value={() =>
                `${snapshot()?.pendingCommands ?? 0} / ${snapshot()?.pendingRecords ?? 0}`
              }
            />
            <Metric
              label="Owner sweeps"
              value={() => `${snapshot()?.diagnostics.ownerSweeps ?? 0}`}
            />
            <Metric
              label="Island replay"
              value={() => `${snapshot()?.diagnostics.resimulatedTicks ?? 0} TICKS`}
            />
            <Metric
              label="Checkpoint heap"
              value={() => formatBytes(snapshot()?.diagnostics.checkpointBytes ?? 0)}
            />
            <Metric
              label="Rigid contacts"
              value={() => `${snapshot()?.diagnostics.physicsContacts ?? 0}`}
            />
          </Stack>
        </Stack>
        <View style={{ width: 225, minHeight: 0 }}>
          <ScrollList contentStyle={{ paddingBottom: 54 }}>
            <Panel title="FIRETEAM UNIT">
              <Text style={text}>VANGUARD-7 · Expeditionary rifle unit</Text>
            </Panel>
            <Panel title="PROJECTILE LOADOUT" subtitle="KEYS 1—5">
              {MULTIPLAYER_PROJECTILE_WEAPONS.map((weapon, index) => (
                <Stack gap={2}>
                  <Button
                    label={`${index + 1} · ${weapon.name}`}
                    testID={`mp-weapon-${weapon.id}`}
                    size="sm"
                    disabled={() => !session.ready()}
                    active={() => snapshot()?.selectedWeaponId === weapon.id}
                    onPress={() => scene()?.selectWeapon(weapon.id)}
                  />
                  <Text
                    style={{ ...text, color: weapon.color }}
                  >{`${weapon.projectileName} · ${weapon.damage} DMG`}</Text>
                </Stack>
              ))}
            </Panel>
            <Panel title="HOSTILE CONTACTS">
              <Each of={snapshot()?.targets ?? []} key={(target) => target.id}>
                {(target) => (
                  <Button
                    label={`${target().callsign} · ${target().alive ? `${Math.ceil((100 * target().health) / target().maxHealth)}%` : "DOWN"}`}
                    size="sm"
                    active={() => target().selected}
                    disabled={() => !target().alive}
                    testID={`mp-${target().id}`}
                    onPress={() => scene()?.selectTarget(target().id)}
                  />
                )}
              </Each>
            </Panel>
            <Panel title="LOCAL NETWORK SIMULATION">
              <Slider
                label="Simulated RTT"
                testID="mp-latency"
                min={0}
                max={1000}
                step={20}
                value={() => snapshot()?.latencyMs ?? 240}
                formatValue={(value) => `${value} MS`}
                onChange={(value) => scene()?.setLatency(value)}
              />
            </Panel>
          </ScrollList>
        </View>
      </Stack>
    </View>
  );
}
