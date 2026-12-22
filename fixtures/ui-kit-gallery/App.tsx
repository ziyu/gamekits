import { If, Each, Canvas, computed, signal, Text, View, type ScrollRef } from "@gamekits/ui-kit";
import {
  Accordion,
  AlertDialog,
  Avatar,
  Badge,
  Banner,
  Breadcrumb,
  Button,
  ButtonGroup,
  Card,
  Checkbox,
  Collapsible,
  ComboBox,
  ContextMenu,
  Divider,
  Drawer,
  DropdownMenu,
  EmptyState,
  GAMEKITS_DARK_THEME,
  GAMEKITS_LIGHT_THEME,
  Grid,
  Heading,
  IconButton,
  KeyValue,
  ListItem,
  Metric,
  Modal,
  NumberField,
  Pagination,
  Panel,
  Popover,
  ProgressBar,
  Radio,
  RadioGroup,
  RangeSlider,
  ScrollArea,
  ScrollList,
  SegmentedControl,
  Select,
  Skeleton,
  Slider,
  Spacer,
  Spinner,
  SplitPane,
  Stack,
  StatusBar,
  Switch,
  Table,
  Tabs,
  Tag,
  TextArea,
  TextField,
  ThemeProvider,
  Toast,
  Toolbar,
  Tooltip,
  Tree,
  createToastQueue,
  useTheme,
  type Choice,
  type MenuEntry,
  type StatusTone,
  type ToastQueue
} from "@gamekits/ui-kit/controls";

const sections = [
  { id: "controls", label: "Controls" },
  { id: "data", label: "Collections" },
  { id: "feedback", label: "Feedback" }
];
const modes = [
  { id: "local", label: "Local" },
  { id: "legacy", label: "Legacy", disabled: true },
  { id: "cloud", label: "Cloud" }
];
const actions: MenuEntry[] = [
  { id: "copy", label: "Copy name", shortcut: "mod+shift+c" },
  { id: "pause", label: "Pause", disabled: true },
  { id: "line", separator: true },
  { id: "remove", label: "Remove", danger: true }
];
const records = [
  { id: "alpha", name: "Forest", count: 32 },
  { id: "beta", name: "Harbor", count: 18 },
  { id: "gamma", name: "Desert", count: 67 },
  { id: "delta", name: "Summit", count: 4 }
];

export default function App() {
  const light = signal(false);
  return (
    <ThemeProvider value={light() ? GAMEKITS_LIGHT_THEME : GAMEKITS_DARK_THEME}>
      <Gallery toggle={() => light.update((v) => !v)} />
    </ThemeProvider>
  );
}
function Gallery(props: { toggle: () => void }) {
  const t = useTheme();
  const page = signal("controls");
  const events = signal("Ready");
  const queue = createToastQueue();
  let scroll: ScrollRef | undefined;
  return (
    <View testID="gallery" style={{ flex: 1, backgroundColor: t.colors.bgCanvas }}>
      <Toolbar
        label="Gallery actions"
        style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 12, flexWrap: "wrap" }}
      >
        <Heading level={1}>GameKits</Heading>
        <Divider vertical />
        <Heading level={3}>UI gallery</Heading>
        <Spacer />
        <Tabs
          testID="section"
          label="Gallery pages"
          items={sections}
          activeId={page}
          onSelect={(id) => {
            page.set(id);
            scroll?.scrollTo({ y: 0, animated: false });
          }}
        />
        <Divider vertical />
        <Button
          testID="theme"
          label={t.name === "gamekits-dark" ? "Light theme" : "Dark theme"}
          onPress={props.toggle}
        />
      </Toolbar>
      <Divider />
      <ScrollArea
        ref={(ref) => {
          scroll = ref;
        }}
        testID="gallery-scroll"
        contentStyle={{ padding: 24, gap: 16 }}
      >
        <If when={page() === "controls"}>
          <Controls queue={queue} report={events.set} />
        </If>
        <If when={page() === "data"}>
          <Collections report={events.set} />
        </If>
        <If when={page() === "feedback"}>
          <Feedback queue={queue} report={events.set} />
        </If>
      </ScrollArea>
      <StatusBar label="Activity" style={{ paddingHorizontal: 24 }}>
        <Badge label="NSH" tone="accent" />
        <Text testID="activity" style={{ fontSize: t.fontSize.sm, color: t.colors.textPrimary }}>
          {events()}
        </Text>
        <Spacer />
        <Text
          testID="theme-name"
          style={{ color: t.colors.textSecondary, fontSize: t.fontSize.sm }}
        >
          {t.name}
        </Text>
        <Button label="Top" size="sm" variant="ghost" onPress={() => scroll?.scrollTo({ y: 0 })} />
      </StatusBar>
      <Toast queue={queue} limit={2} />
    </View>
  );
}

type DemoProps = { queue: ToastQueue; report: (message: string) => void };
function Controls(props: DemoProps) {
  const t = useTheme();
  const name = signal("");
  const note = signal("");
  const token = signal("");
  const count = signal<number | null>(4);
  const mode = signal("local");
  const engine = signal("local");
  const selected = signal(false);
  const mixed = signal(true);
  const live = signal(true);
  const quality = signal(64);
  const range = signal<[number, number]>([12, 52]);
  const save = () => {
    props.report(`Saved ${name() || "untitled"}`);
    props.queue.push({ tone: "success", message: "Settings saved" });
  };
  const targetRow = (item: Choice) => (
    <Stack direction="row" align="center">
      <Text style={{ color: t.colors.textPrimary }}>{item.label}</Text>
      <Badge label={item.disabled ? "Offline" : item.id === "local" ? "Device" : "Remote"} />
    </Stack>
  );
  return (
    <Stack gap={16}>
      <Heading level={1}>Workspace settings</Heading>
      <Grid columns="repeat(auto-fit, minmax(296px, 1fr))" gap={16}>
        <Panel title="Identity" subtitle="Text and number fields">
          <TextField
            testID="name"
            label="Project name"
            placeholder="Enter a name"
            value={name}
            onChange={name.set}
            clearable
            prefix="#"
            suffix=".kit"
            helper="Letters and numbers"
            error={name().includes("!") ? "Remove the exclamation mark" : ""}
          />
          <TextField
            label="Access key"
            placeholder="Private key"
            value={token}
            password
            onChange={token.set}
          />
          <TextArea
            label="Notes"
            placeholder="Add a short description"
            value={note}
            onChange={note.set}
          />
          <KeyValue label="Workers" value={String(count() ?? "—")} />
          <NumberField
            testID="workers"
            label="Workers"
            min={1}
            max={16}
            value={count}
            onChange={count.set}
          />
          <TextField label="Owner" disabled value="Studio" onChange={props.report} />
          <Divider />
          <ButtonGroup label="Project actions">
            <Button label="Save" variant="primary" testID="save" onPress={save} />
            <Button
              label="Reset"
              onPress={() => {
                name.set("");
                note.set("");
                token.set("");
                count.set(4);
              }}
            />
            <Tooltip label="Restore default name" delay={250}>
              <IconButton
                testID="restore-name"
                icon={
                  <Canvas
                    style={{ width: 18, height: 18 }}
                    draw={(ctx) => {
                      ctx.strokeStyle = t.colors.textPrimary;
                      ctx.lineWidth = 2;
                      ctx.beginPath();
                      ctx.arc(9, 9, 6, -Math.PI * 0.72, Math.PI * 1.05);
                      ctx.stroke();
                      ctx.beginPath();
                      ctx.moveTo(2, 3);
                      ctx.lineTo(2, 8);
                      ctx.lineTo(7, 8);
                      ctx.stroke();
                    }}
                  />
                }
                accessibilityLabel="Restore name"
                onPress={() => name.set("Untitled")}
              />
            </Tooltip>
          </ButtonGroup>
        </Panel>
        <Panel title="Deployment" subtitle="Choose an available target">
          <SegmentedControl label="Environment" items={modes} value={mode} onChange={mode.set} />
          <KeyValue label="Selected" value={mode} />
          <RadioGroup
            testID="mode"
            label="Run mode"
            items={modes}
            value={mode}
            onChange={(v) => {
              mode.set(v);
              props.report(`Mode ${v}`);
            }}
          />
          <Select
            testID="target"
            label="Target"
            items={modes}
            renderItem={targetRow}
            value={engine}
            onChange={(v) => {
              engine.set(v);
              props.report(`Target ${v}`);
            }}
          />
          <ComboBox
            testID="search"
            label="Search targets"
            items={modes}
            renderItem={targetRow}
            value={engine}
            onChange={engine.set}
            emptyText="No matching targets"
          />
          <Select
            label="No targets available"
            items={[]}
            value={null}
            onChange={props.report}
            emptyText="No targets"
          />
          <Divider />
          <Checkbox
            testID="all"
            label="Build all scenes"
            indeterminate={mixed}
            checked={selected}
            onChange={(v) => {
              mixed.set(false);
              selected.set(v);
              props.report(v ? "All scenes" : "No scenes");
            }}
          />
          <Checkbox
            label="Offline only"
            disabled
            checked={false}
            onChange={(v) => selected.set(v)}
          />
          <Switch label="Live preview" testID="live" checked={live} onChange={live.set} />
          <Radio label="Default preset" checked={true} disabled onChange={(v) => live.set(v)} />
        </Panel>
        <Stack gap={16}>
          <Panel title="Render budget" subtitle="Drag a thumb or use the arrow keys">
            <Slider
              testID="quality"
              label="Quality"
              min={0}
              max={100}
              step={2}
              value={quality}
              disabled={() => !live()}
              onChange={quality.set}
              formatValue={(v) => `${v}%`}
            />
            <RangeSlider
              label="Frame range"
              min={0}
              max={120}
              step={2}
              value={range}
              onChange={range.set}
            />
            <ProgressBar label="Quality" value={quality} />
            <Grid columns={2}>
              <Metric label="Frames" value={() => String(range()[1] - range()[0])} />
              <Metric label="Quality" value={() => `${quality()}%`} />
            </Grid>
          </Panel>
          <Card>
            <Heading level={3}>Action states</Heading>
            <Button variant="primary" size="lg" block label="Build project" icon="▶" onPress={save}>
              <Text style={{ color: t.colors.accentText, fontWeight: "700" }}>Build project</Text>
              <Badge label={() => `${quality()}% quality`} />
            </Button>
            <ButtonGroup label="Build status">
              <Button label="Building" testID="busy" loading onPress={save} />
              <Button label="Disabled" testID="disabled" disabled onPress={save} />
              <Button
                label="Stop"
                size="sm"
                variant="danger"
                onPress={() => props.report("Stopped")}
              />
            </ButtonGroup>
            <Text
              testID="name-preview"
              numberOfLines={1}
              style={{ fontSize: t.fontSize.sm, color: t.colors.textSecondary }}
            >{`Preview ${name() || "untitled"}.kit`}</Text>
          </Card>
        </Stack>
      </Grid>
    </Stack>
  );
}
function Collections(props: Pick<DemoProps, "report">) {
  const selected = signal("alpha");
  const page = signal(1);
  const expanded = signal(["levels"]);
  const accordion = signal<string | null>("general");
  const tag = signal(true);
  const width = signal(250);
  const rows = computed(() => records.slice((page() - 1) * 2, page() * 2));
  return (
    <Stack gap={16}>
      <Breadcrumb
        items={[
          { id: "studio", label: "Studio" },
          { id: "scenes", label: "Scenes" }
        ]}
        onSelect={props.report}
      />
      <SplitPane
        first={
          <Panel title="Explorer">
            <Tree
              testID="tree"
              label="Files"
              items={[
                {
                  id: "levels",
                  label: "Levels",
                  children: records.map((r) => ({ id: r.id, label: r.name }))
                },
                { id: "assets", label: "Assets", disabled: true }
              ]}
              expanded={expanded}
              onExpandedChange={expanded.set}
              selected={selected}
              onSelect={selected.set}
            />
          </Panel>
        }
        label="Explorer width"
        size={width}
        min={160}
        max={400}
        onChange={width.set}
        style={{ height: 260 }}
      >
        <Panel title="Scenes" actions={<Badge label={selected} tone="accent" />}>
          <Table
            testID="scenes"
            label="Scene list"
            columns={[
              { id: "name", label: "Scene", value: (r) => r.name, sortable: true },
              {
                id: "objects",
                label: "Objects",
                value: (r) => r.count,
                renderCell: (row) => (
                  <Stack direction="row" justify="flex-end">
                    <Badge
                      label={() => `${row().count} in scene`}
                      tone={row().count > 30 ? "warning" : "success"}
                    />
                  </Stack>
                ),
                align: "right",
                sortable: true
              }
            ]}
            rows={rows()}
            rowKey={(r) => r.id}
            selected={selected}
            onSelect={(r) => {
              selected.set(r.id);
              props.report(`Selected ${r.name}`);
            }}
            zebra
          />
          <Pagination page={page} totalPages={2} onChange={page.set} />
        </Panel>
      </SplitPane>
      <Grid columns="repeat(auto-fit, minmax(260px, 1fr))" gap={16}>
        <Panel title="Team">
          <ScrollList testID="team-list" style={{ height: 140, flexGrow: 0, flexShrink: 0 }}>
            <Each of={records} key={(r) => r.id}>
              {(r) => (
                <ListItem
                  leading={<Avatar name={r().name} />}
                  label={r().name}
                  description={`${r().count} objects`}
                  selected={selected() === r().id}
                  onPress={() => {
                    selected.set(r().id);
                    props.report(`Selected ${r().name}`);
                  }}
                />
              )}
            </Each>
          </ScrollList>
        </Panel>
        <Panel title="Inspector">
          <Accordion
            value={accordion}
            onChange={accordion.set}
            items={[
              {
                id: "general",
                label: "General",
                render: () => <KeyValue label="ID" value={selected} />
              },
              { id: "tags", label: "Labels", render: () => <Tag label="Draft" tone="warning" /> }
            ]}
          />
          <Collapsible title="Advanced">
            <Button label="Restore label" onPress={() => tag.set(true)} />
          </Collapsible>
          <If when={tag()}>
            <Tag label="Preview" tone="accent" onRemove={() => tag.set(false)} />
          </If>
        </Panel>
        <Panel title="Uploads">
          <EmptyState title="No uploads" description="Saved builds will appear here." />
          <Table
            rows={[]}
            rowKey={String}
            label="Jobs"
            columns={[{ id: "job", label: "Job", value: String }]}
            emptyText="No pending jobs"
          />
        </Panel>
      </Grid>
      <ScrollArea horizontal style={{ height: 52, flex: 0 }} contentStyle={{ gap: 8 }}>
        <Each of={records}>
          {(item) => <Metric label={item().name} value={`${item().count} objects`} />}
        </Each>
      </ScrollArea>
    </Stack>
  );
}
function Feedback(props: DemoProps) {
  const dialog = signal("");
  const close = () => dialog.set("");
  const tones: StatusTone[] = ["info", "success", "warning", "error"];
  const action = (id: string) => props.report(`Action ${id}`);
  return (
    <Stack gap={16}>
      <Heading level={1}>Feedback and overlays</Heading>
      <Grid columns="repeat(auto-fit, minmax(310px, 1fr))" gap={16}>
        <Panel title="Overlays">
          <Button label="Open modal" testID="open-modal" onPress={() => dialog.set("modal")} />
          <Button
            label="Confirm removal"
            testID="open-alert"
            variant="danger"
            onPress={() => dialog.set("alert")}
          />
          <Button label="Open drawer" testID="open-drawer" onPress={() => dialog.set("drawer")} />
          <Popover label="Show details" testID="details">
            <KeyValue label="Version" value="1.2" />
          </Popover>
          <DropdownMenu label="Actions" items={actions} testID="actions" onSelect={action} />
          <ContextMenu
            label="Right-click for actions"
            items={[{ id: "inspect", label: "Inspect" }]}
            onSelect={action}
          />
        </Panel>
        <Panel title="Notifications">
          <Each of={tones}>
            {(tone) => <Banner tone={tone()} message={`${tone()} notification`} />}
          </Each>
          <ButtonGroup label="Send toast">
            <Each of={tones}>
              {(tone) => (
                <Button
                  label={tone()}
                  size="sm"
                  testID={`notify-${tone()}`}
                  onPress={() => props.queue.push({ message: `New ${tone()}`, tone: tone() })}
                />
              )}
            </Each>
          </ButtonGroup>
        </Panel>
        <Panel title="Progress">
          <Spinner />
          <ProgressBar label="Completed" value={76} />
          <ProgressBar label="Pending" />
          <Divider />
          <Skeleton height={40} />
          <Skeleton width={160} />
          <Skeleton width={100} />
        </Panel>
      </Grid>
      <Modal
        title="Build report"
        testID="report"
        open={dialog() === "modal"}
        onClose={close}
        renderHeader={(dismiss) => (
          <Stack direction="row" align="center">
            <Heading level={2}>Build report</Heading>
            <Badge label="Passed" tone="success" />
            <Spacer />
            <IconButton
              icon="×"
              accessibilityLabel="Dismiss report"
              testID="dismiss-report"
              onPress={dismiss}
            />
          </Stack>
        )}
      >
        <KeyValue label="Warnings" value={0} />
        <Button label="Done" testID="done" onPress={close} />
      </Modal>
      <AlertDialog
        title="Remove build?"
        message="This removes the selected local build."
        testID="alert"
        danger
        open={dialog() === "alert"}
        onClose={close}
        onConfirm={() => props.report("Removed")}
      />
      <Drawer title="Inspector" testID="drawer" open={dialog() === "drawer"} onClose={close}>
        <Badge label="Ready" tone="success" />
      </Drawer>
    </Stack>
  );
}
