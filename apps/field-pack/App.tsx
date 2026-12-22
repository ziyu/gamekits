import {
  Canvas,
  Each,
  Text,
  View,
  cleanup,
  computed,
  signal,
  type PointerEvent,
  type PressBinding,
  type ViewRef
} from "@gamekits/ui-kit";
import { AlertDialog, Button } from "@gamekits/ui-kit/controls";
import { createUiRuntime, type UiRuntime } from "@gamekits/ui-core";
import { drawItem, drawMap, drawSlot, ink } from "./art";
import { applyCommand, stockPack, type Item, type PackCommand } from "./items";
import { PackActions } from "./PackActions";

const columns = 3;
const directions: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -columns,
  ArrowDown: columns
};
const keys = [...Object.keys(directions), "m", "escape"];
const titleStyle = { color: ink.text, fontWeight: "700" } as const;

type SlotProps = {
  item(): Item;
  selected(): boolean;
  carried(): boolean;
  press: PressBinding;
  bind(ref: ViewRef): void;
  focus(): void;
  onNavigate(key: string): void;
  drop(dx: number, dy: number): void;
  blocked(): boolean;
};
function Slot(props: SlotProps) {
  let width = 1,
    height = 1;
  let gesture: { id: number; x: number; y: number } | undefined;
  const end = (event: PointerEvent) => {
    const start = gesture;
    gesture = undefined;
    if (!start || start.id !== event.identifier || props.blocked()) return;
    // The captured location is relative to the pressed tile on both hosts.
    if (Math.hypot(event.locationX - start.x, event.locationY - start.y) < 6) return;
    props.drop(Math.floor(event.locationX / width), Math.floor(event.locationY / height));
  };
  cleanup(() => {
    gesture = undefined;
  });
  return (
    <View
      {...props.press}
      ref={(ref) => {
        props.press.ref(ref);
        props.bind(ref);
      }}
      onFocus={props.focus}
      onBlur={() => {
        gesture = undefined;
      }}
      captureKeys={keys}
      onKeyDown={(e) => {
        if (!e.repeat && !props.blocked()) props.onNavigate(e.key);
      }}
      onLayout={({ bounds }) => {
        width = Math.max(1, bounds.size.width);
        height = Math.max(1, bounds.size.height);
      }}
      onTouchStart={(e) => {
        if (!props.blocked()) gesture = { id: e.identifier, x: e.locationX, y: e.locationY };
      }}
      onTouchEnd={end}
      onTouchCancel={() => {
        gesture = undefined;
      }}
      style={{ height: 110, position: "relative" }}
      focusVisibleStyle={{ borderWidth: 2, borderColor: ink.text }}
    >
      <Canvas
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        draw={(pen, size) => drawSlot(pen, size, props.item(), props.selected(), props.carried())}
      />
      <View style={{ position: "absolute", top: 10, right: 12 }}>
        <Text style={{ color: ink.text, fontSize: 12 }}>{`×${props.item().quantity}`}</Text>
      </View>
      <View style={{ position: "absolute", left: 12, right: 12, bottom: 11 }}>
        <Text numberOfLines={1} style={{ ...titleStyle, fontSize: 14 }}>
          {props.item().name}
        </Text>
      </View>
    </View>
  );
}

export default function FieldPack(props: { uiRuntime?: UiRuntime } = {}) {
  const ui = props.uiRuntime ?? createUiRuntime();
  const items = signal<readonly Item[]>(stockPack()),
    selected = signal("tonic"),
    carried = signal<string | null>(null),
    confirm = signal(false);
  const current = computed(() => items().find((item) => item.id === selected()));
  const refs = new Map<string, ViewRef>();
  const notice = signal("Pack ready");
  ui.setFocus({ scope: "ui", target: "pack" });
  const blocked = () => confirm() || ui.focus().scope !== "ui";
  function dispatch(command: PackCommand) {
    if (command.type === "use" ? !confirm() : blocked()) return;
    const next = applyCommand(items(), command);
    if (next === items()) return;
    ui.dispatch({ type: `pack.${command.type}`, payload: command, source: "field-pack" });
    items.set(next);
    if (!next.some((item) => item.id === selected())) selected.set(next[0]?.id ?? "");
    if (!next.some((item) => item.id === carried())) carried.set(null);
    notice.set(
      command.type === "move"
        ? `Moved ${next.find((item) => item.id === command.source)!.name}`
        : command.type === "sort"
          ? "Sorted by name"
          : command.type === "rest"
            ? "Rested one turn"
            : "Supply used"
    );
  }
  function move(source: string, target: string) {
    carried.set(null);
    dispatch({ type: "move", source, target });
    selected.set(source);
    refs.get(source)?.focus();
  }
  function key(id: string, key: string) {
    if (key === "Escape") {
      carried.set(null);
      return;
    }
    if (key.toLowerCase() === "m") {
      const source = carried();
      if (source) move(source, id);
      else carried.set(id);
      return;
    }
    const delta = directions[key];
    if (delta === undefined) return;
    const index = items().findIndex((item) => item.id === id),
      next = items()[index + delta];
    if (
      !next ||
      (Math.abs(delta) === 1 &&
        Math.floor(index / columns) !== Math.floor((index + delta) / columns))
    )
      return;
    selected.set(next.id);
    refs.get(next.id)?.focus();
  }
  cleanup(() => {
    refs.clear();
    carried.set(null);
    ui.clear();
  });
  return (
    <View
      testID="pack"
      style={{ flex: 1, position: "relative", backgroundColor: ink.canvas, padding: 26, gap: 18 }}
    >
      <Canvas
        style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
        draw={drawMap}
      />
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View style={{ gap: 4 }}>
          <Text style={{ color: ink.gold, fontSize: 13 }}>ALDER PASS EXPEDITION</Text>
          <Text style={{ ...titleStyle, fontSize: 37 }}>Field pack</Text>
        </View>
        <View style={{ flexDirection: "row", gap: 8 }}>
          <PackActions
            actions={[
              {
                id: "rest",
                label: "Rest one turn",
                disabled: !items().some((item) => item.cooldown > 0)
              },
              { id: "sort", label: "Sort by name", visible: items().length > 1 }
            ]}
            dispatch={dispatch}
          />
        </View>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 20 }}>
        <View style={{ flex: 2, minWidth: 0, gap: 10 }}>
          <Text
            style={{ color: ink.soft, fontSize: 14 }}
          >{`Supplies  /  ${items().length} stacks`}</Text>
          <View style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
            <Each of={items()} key={(item) => item.id}>
              {(item, index) => {
                const id = item().id;
                cleanup(() => refs.delete(id));
                return (
                  <Button
                    label={item().name}
                    testID={`slot-${id}`}
                    active={() => selected() === id}
                    onPress={() => selected.set(id)}
                    renderRoot={(press) => (
                      <Slot
                        item={item}
                        press={press}
                        selected={() => selected() === id}
                        carried={() => carried() === id}
                        bind={(ref) => {
                          refs.set(id, ref);
                        }}
                        focus={() => selected.set(id)}
                        blocked={blocked}
                        onNavigate={(value) => key(id, value)}
                        drop={(dx, dy) => {
                          const at = index(),
                            col = (at % columns) + dx;
                          const target =
                            col >= 0 && col < columns ? items()[at + dy * columns + dx] : undefined;
                          if (target) move(id, target.id);
                        }}
                      />
                    )}
                  />
                );
              }}
            </Each>
          </View>
          <Text style={{ color: ink.soft, fontSize: 13 }}>
            Drag a supply onto another to swap. Use arrows to browse, M to pick up or place, Esc to
            cancel.
          </Text>
        </View>
        <View
          style={{
            flex: 1,
            minWidth: 180,
            padding: 18,
            gap: 12,
            backgroundColor: ink.panel,
            borderColor: "#405750",
            borderWidth: 1
          }}
        >
          <Text style={{ color: ink.gold, fontSize: 12 }}>ITEM NOTES</Text>
          <Canvas
            style={{ height: 94 }}
            draw={(pen, size) => {
              const item = current();
              if (!item) return;
              pen.save();
              pen.translate(size.width / 2, size.height / 2);
              pen.scale(1.7, 1.7);
              drawItem(pen, item);
              pen.restore();
            }}
          />
          <Text testID="inspected" style={{ ...titleStyle, fontSize: 24 }}>
            {current()?.name ?? "Empty pack"}
          </Text>
          <Text style={{ color: ink.gold, fontSize: 14 }}>{current()?.grade ?? ""}</Text>
          <Text style={{ color: ink.soft, fontSize: 14 }}>
            {current()?.note ?? "All supplies have been used."}
          </Text>
          <Text testID="cooldown" style={{ color: ink.text, fontSize: 13 }}>
            {current()?.cooldown ? `Ready in ${current()!.cooldown} turns` : "Ready"}
          </Text>
          <Button
            testID="use"
            label="Use supply"
            disabled={() => !current() || !!current()?.cooldown}
            onPress={() => {
              carried.set(null);
              confirm.set(true);
            }}
          />
        </View>
      </View>
      <Text testID="activity" style={{ color: ink.gold, fontSize: 14 }}>
        {carried() ? `Carrying ${items().find((i) => i.id === carried())?.name}` : notice()}
      </Text>
      <AlertDialog
        testID="use-dialog"
        open={confirm}
        uiRuntime={ui}
        title="Use supply?"
        message={`Consume one ${current()?.name ?? "supply"}.`}
        confirmLabel="Use one"
        cancelLabel="Keep"
        onClose={() => confirm.set(false)}
        onConfirm={() => dispatch({ type: "use", id: selected() })}
      />
    </View>
  );
}
