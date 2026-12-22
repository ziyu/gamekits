import {
  Scroll,
  Text,
  View,
  type JSX,
  type ScrollProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle
} from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import type { ThemeTokens, UiValue } from "@gamekits/ui-kit/contract";
import { NshThemeContext, useNshTheme } from "./theme";
import { readValue } from "./values";

export type ThemeProviderProps = { value: UiValue<ThemeTokens>; children?: JSX.Element };
export function ThemeProvider(props: ThemeProviderProps) {
  // Context captures its value once. Keep the provider stable while resolving tokens inside style bindings.
  const current = () => readValue(props.value);
  const tokens: ThemeTokens = {
    get name() {
      return current().name;
    },
    get colors() {
      return current().colors;
    },
    get space() {
      return current().space;
    },
    get radius() {
      return current().radius;
    },
    get fontSize() {
      return current().fontSize;
    },
    get controlHeight() {
      return current().controlHeight;
    },
    get disabledOpacity() {
      return current().disabledOpacity;
    }
  };
  return <NshThemeContext.Provider value={tokens}>{props.children}</NshThemeContext.Provider>;
}

type Container = { children?: JSX.Element; style?: StyleProp<ViewStyle>; testID?: string };
export type GridProps = Container & { columns: number | string; rows?: string; gap?: number };
export function Grid(props: GridProps) {
  const t = useNshTheme();
  return (
    <View
      testID={props.testID ?? ""}
      style={[
        {
          display: "grid",
          gridTemplateColumns:
            typeof props.columns === "number"
              ? `repeat(${props.columns}, minmax(0, 1fr))`
              : props.columns,
          gridTemplateRows: props.rows ?? "auto",
          gap: props.gap ?? t.space.sm
        },
        props.style
      ]}
    >
      {props.children}
    </View>
  );
}
export type SpacerProps = { size?: number };
export function Spacer(props: SpacerProps) {
  return (
    <View
      style={
        props.size === undefined
          ? { flex: 1 }
          : { width: props.size, height: props.size, flexShrink: 0 }
      }
    />
  );
}
export type DividerProps = { vertical?: boolean };
export function Divider(props: DividerProps) {
  const t = useNshTheme();
  return (
    <View
      style={{
        alignSelf: "stretch",
        flexShrink: 0,
        backgroundColor: t.colors.borderSubtle,
        ...(props.vertical ? { width: 1 } : { height: 1 })
      }}
    />
  );
}
export type HeadingProps = {
  level?: 1 | 2 | 3 | 4;
  children: JSX.Element;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
};
export function Heading(props: HeadingProps) {
  const t = useNshTheme();
  return (
    <Text
      role="header"
      accessibilityLevel={props.level ?? 2}
      style={[
        {
          numberOfLines: props.numberOfLines ?? 1,
          fontWeight: "700",
          color: t.colors.textPrimary,
          fontSize:
            t.fontSize[
              props.level === 1 ? "xl" : props.level === 3 ? "md" : props.level === 4 ? "sm" : "lg"
            ]
        },
        props.style
      ]}
    >
      {props.children}
    </Text>
  );
}
export type ToolbarProps = Container & { label: string };
export type StatusBarProps = Container & { label?: string };
function renderBar(props: StatusBarProps, status: boolean) {
  const t = useNshTheme();
  return (
    <View
      role={status ? "region" : "toolbar"}
      accessibilityLabel={props.label ?? "Status"}
      accessibilityLiveRegion={status ? "polite" : "none"}
      testID={props.testID ?? ""}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.sm,
          paddingHorizontal: t.space.md,
          paddingVertical: status ? t.space.xs : t.space.sm,
          backgroundColor: t.colors.bgRail
        },
        props.style
      ]}
    >
      {props.children}
    </View>
  );
}
export function Toolbar(props: ToolbarProps) {
  return renderBar(props, false);
}
export function StatusBar(props: StatusBarProps) {
  return renderBar(props, true);
}
export type CardProps = Container & { onPress?: () => void; label?: string };
export function Card(props: CardProps) {
  const t = useNshTheme();
  return (
    <View
      testID={props.testID ?? ""}
      {...(props.onPress
        ? { role: "button" as const, focusable: true, onPress: props.onPress }
        : {})}
      {...(props.label ? { accessibilityLabel: props.label } : {})}
      style={[
        {
          padding: t.space.md,
          gap: t.space.sm,
          borderWidth: 1,
          borderRadius: t.radius.md,
          borderColor: t.colors.borderSubtle,
          backgroundColor: t.colors.bgSurface
        },
        props.style
      ]}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
    >
      {props.children}
    </View>
  );
}
export type ScrollAreaProps = Pick<
  ScrollProps,
  | "children"
  | "ref"
  | "testID"
  | "style"
  | "contentStyle"
  | "horizontal"
  | "scrollbar"
  | "contentOffset"
  | "onScroll"
  | "onScrollEnd"
  | "onScrollDragStart"
  | "onScrollDragEnd"
  | "onWheel"
  | "scrollEventThrottle"
  | "accessibilityLabel"
>;
export type ScrollListProps = ScrollAreaProps & { isEmpty?: UiValue<boolean>; emptyText?: string };
export function ScrollArea(props: ScrollAreaProps) {
  return renderScroll(props, false);
}
export function ScrollList(props: ScrollListProps) {
  return renderScroll(props, true);
}
const scrollAttributes: ProxyHandler<ScrollListProps> = {
  ownKeys: (p) =>
    Object.keys(p).filter(
      (k) =>
        k !== "children" &&
        k !== "isEmpty" &&
        k !== "emptyText" &&
        k !== "style" &&
        k !== "contentStyle"
    )
};
function renderScroll(props: ScrollListProps, list: boolean) {
  const t = useNshTheme();
  return (
    <Scroll
      {...new Proxy(props, scrollAttributes)}
      style={[{ flexGrow: 1, flexShrink: 1, minWidth: 0, minHeight: 0 }, props.style]}
      contentStyle={[
        {
          flexDirection: props.horizontal ? "row" : "column",
          ...(list ? { gap: 6, paddingBottom: t.space.sm } : {})
        },
        props.contentStyle
      ]}
    >
      <If when={list && readValue(props.isEmpty ?? false)} else={props.children}>
        <Text
          style={{
            padding: t.space.md,
            textAlign: "center",
            color: t.colors.textMuted,
            fontSize: t.fontSize.sm
          }}
        >
          {props.emptyText ?? "No items"}
        </Text>
      </If>
    </Scroll>
  );
}

export type SplitPaneProps = {
  size: UiValue<number>;
  onChange: (size: number) => void;
  min?: number;
  max?: number;
  vertical?: boolean;
  label: string;
  first: JSX.Element;
  children: JSX.Element;
  style?: StyleProp<ViewStyle>;
};
export function SplitPane(props: SplitPaneProps) {
  const t = useNshTheme();
  return (
    <ResizablePanelGroup
      axis={props.vertical ? "vertical" : "horizontal"}
      handleAccessibilityLabel={props.label}
      handleStyle={{
        backgroundColor: t.colors.borderStrong,
        width: props.vertical ? "100%" : 2,
        height: props.vertical ? 2 : "100%"
      }}
      style={[{ minWidth: 0, minHeight: 0 }, props.style]}
    >
      <ResizablePanel
        size={readValue(props.size)}
        fixed
        minSize={props.min ?? 48}
        maxSize={props.max ?? null}
        onResize={({ size }) => props.onChange(size)}
      >
        {props.first}
      </ResizablePanel>
      <ResizablePanel>{props.children}</ResizablePanel>
    </ResizablePanelGroup>
  );
}
