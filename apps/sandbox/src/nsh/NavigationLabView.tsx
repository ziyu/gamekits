import { Canvas, signal, Text, View } from "nsh";
import { Badge, Button, Metric, Panel, ScrollList, Stack } from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import type { PlatformRuntime } from "@gamekits/platform-core";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  createNavigationLabAppSession,
  drawNavigationMap,
  listNavigationLabScenarioProviders,
  navigationLabMapPoint,
  NAVIGATION_LAB_DEBUG_LAYERS,
  NAVIGATION_LAB_UNITS
} from "sandbox-domain";
import type { NavigationLabBackendProvider } from "../scenes/navigation-lab/backends";
import type { NavigationLabDebugLayerId } from "../scenes/navigation-lab/backends/debug-view";
import type { NavigationLabScenarioProvider } from "../scenes/navigation-lab/scenarios";
import type {
  NavigationLabController,
  NavigationLabSnapshot
} from "../scenes/navigation-lab/types";
import { useLabSession, type LabLifecycle } from "./use-lab-session";

type Selection = { scenario: NavigationLabScenarioProvider; backend: NavigationLabBackendProvider };
type LabProps = { uiRuntime: UiRuntime; platform: PlatformRuntime; onLifecycle: LabLifecycle };
const text = { color: "#e7e2c8", fontSize: 12 };
const orders: ReadonlyArray<
  readonly [string, string, (scene: NavigationLabController) => unknown]
> = [
  ["path", "Send Unit", (scene) => scene.requestPath()],
  ["field", "Rally Party", (scene) => scene.requestField()],
  ["repeat", "Repeat Last Order", (scene) => scene.repeatLastRequest()],
  ["cost-cap", "Set Cost Limit 8", (scene) => scene.requestCostCappedPath()],
  ["cancel", "Cancel Before Start", (scene) => scene.cancelProbe()],
  ["burst", "Queue 18 Orders", (scene) => scene.runBurst(18)],
  ["release", "Release Route", (scene) => scene.releaseRoute()],
  ["unsupported", "Weather-front Probe", (scene) => scene.probeUnsupportedObstacle()]
];

export function NavigationLabView(props: LabProps) {
  const scenarios = listNavigationLabScenarioProviders();
  const first = scenarios[0]!;
  const selection = signal<Selection>({ scenario: first, backend: first.backends[0]! });
  const pending = signal(false);
  const error = signal("");
  async function select(
    scenario: NavigationLabScenarioProvider,
    backend: NavigationLabBackendProvider
  ) {
    if (pending() || (selection().scenario === scenario && selection().backend === backend)) return;
    pending.set(true);
    error.set("");
    try {
      await backend.prepare?.();
      selection.set({ scenario, backend });
    } catch (cause) {
      error.set(cause instanceof Error ? cause.message : String(cause));
    } finally {
      pending.set(false);
    }
  }

  return (
    <View testID="navigation-lab" style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
      <Text style={{ ...text, fontSize: 24, fontWeight: "700" }}>
        {selection().scenario.definition.title}
      </Text>
      <Text style={text}>{selection().scenario.definition.mission}</Text>
      <Stack direction="row" gap={4} wrap>
        {scenarios.map((scenario) => (
          <Button
            label={scenario.definition.title}
            testID={`nav-scenario-${scenario.definition.id}`}
            active={() => selection().scenario === scenario}
            disabled={pending}
            onPress={() => {
              void select(
                scenario,
                scenario.backends.find(({ id }) => id === selection().backend.id) ??
                  scenario.backends[0]!
              );
            }}
          />
        ))}
        <Each of={selection().scenario.backends} key={(backend) => backend.id}>
          {(backend) => (
            <Button
              label={backend().label}
              testID={`nav-backend-${backend().id}`}
              active={() => selection().backend === backend()}
              disabled={pending}
              onPress={() => {
                void select(selection().scenario, backend());
              }}
            />
          )}
        </Each>
        <If when={pending() || error()}>
          <Badge label={() => error() || "Preparing topology…"} />
        </If>
      </Stack>
      <Each
        of={[selection()]}
        key={({ scenario, backend }) => `${scenario.definition.id}/${backend.id}`}
      >
        {(current) => <NavigationField {...props} selection={current()} />}
      </Each>
    </View>
  );
}

function NavigationField(props: LabProps & { selection: Selection }) {
  const { scenario, backend } = props.selection;
  const definition = scenario.definition;
  const controls = definition.controls;
  const snapshot = signal<NavigationLabSnapshot | undefined>(undefined);
  const session = useLabSession(
    () =>
      createNavigationLabAppSession({
        uiRuntime: props.uiRuntime,
        platform: props.platform,
        scenario: definition,
        backend
      }),
    ({ scene }) => snapshot.set(scene.snapshot()),
    props.onLifecycle
  );
  const overlay = signal(true);
  const layers = signal<NavigationLabDebugLayerId[]>([]);
  const count = signal(250);
  const invoke = (action: (scene: NavigationLabController) => unknown) => {
    const scene = session.current()?.scene;
    if (!scene) return;
    action(scene);
    snapshot.set(scene.snapshot());
  };
  let size = { width: 0, height: 0 };

  return (
    <Stack direction="row" gap={9} style={{ flex: 1, minHeight: 0 }}>
      <Stack style={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" wrap>
          {(
            [
              ["probe", "Inspect"],
              ["start", "Departure"],
              ["goal", "Destination"]
            ] as const
          ).map(([mode, label]) => (
            <Button
              label={label}
              testID={`nav-point-${mode}`}
              size="sm"
              active={() => snapshot()?.pointMode === mode}
              onPress={() => invoke((scene) => scene.setPointMode(mode))}
            />
          ))}
          <Button
            label="Route overlay"
            size="sm"
            active={overlay}
            onPress={() => overlay.set(!overlay())}
          />
        </Stack>
        <Canvas
          testID="nav-canvas"
          focusable
          accessibilityLabel={definition.mapPrompt}
          onFocus={() =>
            props.uiRuntime.setFocus({ scope: "game", target: "nav-canvas", reason: "focus" })
          }
          onBlur={() => props.uiRuntime.setFocus({ scope: "none", reason: "blur" })}
          onPress={({ position, clickCount }) => {
            if (clickCount && size.width > 0) {
              invoke((scene) =>
                scene.placePoint(
                  navigationLabMapPoint(
                    position.x,
                    position.y,
                    size.width,
                    size.height,
                    definition.bounds
                  )
                )
              );
            }
          }}
          style={{ flex: 1, minHeight: 225, backgroundColor: "#354237" }}
          draw={(context, bounds) => {
            size = bounds;
            const value = snapshot();
            if (value)
              drawNavigationMap(context, bounds.width, bounds.height, value, {
                showNavigationOverlay: overlay(),
                backendDebugView: backend.debugView,
                backendDebugLayers: layers()
              });
          }}
        />
        <Stack direction="row" wrap>
          {NAVIGATION_LAB_DEBUG_LAYERS.map(({ id, label }) => (
            <Button
              label={label}
              size="sm"
              testID={`nav-debug-${id}`}
              active={() => layers().includes(id)}
              onPress={() =>
                layers.set(
                  layers().includes(id)
                    ? layers().filter((layer) => layer !== id)
                    : [...layers(), id]
                )
              }
            />
          ))}
        </Stack>
        <Text testID="nav-notice" style={text}>
          {session.error() || snapshot()?.notice || definition.mapPrompt}
        </Text>
        <Text testID="nav-topology" style={text}>
          {session.ready() ? backend.debugView.summary : "Preparing topology…"}
        </Text>
      </Stack>
      <View style={{ width: 242, minHeight: 0 }}>
        <ScrollList>
          <Panel title="PATROL PROFILE">
            {(Object.keys(NAVIGATION_LAB_UNITS) as (keyof typeof NAVIGATION_LAB_UNITS)[]).map(
              (id) => (
                <Button
                  label={NAVIGATION_LAB_UNITS[id].label}
                  size="sm"
                  active={() => snapshot()?.profileId === id}
                  onPress={() => invoke((scene) => scene.setProfile(id))}
                />
              )
            )}
          </Panel>
          <Panel title="FIELD ORDERS">
            {orders.map(([id, label, action]) => (
              <Button
                label={label}
                testID={`nav-action-${id}`}
                size="sm"
                disabled={() => !session.ready()}
                onPress={() => invoke(action)}
              />
            ))}
            <Button
              label={snapshot()?.agentsFrozen ? "Release party" : "Hold party"}
              size="sm"
              onPress={() => invoke((scene) => scene.toggleAgentsFrozen())}
            />
          </Panel>
          <Panel title="WORLD STATE">
            <Button
              label={
                snapshot()?.gateBlocked ? controls.bridge.blockedState : controls.bridge.openState
              }
              testID="nav-gate"
              size="sm"
              onPress={() => invoke((scene) => scene.toggleGate())}
            />
            <Button
              label={
                snapshot()?.swampMode === "blocked"
                  ? controls.marsh.blockedState
                  : snapshot()?.swampMode === "costly"
                    ? controls.marsh.costlyState
                    : controls.marsh.normalState
              }
              testID="nav-marsh"
              size="sm"
              onPress={() => invoke((scene) => scene.cycleSwamp())}
            />
            <Button
              label={
                snapshot()?.portalEnabled
                  ? controls.portal.enabledState
                  : controls.portal.disabledState
              }
              testID="nav-portal"
              size="sm"
              onPress={() => invoke((scene) => scene.togglePortal())}
            />
            <Button
              label={controls.lockdown.label}
              testID="nav-lockdown"
              size="sm"
              onPress={() => invoke((scene) => scene.runLockdown())}
            />
            <Button
              label={controls.resetLabel}
              testID="nav-reset"
              size="sm"
              onPress={() => invoke((scene) => scene.reset())}
            />
          </Panel>
          <Panel title="ROUTE STRESS">
            <Stack direction="row" wrap>
              {[250, 500, 1000, 2000].map((value) => (
                <Button
                  label={String(value)}
                  size="sm"
                  active={() => count() === value}
                  onPress={() => count.set(value)}
                />
              ))}
            </Stack>
            <Button
              label="Start Stress"
              size="sm"
              testID="nav-stress"
              onPress={() => invoke((scene) => scene.runStress(count()))}
            />
            <Button
              label="Stop Stress"
              size="sm"
              onPress={() => invoke((scene) => scene.stopStress())}
            />
            <Text style={text}>
              {snapshot()?.stress
                ? `${snapshot()!.stress!.status} · ${snapshot()!.stress!.activeAgents} agents · p95 ${snapshot()!.stress!.p95StepMs.toFixed(2)} ms`
                : "Ready"}
            </Text>
          </Panel>
          <Panel title="NAVIGATION TRACE">
            <Metric
              label="Revision"
              value={() => String(snapshot()?.navigation.backend.revision ?? 0)}
            />
            <Metric
              label="Retained routes"
              value={() => String(snapshot()?.navigation.retainedRoutes ?? 0)}
            />
            <Metric
              label="Pending requests"
              value={() => String(snapshot()?.navigation.pendingRequests ?? 0)}
            />
            <Each of={(snapshot()?.traces ?? []).slice(-8)} key={(trace) => trace.sequence}>
              {(trace) => <Text style={text}>{trace().kind}</Text>}
            </Each>
          </Panel>
        </ScrollList>
      </View>
      <If when={session.ready() && session.current()?.devtools}>
        <DevToolsOverlayNsh runtime={session.current()!.devtools!} uiRuntime={props.uiRuntime} />
      </If>
    </Stack>
  );
}
