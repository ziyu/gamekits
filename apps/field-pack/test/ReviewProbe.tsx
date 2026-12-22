import { cleanup, Each, If, signal, Text, View } from "@gamekits/ui-kit";
import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { FocusWindow } from "../../../packages/nsh-ui/src/focus-targets";
import { Button, Modal, Table } from "@gamekits/ui-kit/controls";
import { createUiRuntime } from "@gamekits/ui-core";
import FieldPack from "../App";
import { PackActions, type PackAction } from "../PackActions";

mount(() => (
  <Window id="main" defaultSize={{ width: 1000, height: 720 }}>
    <FocusWindow>
      <ReviewProbe />
    </FocusWindow>
  </Window>
));

function ReviewProbe() {
  const ui = createUiRuntime();
  const page = signal("menu"),
    a = signal(false),
    b = signal(false),
    step = signal(0),
    actions = signal<readonly PackAction[]>([
      { id: "rest", label: "Rest" },
      { id: "sort", label: "Sort" }
    ]);
  const state = signal(ui.snapshot());
  cleanup(ui.subscribe(() => state.set(ui.snapshot())));
  const changes = [
    () =>
      actions.set([
        { id: "rest", label: "Waiting", disabled: true },
        { id: "sort", label: "Sort", visible: false }
      ]),
    () => actions.set([{ id: "rest", label: "Resume" }]),
    () => actions.set([])
  ];
  const rows = ["Z", "A", "B"];
  return (
    <View style={{ flex: 1 }}>
      <If when={page() === "menu"}>
        <Each of={["moves", "actions", "dialogs", "table", "custom"]}>
          {(which) => <Button label={which()} testID={which()} onPress={() => page.set(which())} />}
        </Each>
      </If>
      <If when={page() === "moves"}>
        <FieldPack uiRuntime={ui} />
      </If>
      <If when={page() === "actions"}>
        <View>
          <PackActions actions={actions()} dispatch={(cmd) => ui.dispatch({ type: cmd.type })} />
          <Button
            testID="next"
            label="Next"
            onPress={() => {
              changes[step()]?.();
              step.update((n) => n + 1);
            }}
          />
        </View>
      </If>
      <If when={page() === "dialogs"}>
        <View>
          <Button testID="launcher" label="Open A" onPress={() => a.set(true)} />
          <If when={a()}>
            <Modal open title="Dialog A" uiRuntime={ui} onClose={() => a.set(false)}>
              <Button testID="open-b" label="Open B" onPress={() => b.set(true)} />
            </Modal>
          </If>
          <Modal open={b} title="Dialog B" uiRuntime={ui} onClose={() => b.set(false)}>
            <Button testID="remove-a" label="Remove A" onPress={() => a.set(false)} />
          </Modal>
        </View>
      </If>
      <If when={page() === "table" || page() === "custom"}>
        <Table
          testID="supplies"
          label="Supplies"
          rows={rows}
          rowKey={(row) => row}
          columns={[{ id: "name", label: "Name", value: (row) => row, sortable: true }]}
          {...(page() === "custom"
            ? { renderRow: (row: () => string) => <Text>{row()}</Text> }
            : {})}
        />
      </If>
      <Text>{`Scope ${state().focus.scope}`}</Text>
      <Text>{`Commands ${state()
        .commands.map((command) => command.type)
        .join(",")}`}</Text>
    </View>
  );
}
