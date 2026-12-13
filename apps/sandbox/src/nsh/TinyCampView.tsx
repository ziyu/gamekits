import { computed, signal, Text, View, type JSX } from "nsh";
import {
  Badge,
  Button,
  DockPanel,
  GameViewport,
  Metric,
  Modal,
  Panel,
  ScrollList,
  Stack,
  Tabs,
  TextField,
  useNshTheme,
  type DockPosition
} from "@gamekits/nsh-ui";
import type { UiRuntime } from "@gamekits/ui-core";
import type { TinyCampInspectorTab, TinyCampSession, TinyCampTimelineFilter } from "sandbox-domain";
const INSPECTOR_TABS: ReadonlyArray<{ id: TinyCampInspectorTab; label: string }> = [
  { id: "actor", label: "Actor" },
  { id: "runtime", label: "Runtime" },
  { id: "content", label: "Content" },
  { id: "rules", label: "Rules" },
  { id: "host", label: "Host" }
];

const TIMELINE_FILTERS: ReadonlyArray<{ id: TinyCampTimelineFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "input", label: "Input" },
  { id: "tca", label: "TCA" },
  { id: "gas", label: "GAS" },
  { id: "renderer", label: "Renderer" },
  { id: "runtime", label: "Runtime" }
];

const TINY_CAMP_KEYS = [
  "w",
  "a",
  "s",
  "d",
  "up",
  "down",
  "left",
  "right",
  "enter",
  "space"
] as const;

export function TinyCampView(props: {
  session: TinyCampSession;
  surface: (props: { slot: number; style: { flex: number } }) => JSX.Element;
  uiRuntime: UiRuntime;
  revision: () => number;
  devtoolsSummary: () => {
    sources: number;
    panels: number;
    traces: number;
    diagnostics: number;
    profiler: number;
  };
}): JSX.Element {
  const theme = useNshTheme();
  const inspectorOpen = signal(true);
  const dockPosition = signal<DockPosition>("right");
  const briefingOpen = signal(false);
  const campNote = signal("");
  const savedCampNote = signal("");

  const ui = computed(() => {
    props.revision();
    return props.session.state();
  });

  const selectedEntity = computed(() => {
    const s = ui();
    if (s.selectionCleared) return undefined;
    return s.snapshot.entities.find((e) => e.id === s.selectedEntityId);
  });

  const selectedActor = computed(() => {
    const s = ui();
    if (s.selectionCleared) return undefined;
    return s.snapshot.gasActors.find((a) => a.actor.actorId === s.selectedActorId);
  });

  const campObjects = computed(() =>
    ui().snapshot.entities.filter((e) => e.role !== undefined && e.role !== "road")
  );
  return (
    <View
      testID="tiny-camp-workbench"
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        display: "flex",
        flexDirection: dockPosition() === "bottom" ? "column" : "row",
        overflow: "hidden"
      }}
    >
      {/* Left: Stage + HUD Strip + Cross-module Timeline */}
      <View
        style={{
          flex: 1,
          minWidth: 0,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden"
        }}
      >
        {/* Objective Bar */}
        <View
          style={{
            paddingHorizontal: 14,
            paddingVertical: 8,
            backgroundColor: theme.colors.bgRail,
            borderBottomWidth: 1,
            borderColor: theme.colors.borderSubtle,
            gap: 5
          }}
        >
          <View
            style={{
              display: "flex",
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8
            }}
          >
            <View
              style={{
                display: "flex",
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                minWidth: 0,
                gap: 8
              }}
            >
              <Text style={{ color: theme.colors.textMuted, fontSize: 10, fontWeight: "700" }}>
                OBJECTIVE
              </Text>
              <Text
                testID="tc-objective-label"
                style={{ color: theme.colors.textPrimary, fontSize: 13, fontWeight: "700" }}
              >
                {ui().snapshot.objective.label}
              </Text>
              <Badge
                label={ui().snapshot.objective.status}
                tone={ui().snapshot.objective.status === "complete" ? "success" : "accent"}
              />
              <Text
                testID="tc-objective-progress"
                style={{
                  color: theme.colors.accent,
                  fontSize: 12,
                  fontWeight: "700",
                  fontVariant: ["tabular-nums"]
                }}
              >
                {`${Math.round(ui().snapshot.objective.progress)}%`}
              </Text>
            </View>
            <View
              style={{
                display: "flex",
                flexDirection: "row",
                flexWrap: "wrap",
                alignItems: "center",
                minWidth: 0,
                gap: 6
              }}
            >
              <Button
                testID="tc-confirm-btn"
                size="sm"
                variant="primary"
                label="Confirm GAS"
                onPress={() => props.session.triggerConfirm()}
              />
              <Button
                testID="tc-pause-btn"
                size="sm"
                variant={ui().paused ? "primary" : "secondary"}
                label={ui().paused ? "Resume" : "Pause"}
                onPress={() => props.session.setPaused(!ui().paused)}
              />
              <Button
                testID="tc-briefing-btn"
                size="sm"
                variant="secondary"
                label="Briefing"
                onPress={() => briefingOpen.set(true)}
              />
              <Button
                testID="tc-inspector-toggle"
                size="sm"
                variant="ghost"
                label={inspectorOpen() ? "Hide Inspector" : "Inspector"}
                onPress={() => inspectorOpen.set(!inspectorOpen())}
              />
            </View>
          </View>
          {/* Progress Bar + Detail */}
          <View
            style={{
              height: 4,
              borderRadius: 2,
              backgroundColor: theme.colors.bgSurfaceRaised,
              overflow: "hidden"
            }}
          >
            <View
              style={{
                height: "100%",
                width: `${Math.max(2, Math.min(100, Math.round(ui().snapshot.objective.progress)))}%`,
                backgroundColor: theme.colors.success
              }}
            />
          </View>
          <Text
            testID="tc-objective-detail"
            style={{ color: theme.colors.textSecondary, fontSize: 11 }}
          >
            {ui().snapshot.objective.detail}
          </Text>
        </View>

        {/* Main 2D Stage + Selection Card + Embedded 3D Preview GameViewport */}
        <View style={{ flex: 1, minHeight: 220, position: "relative", overflow: "hidden" }}>
          <GameViewport
            testID="tiny-camp-stage"
            session={props.session.mainViewport}
            surface={props.surface}
            uiRuntime={props.uiRuntime}
            label="Tiny Camp 2D Stage"
            captureKeys={TINY_CAMP_KEYS}
          />

          {/* Floating Selection Card (non-penetrating UI overlay) */}
          <If when={ui().selectionCard !== undefined}>
            <View
              testID="tc-selection-card"
              style={{
                position: "absolute",
                left: 12,
                top: 12,
                width: 228,
                padding: 9,
                borderRadius: theme.radius.md,
                backgroundColor: "rgba(15, 22, 31, 0.92)",
                borderWidth: 1,
                borderColor: theme.colors.accent,
                gap: 5
              }}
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
                  testID="tc-selection-card-label"
                  style={{ color: theme.colors.textPrimary, fontSize: 12, fontWeight: "700" }}
                >
                  {ui().selectionCard?.label ?? ""}
                </Text>
                <Badge label={ui().selectionCard?.role ?? "object"} tone="accent" />
              </View>
              <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                {`Storage: ${ui().selectionCard?.storage ?? "none"}`}
              </Text>
              <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                {`Building: ${ui().selectionCard?.building ?? "n/a"}`}
              </Text>
              <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                {`Task: ${ui().selectionCard?.task ?? "idle"}`}
              </Text>
              <View style={{ display: "flex", flexDirection: "row", gap: 6, marginTop: 2 }}>
                <Button
                  testID="tc-card-inspect"
                  size="sm"
                  variant="secondary"
                  label="Inspect"
                  onPress={() => {
                    inspectorOpen.set(true);
                    props.session.setInspectorTab("actor");
                  }}
                />
                <Button
                  testID="tc-card-follow"
                  size="sm"
                  variant={ui().selectionCard?.isFollowed ? "primary" : "secondary"}
                  label={ui().selectionCard?.isFollowed ? "Free Cam" : "Follow"}
                  onPress={() => {
                    const card = ui().selectionCard;
                    if (!card) return;
                    if (card.isFollowed) props.session.freeCamera();
                    else props.session.followEntity(card.entityId);
                  }}
                />
              </View>
            </View>
          </If>

          {/* Embedded 3D Preview Card (Three Driver equivalent using secondary GameViewport) */}
          <View
            testID="tc-3d-preview-card"
            style={{
              position: "absolute",
              right: 12,
              top: 12,
              width: 216,
              height: 146,
              borderRadius: theme.radius.md,
              backgroundColor: "rgba(17, 21, 19, 0.94)",
              borderWidth: 1,
              borderColor: theme.colors.borderStrong,
              overflow: "hidden",
              display: "flex",
              flexDirection: "column"
            }}
          >
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 4,
                backgroundColor: theme.colors.bgRail,
                borderBottomWidth: 1,
                borderColor: theme.colors.borderSubtle,
                display: "flex",
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center"
              }}
            >
              <Text style={{ color: theme.colors.textMuted, fontSize: 10, fontWeight: "700" }}>
                3D PREVIEW
              </Text>
              <Text
                testID="tc-3d-preview-status"
                style={{ color: theme.colors.success, fontSize: 10, fontWeight: "700" }}
              >
                {ui().previewActive ? "wgpu 3D Mesh" : "booting"}
              </Text>
            </View>
            <View style={{ flex: 1, minHeight: 0 }}>
              <GameViewport
                testID="tiny-camp-3d-preview"
                session={props.session.previewViewport}
                surface={props.surface}
                label="Tiny Camp 3D Preview"
                captureKeys={[]}
                interactive={false}
              />
            </View>
          </View>

          {/* Stage Hint Strip */}
          <View
            style={{
              position: "absolute",
              left: 12,
              bottom: 10,
              paddingHorizontal: 10,
              paddingVertical: 4,
              borderRadius: theme.radius.sm,
              backgroundColor: theme.colors.bgOverlay,
              borderWidth: 1,
              borderColor: theme.colors.borderSubtle,
              display: "flex",
              flexDirection: "row",
              gap: 10
            }}
          >
            <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>WASD camera</Text>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
              Click object to focus
            </Text>
            <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
              Confirm triggers GAS
            </Text>
            <Text
              testID="tc-entity-node-count"
              style={{ color: theme.colors.accent, fontSize: 10, fontWeight: "700" }}
            >
              {`${ui().entityCount} entities · ${ui().nodeCount} nodes`}
            </Text>
          </View>
        </View>

        {/* Camp Strip HUD */}
        <View
          testID="tc-hud-strip"
          style={{
            paddingHorizontal: 12,
            paddingVertical: 6,
            backgroundColor: theme.colors.bgRail,
            borderTopWidth: 1,
            borderBottomWidth: 1,
            borderColor: theme.colors.borderSubtle,
            display: "flex",
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 12
          }}
        >
          <Text testID="tc-hud-tick" style={{ color: theme.colors.textPrimary, fontSize: 11 }}>
            {`Tick ${ui().tick}`}
          </Text>
          <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
            {`Modules ${ui().moduleCount} · Systems ${ui().systemCount}`}
          </Text>
          <Text testID="tc-hud-input" style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
            {`Input ${ui().inputAction} (${ui().inputScope})`}
          </Text>
          <Text testID="tc-hud-camera" style={{ color: theme.colors.accent, fontSize: 11 }}>
            {`Camera ${Math.round(ui().camera.x)},${Math.round(ui().camera.y)} · z=${ui().camera.zoom.toFixed(2)} · ${ui().camera.mode}`}
          </Text>
          <Text testID="tc-hud-save" style={{ color: theme.colors.success, fontSize: 11 }}>
            {`Save[${ui().saveStoreKind}]: ${ui().saveStatus}`}
          </Text>
        </View>

        {/* Cross-module Timeline */}
        <View
          testID="tc-timeline-panel"
          style={{
            height: 128,
            backgroundColor: theme.colors.bgSurface,
            paddingHorizontal: 12,
            paddingVertical: 6,
            gap: 6,
            display: "flex",
            flexDirection: "column"
          }}
        >
          <View
            style={{
              display: "flex",
              flexDirection: "row",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 8
            }}
          >
            <Text style={{ color: theme.colors.textPrimary, fontSize: 11, fontWeight: "700" }}>
              Cross-module Timeline · input → TCA → GAS → cue
            </Text>
            <View style={{ display: "flex", flexDirection: "row", gap: 4 }}>
              <Each of={TIMELINE_FILTERS} key={(f) => f.id}>
                {(f) => (
                  <Button
                    testID={`tc-timeline-filter-${f().id}`}
                    size="sm"
                    variant={ui().timelineFilter === f().id ? "primary" : "ghost"}
                    label={f().label}
                    onPress={() => props.session.setTimelineFilter(f().id)}
                  />
                )}
              </Each>
            </View>
          </View>
          <ScrollList
            testID="tc-timeline-list"
            isEmpty={() => ui().recentTimeline.length === 0}
            emptyText="No timeline entries matching filter"
          >
            <Stack gap={3}>
              <Each of={ui().recentTimeline} key={(entry) => entry.id}>
                {(entry) => (
                  <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                    {`[${entry().kind.toUpperCase()} ${Math.round(entry().time)}ms] ${entry().label} · ${entry().source} · ${entry().status ?? "observed"}`}
                  </Text>
                )}
              </Each>
            </Stack>
          </ScrollList>
        </View>
      </View>

      {/* Right Dockable Inspector (5 original Tiny Camp tabs) */}
      <If when={inspectorOpen()}>
        <DockPanel
          testID="tc-inspector"
          title="Tiny Camp Inspector"
          subtitle={`Selected: ${ui().selectedActorId?.replace("gas.actor.sandbox.", "") ?? ui().selectedEntityId ?? "none"}`}
          position={dockPosition}
          onTogglePosition={() => dockPosition.set(dockPosition() === "right" ? "bottom" : "right")}
          onClose={() => inspectorOpen.set(false)}
        >
          <Tabs
            testID="tc-inspector-tabs"
            items={INSPECTOR_TABS}
            activeId={() => ui().inspectorTab}
            onSelect={(id) => props.session.setInspectorTab(id as TinyCampInspectorTab)}
          />

          <If when={ui().inspectorTab === "actor"}>
            <ScrollList testID="tc-actor-scroll">
              <Stack gap={8}>
                <Panel title="Camp Objects">
                  <Stack gap={4}>
                    <Each of={campObjects()} key={(e) => String(e.id)}>
                      {(entity) => (
                        <Button
                          testID={`tc-select-entity-${String(entity().id)}`}
                          size="sm"
                          variant={ui().selectedEntityId === entity().id ? "primary" : "ghost"}
                          label={`${entity().label ?? entity().objectId ?? String(entity().id)} · ${entity().role ?? "object"}`}
                          onPress={() => props.session.selectEntity(entity().id, entity().actorId)}
                        />
                      )}
                    </Each>
                  </Stack>
                </Panel>

                <Panel title="GAS Actors">
                  <Stack direction="row" wrap gap={4}>
                    <Each of={ui().snapshot.gasActors} key={(a) => a.actor.actorId}>
                      {(actor) => (
                        <Button
                          testID={`tc-select-actor-${actor().actor.actorId}`}
                          size="sm"
                          variant={
                            ui().selectedActorId === actor().actor.actorId ? "primary" : "secondary"
                          }
                          label={`${actor().actor.actorId.replace("gas.actor.sandbox.", "")} (${Math.round(actor().attributes.current.health ?? 0)}hp)`}
                          onPress={() => {
                            if (actor().actor.entityId !== undefined) {
                              props.session.selectEntity(
                                actor().actor.entityId!,
                                actor().actor.actorId
                              );
                            }
                          }}
                        />
                      )}
                    </Each>
                  </Stack>
                </Panel>

                <Panel title="Entity Link & Camera">
                  <Stack gap={4}>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`Object: ${selectedEntity()?.label ?? selectedEntity()?.objectId ?? "unbound"} (${selectedEntity()?.role ?? "unknown"})`}
                    </Text>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`Entity: ${String(selectedEntity()?.id ?? "unbound")} · Render: ${selectedEntity()?.renderObjectId ?? "pending"}`}
                    </Text>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`Pos: ${(selectedEntity()?.x ?? 0).toFixed(1)}, ${(selectedEntity()?.y ?? 0).toFixed(1)} · Vel: ${(selectedEntity()?.vx ?? 0).toFixed(2)}, ${(selectedEntity()?.vy ?? 0).toFixed(2)}`}
                    </Text>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`GAS Tags: ${selectedActor()?.tags.values.join(", ") || "none"}`}
                    </Text>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`GAS Effects: ${
                        selectedActor()
                          ?.effects.active.map((e) => e.effectId)
                          .join(", ") || "none"
                      }`}
                    </Text>
                    <Stack direction="row" wrap gap={6}>
                      <Button
                        testID="tc-follow-selected"
                        size="sm"
                        variant={ui().followedEntityId !== undefined ? "primary" : "secondary"}
                        label={
                          ui().followedEntityId !== undefined ? "Free Camera" : "Follow Selected"
                        }
                        onPress={() => {
                          if (ui().followedEntityId !== undefined) {
                            props.session.freeCamera();
                          } else if (selectedEntity()) {
                            props.session.followEntity(selectedEntity()!.id);
                          }
                        }}
                      />
                      <Button
                        testID="tc-clear-selection"
                        size="sm"
                        variant="ghost"
                        label="Clear"
                        onPress={() => props.session.clearSelection()}
                      />
                    </Stack>
                  </Stack>
                </Panel>
              </Stack>
            </ScrollList>
          </If>

          <If when={ui().inspectorTab === "runtime"}>
            <ScrollList testID="tc-runtime-scroll">
              <Panel title="Module Flow">
                <Stack gap={5}>
                  <Each of={ui().snapshot.moduleSummary} key={(m) => m.id}>
                    {(mod) => (
                      <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                        {`${mod().id} [${mod().status}] — ${mod().detail}`}
                      </Text>
                    )}
                  </Each>
                </Stack>
              </Panel>
            </ScrollList>
          </If>

          <If when={ui().inspectorTab === "content"}>
            <ScrollList testID="tc-content-scroll">
              <Stack gap={8}>
                <Stack direction="row" wrap gap={6}>
                  <Metric label="Packs" value={() => String(ui().snapshot.contentSummary.packs)} />
                  <Metric label="Types" value={() => String(ui().snapshot.contentSummary.types)} />
                  <Metric
                    label="Docs"
                    value={() => String(ui().snapshot.contentSummary.documents)}
                  />
                  <Metric
                    label="Assets"
                    value={() =>
                      `${ui().snapshot.contentSummary.assetsLoaded}/${ui().snapshot.contentSummary.assetsFailed}`
                    }
                  />
                </Stack>
                <Panel title="Recent Data Documents">
                  <Stack gap={4}>
                    <Each of={ui().dataDocuments} key={(d) => `${d.type}:${d.id}`}>
                      {(doc) => (
                        <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                          {`${doc().type}:${doc().id} (${doc().tags.join(" · ") || "untagged"})`}
                        </Text>
                      )}
                    </Each>
                  </Stack>
                </Panel>
              </Stack>
            </ScrollList>
          </If>

          <If when={ui().inspectorTab === "rules"}>
            <ScrollList testID="tc-rules-scroll">
              <Stack gap={8}>
                <Stack direction="row" wrap gap={6}>
                  <Metric label="Rules" value={() => String(ui().snapshot.tcaRuleCount)} />
                  <Metric label="TCA Traces" value={() => String(ui().snapshot.tcaTraces.length)} />
                  <Metric label="GAS Traces" value={() => String(ui().snapshot.gasTraces.length)} />
                </Stack>
                <Panel title="Recent TCA Traces">
                  <Stack gap={4}>
                    <Each
                      of={ui().snapshot.tcaTraces.slice().reverse().slice(0, 8)}
                      key={(t) => `${t.ruleId}-${t.timestamp}-${t.eventType}`}
                    >
                      {(tr) => (
                        <Text style={{ color: theme.colors.textSecondary, fontSize: 10 }}>
                          {`${tr().ruleId} [${tr().status.toUpperCase()}] ${tr().eventType} · ${tr().actions.length} actions`}
                        </Text>
                      )}
                    </Each>
                  </Stack>
                </Panel>
              </Stack>
            </ScrollList>
          </If>

          <If when={ui().inspectorTab === "host"}>
            <ScrollList testID="tc-host-scroll">
              <Stack gap={8}>
                <Panel title="Local Save">
                  <Stack gap={6}>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`Slot: tiny-camp.local · Backend: ${ui().saveStoreKind}`}
                    </Text>
                    <Text
                      testID="tc-save-status"
                      style={{ color: theme.colors.success, fontSize: 11 }}
                    >
                      {ui().saveStatus}
                    </Text>
                    <Stack direction="row" gap={6}>
                      <Button
                        testID="tc-save-btn"
                        size="sm"
                        variant="primary"
                        label="Save"
                        onPress={() => void props.session.save()}
                      />
                      <Button
                        testID="tc-load-btn"
                        size="sm"
                        variant="secondary"
                        label="Load"
                        onPress={() => void props.session.load()}
                      />
                    </Stack>
                    <TextField
                      testID="tc-chinese-note-input"
                      label="营地中文备注 (Chinese Input)"
                      uiRuntime={props.uiRuntime}
                      value={campNote}
                      onChange={(v: string) => campNote.set(v)}
                      placeholder="输入中文营地备注..."
                    />
                    <Button
                      testID="tc-save-note-btn"
                      size="sm"
                      variant="secondary"
                      label="记录备注到简报"
                      onPress={() => savedCampNote.set(campNote())}
                    />
                  </Stack>
                </Panel>

                <Panel title="App Host & DevTools">
                  <Stack gap={4}>
                    <Text style={{ color: theme.colors.textSecondary, fontSize: 11 }}>
                      {`DevTools: ${props.devtoolsSummary().sources} sources · ${props.devtoolsSummary().panels} panels · ${props.devtoolsSummary().traces} traces`}
                    </Text>
                    <Each of={ui().hostServices} key={(s) => s.id}>
                      {(svc) => (
                        <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>
                          {`${svc().id} [${svc().phase}] deps=${svc().depCount}`}
                        </Text>
                      )}
                    </Each>
                  </Stack>
                </Panel>
              </Stack>
            </ScrollList>
          </If>
        </DockPanel>
      </If>

      {/* Objective Briefing Modal */}
      <Modal
        testID="tc-briefing-modal"
        open={briefingOpen}
        title={`${ui().snapshot.objective.label} · Briefing`}
        uiRuntime={props.uiRuntime}
        onClose={() => briefingOpen.set(false)}
      >
        <Stack gap={8}>
          <Text style={{ color: theme.colors.textSecondary, fontSize: 12 }}>
            {ui().snapshot.objective.detail}
          </Text>
          <Text style={{ color: theme.colors.textPrimary, fontSize: 12 }}>
            {`Progress: ${Math.round(ui().snapshot.objective.progress)}% · Status: ${ui().snapshot.objective.status}`}
          </Text>
          <Text testID="tc-briefing-note-echo" style={{ color: theme.colors.accent, fontSize: 12 }}>
            {`营地备注: ${savedCampNote() || campNote() || "尚无备注"}`}
          </Text>
        </Stack>
      </Modal>
    </View>
  );
}
