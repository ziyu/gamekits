import { Canvas, signal, Text, View, type ViewRef } from "nsh";
import {
  Badge,
  Button,
  Checkbox,
  Metric,
  Panel,
  ScrollList,
  Slider,
  Stack
} from "@gamekits/nsh-ui";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  describeCorrection,
  drawProjectileBattlefield,
  formatBytes,
  MULTIPLAYER_PROJECTILE_WEAPONS,
  openProjectileLab,
  projectileBattlefieldPoint
} from "sandbox-domain";
import type { MultiplayerProjectileLabSnapshot } from "../scenes/multiplayer-projectile-lab/runtime";
import { useLabSession, type LabLifecycle } from "./use-lab-session";

const text = { color: "#cfdecf", fontSize: 12 };

export function ProjectileLabView(props: { uiRuntime: UiRuntime; onLifecycle: LabLifecycle }) {
  const snapshot = signal<MultiplayerProjectileLabSnapshot | undefined>(undefined);
  const session = useLabSession(
    openProjectileLab,
    ({ scene }) => snapshot.set(scene.snapshot()),
    props.onLifecycle
  );
  const scene = () => session.current()?.scene;
  let canvas: ViewRef | undefined;
  let size = { width: 0, height: 0 };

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
          </Stack>
          <Canvas
            testID="mp-canvas"
            ref={(ref) => {
              canvas = ref;
            }}
            focusable
            accessibilityLabel="Combat range. Click a hostile unit to select it."
            captureKeys={["Space"]}
            onFocus={() =>
              props.uiRuntime.setFocus({ scope: "game", target: "mp-canvas", reason: "focus" })
            }
            onBlur={() => props.uiRuntime.setFocus({ scope: "none", reason: "blur" })}
            onPress={({ position, clickCount }) => {
              if (!clickCount || size.width <= 68 || size.height <= 68) return;
              canvas?.focus();
              scene()?.selectTargetAt(
                projectileBattlefieldPoint(size.width, size.height, position.x, position.y)
              );
            }}
            onKeyDown={(event) => {
              if (event.code === "Space" || event.key === " ") {
                void scene()?.fire();
              } else {
                const weapon = MULTIPLAYER_PROJECTILE_WEAPONS[Number(event.key) - 1];
                if (weapon) scene()?.selectWeapon(weapon.id);
              }
            }}
            style={{ flex: 1, minHeight: 240, backgroundColor: "#151a19" }}
            draw={(context, bounds) => {
              size = bounds;
              const value = snapshot();
              if (value && bounds.width > 68 && bounds.height > 68) {
                drawProjectileBattlefield(context, bounds.width, bounds.height, value);
              }
            }}
          />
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
          </Stack>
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
