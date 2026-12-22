/** @jsxImportSource @gamekits/ui-kit */
import { createTableBehavior } from "@gamekits/ui-kit/behavior";
import type { TableColumn, TableProps } from "@gamekits/ui-kit/controls";
import { Button as Action } from "@gamekits/ui-kit/controls";
export { PackActions } from "../PackActions";

// A DOM consumer with its own nodes, keyed reconciliation and event lifetime.
type Row = { id: string; name: string };
const column: TableColumn<Row> = {
  id: "name",
  label: "Name",
  sortable: true,
  value: (item) => item.name,
  renderCell: (row) => row().name
};
export function mountCollection(container: HTMLElement, initial: readonly Row[]) {
  let rows = initial;
  const handles = new Map<string, HTMLButtonElement>();
  function release(button: HTMLButtonElement) {
    button.onclick = button.onpointerdown = button.onkeydown = null;
    button.remove();
  }
  const props: TableProps<Row> = {
    label: "Supplies",
    get rows() {
      return rows;
    },
    rowKey: (r) => r.id,
    columns: [column],
    disabled: (r) => r.id === "locked",
    renderEmpty: () => "No supplies"
  };
  const table = createTableBehavior(props, refresh);
  function refresh() {
    const previous = document.activeElement;
    const ordered = table.rows();
    for (const [id, button] of handles)
      if (!ordered.some((row) => row.id === id)) {
        release(button);
        handles.delete(id);
      }
    if (!ordered.length) {
      container.textContent = String(props.renderEmpty?.());
      return;
    }
    if (!handles.size) container.replaceChildren();
    let cursor = container.firstChild;
    for (const row of ordered) {
      let button = handles.get(row.id);
      if (!button) {
        const id = row.id;
        const node = (
          <Action
            label={row.name}
            disabled={props.disabled?.(row) ?? false}
            onPress={() => {
              const live = rows.find((r) => r.id === id);
              if (live) table.select(live);
            }}
          />
        );
        if (!(node instanceof HTMLButtonElement)) throw Error("Expected a DOM button");
        button = node;
        handles.set(id, node);
        node.dataset.id = id;
        node.onkeydown = (event) => {
          const to = table.navigate(event.key);
          if (to) handles.get(to)?.focus();
        };
      }
      button.textContent = String(column.renderCell?.(() => row));
      button.setAttribute("aria-pressed", String(table.selected() === row.id));
      button.tabIndex = table.activeId(ordered) === row.id ? 0 : -1;
      if (button !== cursor) container.insertBefore(button, cursor);
      cursor = button.nextSibling;
    }
    if (
      previous instanceof HTMLElement &&
      container.contains(previous) &&
      document.activeElement !== previous
    )
      previous.focus();
  }
  refresh();
  return {
    sort: () => table.sortBy("name"),
    update(next: readonly Row[]) {
      rows = next;
      refresh();
    },
    dispose() {
      for (const node of handles.values()) release(node);
      handles.clear();
      container.replaceChildren();
    }
  };
}
