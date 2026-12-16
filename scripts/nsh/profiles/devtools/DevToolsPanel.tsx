import { Clipboard, computed, signal, Text, type Accessor } from "nsh";
import {
  createDevToolsPanelProjection,
  createDevToolsPerformanceProjection,
  type DevToolsPanelDefinition,
  type DevToolsRuntime,
  type DevToolsSnapshot
} from "@gamekits/devtools";
import { Button, Metric, Panel, Stack, TextField, useNshTheme } from "@gamekits/nsh-ui";

const PAGE_SIZE = 24;

type Inspection = { label: string; value: unknown };

export function DevToolsPanel(props: {
  panel: Accessor<DevToolsPanelDefinition>;
  snapshot: Accessor<DevToolsSnapshot>;
  runtime: DevToolsRuntime;
  refresh: () => void;
}) {
  const theme = useNshTheme();
  const filter = signal("");
  const page = signal(0);
  const selection = signal<(() => Inspection) | undefined>(undefined);
  const path = signal<string[]>([]);
  const result = signal("");
  const running = signal<string | undefined>(undefined);
  const model = computed(() => createDevToolsPanelProjection(props.snapshot(), props.panel()));
  const perf = computed(() => createDevToolsPerformanceProjection(props.snapshot()));
  const matches = (value: string) => value.toLowerCase().includes(filter().trim().toLowerCase());
  const sources = computed(() =>
    model().sources.filter((row) => matches(`${row.label} ${row.id} ${row.kind}`))
  );
  const traces = computed(() =>
    model()
      .traces.filter((row) =>
        matches(`${row.label} ${row.source} ${row.severity} ${row.status ?? ""}`)
      )
      .reverse()
  );
  const diagnostics = computed(() =>
    model()
      .diagnostics.filter((row) => matches(`${row.message} ${row.type} ${row.source}`))
      .reverse()
  );
  const inspected = () => selection()?.();
  const inspectedValue = () =>
    path().reduce<unknown>((value, key) => entriesOf(value)[key], inspected()?.value);
  const entries = computed(() => Object.entries(entriesOf(inspectedValue())));
  const inspect = (read: () => Inspection) => {
    path.set([]);
    page.set(0);
    result.set("");
    selection.set(read);
  };
  const drill = (key: string) => {
    path.set([...path(), key]);
    page.set(0);
  };
  const run = async (id: string) => {
    if (running()) return;
    running.set(id);
    try {
      await props.runtime.executeCommand(id);
      result.set(`${id} completed`);
    } catch (error) {
      result.set(`${id} failed: ${String(error)}`);
    } finally {
      running.set(undefined);
      props.refresh();
    }
  };
  const copy = async () => {
    try {
      const json = JSON.stringify(inspectedValue(), null, 2) ?? "null";
      const outcome = await Clipboard.writeText(json);
      if (outcome === "failed") throw Error("The host refused the clipboard write");
      result.set(outcome === "requested" ? "Copy requested" : "Copied JSON");
    } catch (error) {
      result.set(`Copy failed: ${String(error)}`);
    }
  };

  return (
    <Stack gap={8}>
      <If when={result()}>
        <Text style={{ color: theme.colors.textPrimary }}>{result()}</Text>
      </If>
      <If when={selection()}>
        <Panel title={inspected()?.label ?? "Details"} subtitle={path().join(" / ")}>
          <Stack direction="row" wrap>
            <Button
              label="Back to panel"
              size="sm"
              onPress={() => {
                selection.set(undefined);
                result.set("");
              }}
            />
            <If when={path().length > 0}>
              <Button
                label="Up"
                size="sm"
                onPress={() => {
                  path.set(path().slice(0, -1));
                  page.set(0);
                }}
              />
            </If>
            <Button
              label="Copy JSON"
              size="sm"
              testID="devtools-nsh-copy"
              onPress={() => void copy()}
            />
          </Stack>
          <If
            when={entries().length > 0}
            else={
              <Text style={{ color: theme.colors.textPrimary }}>{display(inspectedValue())}</Text>
            }
          >
            <Each
              of={entries().slice(page() * PAGE_SIZE, (page() + 1) * PAGE_SIZE)}
              key={([key]) => key}
            >
              {(entry) => (
                <Button
                  label={`${entry()[0]} · ${display(entry()[1])}`}
                  size="sm"
                  onPress={() => drill(entry()[0])}
                />
              )}
            </Each>
            <If when={entries().length > PAGE_SIZE}>
              <Stack direction="row" wrap>
                <Button
                  label="Previous"
                  size="sm"
                  disabled={() => page() === 0}
                  onPress={() => page.set(page() - 1)}
                />
                <Button
                  label="Next"
                  size="sm"
                  disabled={() => (page() + 1) * PAGE_SIZE >= entries().length}
                  onPress={() => page.set(page() + 1)}
                />
              </Stack>
            </If>
          </If>
        </Panel>
      </If>
      <If when={!selection() && props.panel().id === "gamekits.devtools.commands"}>
        <Panel title="Registered Commands">
          <Each of={props.snapshot().commands} key={(row) => row.id}>
            {(row) => (
              <Button
                label={row().label}
                testID={`devtools-cmd-${row().id}`}
                disabled={() => running() !== undefined}
                onPress={() => void run(row().id)}
              />
            )}
          </Each>
        </Panel>
      </If>
      <If when={!selection() && props.panel().id !== "gamekits.devtools.commands"}>
        <TextField
          label="Filter sources and activity"
          testID="devtools-nsh-filter"
          value={filter}
          onChange={filter.set}
        />
        <If when={props.panel().id === "devtools.performance"}>
          <Panel title="Performance Snapshot">
            <Stack direction="row" wrap>
              <Metric
                label="Latest Delta"
                value={() => `${perf().latestFrame?.deltaMs.toFixed(1) ?? "—"} ms`}
              />
              <Metric label="Live Spans" value={() => String(perf().liveSpans.length)} />
              <Metric label="Over Budget" value={() => String(perf().overBudgetSpans.length)} />
            </Stack>
            <Button
              label="Frame Window"
              size="sm"
              onPress={() =>
                inspect(() => ({
                  label: "Frame Window",
                  value: props.snapshot().profilerFrames.slice(-60)
                }))
              }
            />
            <Button
              label="Runtime Hot Spots"
              size="sm"
              onPress={() =>
                inspect(() => ({ label: "Runtime Hot Spots", value: perf().liveHotSpots }))
              }
            />
            <Button
              label="Lifecycle Spans"
              size="sm"
              onPress={() =>
                inspect(() => ({ label: "Lifecycle Spans", value: perf().lifecycleSpans }))
              }
            />
            <Button
              label="Over Budget Spans"
              size="sm"
              onPress={() =>
                inspect(() => ({ label: "Over Budget Spans", value: perf().overBudgetSpans }))
              }
            />
          </Panel>
        </If>
        <Panel title={`Sources · ${sources().length}`}>
          <If when={sources().length === 0}>
            <Text style={{ color: theme.colors.textMuted }}>No matching sources</Text>
          </If>
          <Each of={sources()} key={(row) => row.id}>
            {(row) => (
              <Button
                label={row().label}
                accessibilityLabel={`${row().label} (${row().kind})`}
                size="sm"
                testID={`devtools-source-${row().id}`}
                onPress={() => {
                  const source = row();
                  inspect(() => {
                    const current = props
                      .snapshot()
                      .sourceSnapshots?.find(({ id }) => id === source.id);
                    return { label: source.label, value: current?.error ?? current?.snapshot };
                  });
                }}
              />
            )}
          </Each>
        </Panel>
        <Panel title={`Traces · ${traces().length}`}>
          <Button
            label="Inspect filtered traces"
            size="sm"
            onPress={() => inspect(() => ({ label: "Traces", value: traces() }))}
          />
          <Each of={traces().slice(0, 12)} key={(row) => row.id}>
            {(row) => (
              <Button
                label={`${row().label} · ${row().status ?? row().severity}`}
                size="sm"
                onPress={() => {
                  const entry = row();
                  inspect(() => ({ label: entry.label, value: entry }));
                }}
              />
            )}
          </Each>
        </Panel>
        <Panel title={`Diagnostics · ${diagnostics().length}`}>
          <Button
            label="Inspect filtered diagnostics"
            size="sm"
            onPress={() => inspect(() => ({ label: "Diagnostics", value: diagnostics() }))}
          />
          <Each of={diagnostics().slice(0, 12)} key={(row) => row.id}>
            {(row) => (
              <Button
                label={`${row().severity} · ${row().type}`}
                size="sm"
                onPress={() => {
                  const entry = row();
                  inspect(() => ({ label: entry.type, value: entry }));
                }}
              />
            )}
          </Each>
        </Panel>
      </If>
    </Stack>
  );
}

function entriesOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function display(value: unknown): string {
  if (Array.isArray(value)) return `${value.length} items`;
  if (value !== null && typeof value === "object") return `${Object.keys(value).length} fields`;
  return String(value ?? "—");
}
