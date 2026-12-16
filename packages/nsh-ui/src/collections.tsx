import {
  cleanup,
  computed,
  Image,
  signal,
  Text,
  View,
  type ImageProps,
  type JSX,
  type StyleProp,
  type ViewRef,
  type ViewStyle
} from "nsh";
import { Pagination as NativePagination, Tree as NativeTree, type TreeItem } from "nsh/base";
import type {
  Choice,
  TableColumn as ColumnContract,
  TableProps as TableContract,
  TreeNode,
  UiValue
} from "@gamekits/ui-kit/contract";
import { Collapsible, type BadgeTone } from "./primitives";
import { IconButton } from "./buttons";
import { readValue, toneColors } from "./values";
import { useNshTheme } from "./theme";

export type EmptyStateProps = { title: string; description?: string; children?: JSX.Element };
export function EmptyState(props: EmptyStateProps) {
  const t = useNshTheme();
  return (
    <View style={{ padding: t.space.lg, alignItems: "center", gap: t.space.sm }}>
      <Text style={{ fontWeight: "600", fontSize: t.fontSize.md, color: t.colors.textSecondary }}>
        {props.title}
      </Text>
      <If when={props.description}>
        <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.sm }}>
          {props.description}
        </Text>
      </If>
      {props.children}
    </View>
  );
}
export type TableColumn<Row> = ColumnContract<Row, JSX.Element>;
export type TableProps<Row> = TableContract<Row, JSX.Element>;
export function Table<Row>(props: TableProps<Row>) {
  const t = useNshTheme();
  const sort = signal<{ id: string; direction: number } | null>(null);
  const rows = computed(() => {
    const order = sort();
    const column = order && props.columns.find((c) => c.id === order.id && c.sortable);
    if (!column || !order) return props.rows;
    return [...props.rows].sort((a, b) => {
      const left = column.value(a),
        right = column.value(b);
      return order.direction * (left < right ? -1 : left > right ? 1 : 0);
    });
  });
  const current = computed(() => readValue(props.selected ?? null));
  const active = computed(
    () =>
      rows().find((row) => props.rowKey(row) === current() && !props.disabled?.(row)) ??
      rows().find((row) => !props.disabled?.(row))
  );
  const refs = new Map<string, ViewRef>();
  function navigate(key: string) {
    const list = rows();
    const step = key === "ArrowUp" || key === "End" ? -1 : 1;
    let index =
      key === "Home"
        ? 0
        : key === "End"
          ? list.length - 1
          : list.findIndex((row) => row === active()) + step;
    while (index >= 0 && index < list.length) {
      const row = list[index]!;
      if (!props.disabled?.(row)) {
        props.onSelect?.(row);
        const view = refs.get(props.rowKey(row));
        view?.focus();
        view?.reveal({ vertical: "nearest" });
        return;
      }
      index += step;
    }
  }
  return (
    <View
      role={props.onSelect ? "grid" : "table"}
      accessibilityLabel={props.label}
      testID={props.testID ?? ""}
      style={{
        borderRadius: t.radius.sm,
        borderWidth: 1,
        borderColor: t.colors.borderSubtle,
        overflow: "hidden"
      }}
    >
      <View role="row" style={{ flexDirection: "row", backgroundColor: t.colors.bgRail }}>
        <Each of={props.columns} key={(c) => c.id}>
          {(column) => (
            <View
              role="columnheader"
              accessibilityLabel={column().label}
              focusable={!!column().sortable}
              style={{
                ...(column().width ? { width: column().width! } : { flex: 1 }),
                padding: t.space.sm
              }}
              focusVisibleStyle={{ borderColor: t.colors.borderFocus, borderWidth: 1 }}
              {...(column().sortable
                ? {
                    onPress: () =>
                      sort.update((s) => ({
                        id: column().id,
                        direction: s?.id === column().id ? -s.direction : 1
                      }))
                  }
                : {})}
            >
              <Text
                style={{
                  numberOfLines: 1,
                  fontSize: t.fontSize.sm,
                  fontWeight: "600",
                  color: t.colors.textSecondary,
                  textAlign: column().align ?? "left"
                }}
              >
                {column().label}
                {sort()?.id === column().id ? (sort()?.direction === 1 ? " ↑" : " ↓") : ""}
              </Text>
            </View>
          )}
        </Each>
      </View>
      <If when={!rows().length}>
        <EmptyState title={props.emptyText ?? "No rows"} />
      </If>
      <Each of={rows()} key={props.rowKey}>
        {(row, index) => {
          const id = props.rowKey(row());
          cleanup(() => {
            refs.delete(id);
          });
          const selected = () => current() === id;
          const disabled = () => Boolean(props.disabled?.(row()));
          return (
            <View
              ref={(ref) => {
                refs.set(id, ref);
              }}
              role="row"
              testID={`${props.testID ?? "row"}-${id}`}
              focusable={!!props.onSelect && row() === active()}
              disabled={disabled()}
              accessibilityState={{ selected: selected(), disabled: disabled() }}
              {...(props.onSelect
                ? {
                    onPress: () => {
                      if (!disabled()) props.onSelect?.(row());
                    }
                  }
                : {})}
              captureKeys={["ArrowDown", "ArrowUp", "Home", "End"]}
              onKeyDown={({ key }) => {
                if (["ArrowDown", "ArrowUp", "Home", "End"].includes(key)) navigate(key);
              }}
              style={{
                flexDirection: "row",
                borderWidth: 1,
                borderColor: "transparent",
                backgroundColor: selected()
                  ? t.colors.accentMuted
                  : props.zebra && index() % 2
                    ? t.colors.bgSurfaceRaised
                    : t.colors.bgSurface
              }}
              focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
              disabledStyle={{ opacity: t.disabledOpacity }}
            >
              <Each of={props.columns} key={(c) => c.id}>
                {(column) => {
                  const render = column().renderCell;
                  return render ? (
                    <View
                      role="cell"
                      style={{
                        ...(column().width ? { width: column().width! } : { flex: 1 }),
                        padding: t.space.sm
                      }}
                    >
                      {render(row)}
                    </View>
                  ) : (
                    <Text
                      role="cell"
                      style={{
                        numberOfLines: 1,
                        ...(column().width ? { width: column().width! } : { flex: 1 }),
                        textAlign: column().align ?? "left",
                        padding: t.space.sm,
                        color: t.colors.textPrimary,
                        fontSize: t.fontSize.sm
                      }}
                    >
                      {String(column().value(row()))}
                    </Text>
                  );
                }}
              </Each>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
export type PaginationProps = {
  page: UiValue<number>;
  totalPages: number;
  onChange: (page: number) => void;
  label?: string;
  disabled?: boolean;
  testID?: string;
};
export function Pagination(props: PaginationProps) {
  const t = useNshTheme();
  return (
    <NativePagination
      testID={props.testID ?? ""}
      page={readValue(props.page)}
      totalPages={props.totalPages}
      disabled={!!props.disabled}
      accessibilityLabel={props.label ?? "Pages"}
      onChange={({ page }) => props.onChange(page)}
      style={{ flexDirection: "row", gap: t.space.xs }}
      itemStyle={{
        color: t.colors.textPrimary,
        fontSize: t.fontSize.sm,
        padding: t.space.sm,
        borderRadius: t.radius.sm
      }}
      itemClass="selected:bg-sky-500/25 disabled:opacity-40 focus-visible:border-2 focus-visible:border-sky-500"
    />
  );
}
export type TreeProps = {
  items: readonly TreeNode[];
  label: string;
  expanded: UiValue<string[]>;
  selected: UiValue<string | null>;
  onSelect: (id: string) => void;
  onExpandedChange: (ids: string[]) => void;
  onAction?: (id: string) => void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  emptyText?: string;
  disabled?: boolean;
};
function treeItem(node: TreeNode): TreeItem {
  return {
    id: node.id,
    label: node.label,
    disabled: !!node.disabled,
    ...(node.children ? { children: node.children.map(treeItem) } : {})
  };
}
export function Tree(props: TreeProps) {
  const t = useNshTheme();
  const items = computed(() => props.items.map(treeItem));
  return (
    <NativeTree
      testID={props.testID ?? ""}
      accessibilityLabel={props.label}
      items={items()}
      expanded={readValue(props.expanded)}
      selected={readValue(props.selected)}
      reveal
      disabled={!!props.disabled}
      onSelectedChange={(e) => props.onSelect(e.selected)}
      onExpandedChange={(e) => props.onExpandedChange(e.expanded)}
      onAction={(e) => props.onAction?.(e.id)}
      style={[
        { height: 180, backgroundColor: t.colors.bgCanvas, borderRadius: t.radius.sm },
        props.style
      ]}
      itemStyle={{ padding: t.space.sm, fontSize: t.fontSize.sm, color: t.colors.textPrimary }}
      itemClass="selected:bg-sky-500/25 disabled:opacity-40 focus-visible:border focus-visible:border-sky-500"
      empty={<EmptyState title={props.emptyText ?? "No items"} />}
    />
  );
}
export type AccordionProps = {
  items: readonly (Choice & { render: () => JSX.Element })[];
  value: UiValue<string | null>;
  onChange: (id: string | null) => void;
};
export function Accordion(props: AccordionProps) {
  const t = useNshTheme();
  return (
    <View style={{ gap: t.space.xs }}>
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <Collapsible
            title={item().label}
            disabled={!!item().disabled}
            open={readValue(props.value) === item().id}
            onChange={(open) => props.onChange(open ? item().id : null)}
          >
            {item().render()}
          </Collapsible>
        )}
      </Each>
    </View>
  );
}
export type ListItemProps = {
  label: string;
  description?: string;
  leading?: JSX.Element;
  trailing?: JSX.Element;
  onPress?: () => void;
  disabled?: boolean;
  selected?: boolean;
};
export function ListItem(props: ListItemProps) {
  const t = useNshTheme();
  return (
    <View
      role={props.onPress ? "button" : "group"}
      accessibilityLabel={props.label}
      disabled={!!props.disabled}
      focusable={!!props.onPress && !props.disabled}
      accessibilityState={{ selected: !!props.selected, disabled: !!props.disabled }}
      {...(props.onPress ? { onPress: props.onPress } : {})}
      style={{
        flexDirection: "row",
        padding: t.space.sm,
        alignItems: "center",
        gap: t.space.sm,
        borderWidth: 1,
        borderColor: "transparent",
        borderRadius: t.radius.sm,
        backgroundColor: props.selected ? t.colors.accentMuted : t.colors.bgSurfaceRaised
      }}
      disabledStyle={{ opacity: t.disabledOpacity }}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
    >
      {props.leading}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ numberOfLines: 1, color: t.colors.textPrimary, fontSize: t.fontSize.md }}>
          {props.label}
        </Text>
        <If when={props.description}>
          <Text style={{ numberOfLines: 2, fontSize: t.fontSize.sm, color: t.colors.textMuted }}>
            {props.description}
          </Text>
        </If>
      </View>
      {props.trailing}
    </View>
  );
}
export type KeyValueProps = { label: string; value: UiValue<string | number> };
export function KeyValue(props: KeyValueProps) {
  const t = useNshTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", gap: t.space.sm }}>
      <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.sm }}>{props.label}</Text>
      <Text
        style={{
          numberOfLines: 1,
          flexShrink: 1,
          color: t.colors.textPrimary,
          fontSize: t.fontSize.sm,
          fontVariant: ["tabular-nums"]
        }}
      >
        {String(readValue(props.value))}
      </Text>
    </View>
  );
}
export type TagProps = { label: string; tone?: BadgeTone; onRemove?: () => void };
export function Tag(props: TagProps) {
  const t = useNshTheme();
  const colors = computed(() => toneColors(t, props.tone ?? "neutral"));
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: t.space.sm,
        minHeight: t.controlHeight.sm,
        gap: 4,
        borderRadius: t.radius.sm,
        backgroundColor: colors().backgroundColor
      }}
    >
      <Text style={{ color: colors().color, fontSize: t.fontSize.sm }}>{props.label}</Text>
      <If when={props.onRemove}>
        <IconButton
          size="sm"
          accessibilityLabel={`Remove ${props.label}`}
          variant="ghost"
          icon="×"
          onPress={() => props.onRemove?.()}
        />
      </If>
    </View>
  );
}
export type AvatarProps = { name: string; source?: ImageProps["src"]; size?: number };
export function Avatar(props: AvatarProps) {
  const t = useNshTheme();
  return (
    <View
      role="image"
      accessibilityLabel={props.name}
      style={{
        width: props.size ?? 32,
        height: props.size ?? 32,
        borderRadius: t.radius.pill,
        backgroundColor: t.colors.accentMuted,
        justifyContent: "center",
        alignItems: "center",
        overflow: "hidden"
      }}
    >
      <If
        when={props.source}
        else={
          <Text
            style={{ color: t.colors.accentForeground, fontWeight: "700", fontSize: t.fontSize.sm }}
          >
            {props.name
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .map((word) => word[0])
              .join("")
              .toUpperCase()}
          </Text>
        }
      >
        {(source) => <Image src={source()} style={{ width: "100%", height: "100%" }} />}
      </If>
    </View>
  );
}
export type BreadcrumbProps = {
  items: readonly Choice[];
  onSelect: (id: string) => void;
  label?: string;
};
export function Breadcrumb(props: BreadcrumbProps) {
  const t = useNshTheme();
  return (
    <View
      role="navigation"
      accessibilityLabel={props.label ?? "Breadcrumb"}
      style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item, index) => {
          const current = () => index() === props.items.length - 1;
          return (
            <View style={{ flexDirection: "row", gap: t.space.sm, alignItems: "center" }}>
              <If when={index() > 0}>
                <Text style={{ color: t.colors.textMuted }}>/</Text>
              </If>
              <View
                role={current() ? "text" : "link"}
                accessibilityLabel={item().label}
                accessibilityState={{ current: current() ? "page" : false }}
                disabled={!!item().disabled}
                focusable={!current() && !item().disabled}
                onPress={() => {
                  if (!current() && !item().disabled) props.onSelect(item().id);
                }}
                focusVisibleStyle={{ borderColor: t.colors.borderFocus, borderWidth: 1 }}
                disabledStyle={{ opacity: t.disabledOpacity }}
              >
                <Text
                  style={{
                    color: current() ? t.colors.textPrimary : t.colors.accentForeground,
                    fontSize: t.fontSize.sm
                  }}
                >
                  {item().label}
                </Text>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}
