import type { TableColumn, UiValue } from "./contract";

export function readValue<T>(value: UiValue<T>): T {
  return typeof value === "function" ? (value as () => T)() : value;
}

export interface PressOptions {
  label?: string;
  accessibilityLabel?: string;
  active?: UiValue<boolean>;
  disabled?: UiValue<boolean>;
  loading?: UiValue<boolean>;
  testID?: string;
  onPress(): void;
}

export interface PressBinding {
  readonly role: "button";
  readonly testID: string;
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly focusable: boolean;
  readonly accessibilityState: { busy: boolean; disabled: boolean; pressed: boolean };
  ref(node: { focus(): void }): void;
  onPressDown(): void;
  onPress(): void;
}

/** Bind these properties to the hit target, including its focus handle. */
export function createPressBehavior(options: PressOptions): PressBinding {
  let target: { focus(): void } | undefined;
  const busy = () => readValue(options.loading ?? false);
  const disabled = () => busy() || readValue(options.disabled ?? false);
  return {
    role: "button" as const,
    get testID() {
      return options.testID ?? "";
    },
    get accessibilityLabel() {
      return options.accessibilityLabel ?? options.label ?? "";
    },
    get disabled() {
      return disabled();
    },
    get focusable() {
      return !disabled();
    },
    get accessibilityState() {
      return { busy: busy(), disabled: disabled(), pressed: readValue(options.active ?? false) };
    },
    ref(node: { focus(): void }) {
      target = node;
    },
    onPressDown() {
      if (!disabled()) target?.focus();
    },
    onPress() {
      if (!disabled()) options.onPress();
    }
  };
}

export interface TableOptions<Row> {
  readonly rows: readonly Row[];
  readonly columns: readonly Pick<TableColumn<Row>, "id" | "value" | "sortable">[];
  rowKey(row: Row): string;
  selected?: UiValue<string | null>;
  disabled?(row: Row): boolean;
  onSelect?(row: Row): void;
}
export type SortOrder = { id: string; direction: 1 | -1 };
export const tableNavigationKeys = ["ArrowUp", "ArrowDown", "Home", "End"] as const;

/** Local state holds IDs only. Callers can memoize rows() with their own reactive system. */
export function createTableBehavior<Row>(
  options: TableOptions<Row>,
  changed: () => void = () => {}
) {
  let order: SortOrder | null = null;
  let focusId: string | null = null;
  let localSelection: string | null = null;
  const selected = () =>
    readValue(options.selected === undefined ? localSelection : options.selected);
  function rows(): readonly Row[] {
    const sort = order;
    const column = sort && options.columns.find((c) => c.id === sort.id && c.sortable);
    if (!column || !sort) return options.rows;
    return [...options.rows].sort((a, b) => {
      const left = column.value(a),
        right = column.value(b);
      return sort.direction * (left < right ? -1 : left > right ? 1 : 0);
    });
  }
  function activeId(list: readonly Row[] = options.rows) {
    const enabled = (row: Row) => !options.disabled?.(row);
    for (const id of [focusId, selected()]) {
      if (id !== null && list.some((row) => options.rowKey(row) === id && enabled(row))) return id;
    }
    const index = list.findIndex(enabled);
    return index < 0 ? null : options.rowKey(list[index]!);
  }
  function focus(id: string) {
    if (focusId === id) return;
    focusId = id;
    changed();
  }
  function select(row: Row) {
    if (options.disabled?.(row)) return;
    focusId = localSelection = options.rowKey(row);
    options.onSelect?.(row);
    changed();
  }
  function navigate(key: string, list: readonly Row[] = rows()) {
    if (!tableNavigationKeys.some((k) => k === key)) return null;
    const step = key === "ArrowUp" || key === "End" ? -1 : 1;
    const id = activeId(list);
    let i =
      key === "Home"
        ? 0
        : key === "End"
          ? list.length - 1
          : list.findIndex((row) => options.rowKey(row) === id) + step;
    for (; i >= 0 && i < list.length; i += step) {
      const row = list[i]!;
      if (!options.disabled?.(row)) {
        select(row);
        return options.rowKey(row);
      }
    }
    return null;
  }
  function sortBy(id: string) {
    if (!options.columns.some((c) => c.id === id && c.sortable)) return;
    order = { id, direction: order?.id === id && order.direction === 1 ? -1 : 1 };
    changed();
  }
  return { rows, selected, activeId, focus, select, navigate, sortBy, order: () => order };
}
