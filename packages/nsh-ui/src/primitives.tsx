import { signal, Text, View, type JSX, type StyleProp, type ViewStyle } from "nsh";
import type { UiValue } from "@gamekits/ui-kit/contract";
import { Button } from "./buttons";
import { readValue, toneColors } from "./values";
import { useNshTheme } from "./theme";

export type StackProps = {
  direction?: "row" | "column";
  gap?: number;
  align?: "flex-start" | "center" | "flex-end" | "stretch";
  justify?: ViewStyle["justifyContent"];
  wrap?: boolean;
  padding?: number;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
};

export function Stack(props: StackProps): JSX.Element {
  const theme = useNshTheme();
  return (
    <View
      style={[
        {
          display: "flex",
          flexDirection: props.direction ?? "column",
          gap: props.gap ?? theme.space.sm,
          ...(props.align ? { alignItems: props.align } : {}),
          ...(props.justify ? { justifyContent: props.justify } : {}),
          ...(props.wrap ? { flexWrap: "wrap" } : {}),
          ...(props.padding !== undefined ? { padding: props.padding } : {})
        },
        props.style
      ]}
    >
      {props.children}
    </View>
  );
}

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

export function Badge(props: {
  label: string | (() => string);
  tone?: BadgeTone;
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  const colors = () => toneColors(theme, props.tone ?? "neutral");
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      style={{
        paddingVertical: 2,
        paddingHorizontal: 7,
        backgroundColor: colors().backgroundColor,
        borderRadius: theme.radius.pill,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle
      }}
    >
      <Text style={{ color: colors().color, fontSize: theme.fontSize.xs, fontWeight: "600" }}>
        {readValue(props.label)}
      </Text>
    </View>
  );
}

export function Metric(props: {
  label: string;
  value: string | (() => string);
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  const val = () => (typeof props.value === "function" ? props.value() : props.value);
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      style={{
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: theme.radius.sm,
        backgroundColor: theme.colors.bgSurfaceRaised,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
        gap: 2
      }}
    >
      <Text style={{ color: theme.colors.textMuted, fontSize: theme.fontSize.xs }}>
        {props.label}
      </Text>
      <Text
        style={{
          color: theme.colors.textPrimary,
          fontSize: theme.fontSize.sm,
          fontWeight: "600",
          fontVariant: ["tabular-nums"]
        }}
      >
        {val()}
      </Text>
    </View>
  );
}

export function Panel(props: {
  title?: string;
  subtitle?: string;
  actions?: JSX.Element;
  header?: JSX.Element;
  footer?: JSX.Element;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      role="region"
      {...(props.title ? { accessibilityLabel: props.title } : {})}
      style={[
        {
          backgroundColor: theme.colors.bgSurface,
          borderWidth: 1,
          borderColor: theme.colors.borderSubtle,
          borderRadius: theme.radius.md,
          padding: theme.space.md,
          gap: theme.space.sm
        },
        props.style
      ]}
    >
      {props.title || props.subtitle || "header" in props || "actions" in props ? (
        <View
          style={{
            display: "flex",
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8
          }}
        >
          {"header" in props ? (
            props.header
          ) : props.title || props.subtitle ? (
            <View style={{ gap: 2, flex: 1 }}>
              <Text
                style={{
                  color: theme.colors.textPrimary,
                  fontSize: theme.fontSize.md,
                  fontWeight: "700"
                }}
              >
                {props.title}
              </Text>
              {props.subtitle ? (
                <Text style={{ color: theme.colors.textMuted, fontSize: theme.fontSize.xs }}>
                  {props.subtitle}
                </Text>
              ) : null}
            </View>
          ) : null}
          {props.actions}
        </View>
      ) : null}
      {props.children}
      {props.footer}
    </View>
  );
}

export function Collapsible(props: {
  title: string;
  defaultOpen?: boolean;
  open?: UiValue<boolean>;
  onChange?: (open: boolean) => void;
  disabled?: boolean;
  testID?: string;
  children?: JSX.Element;
}): JSX.Element {
  const theme = useNshTheme();
  const local = signal(Boolean(props.defaultOpen));
  const open = () => (props.open === undefined ? local() : readValue(props.open));
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      style={{
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
        borderRadius: theme.radius.sm,
        backgroundColor: theme.colors.bgSurfaceRaised,
        overflow: "hidden"
      }}
    >
      <View
        focusable={!props.disabled}
        disabled={Boolean(props.disabled)}
        focusVisibleStyle={{ borderWidth: 2, borderColor: theme.colors.borderFocus }}
        disabledStyle={{ opacity: theme.disabledOpacity }}
        role="button"
        accessibilityLabel={props.title}
        accessibilityState={{ expanded: open(), disabled: Boolean(props.disabled) }}
        onPress={() => {
          if (props.disabled) return;
          const next = !open();
          if (props.open === undefined) local.set(next);
          props.onChange?.(next);
        }}
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingVertical: 7,
          paddingHorizontal: 10
        }}
      >
        <Text
          style={{
            color: theme.colors.textPrimary,
            fontSize: theme.fontSize.sm,
            fontWeight: "600"
          }}
        >
          {props.title}
        </Text>
        <Text style={{ color: theme.colors.textMuted, fontSize: theme.fontSize.xs }}>
          {open() ? "▾" : "▸"}
        </Text>
      </View>
      <If when={open()}>
        <View style={{ padding: 10, borderTopWidth: 1, borderColor: theme.colors.borderSubtle }}>
          {props.children}
        </View>
      </If>
    </View>
  );
}

export type DockPosition = "right" | "bottom";

export function DockPanel(props: {
  title: string;
  subtitle?: string;
  position: DockPosition | (() => DockPosition);
  onTogglePosition?: () => void;
  onClose?: () => void;
  headerExtra?: JSX.Element;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
}): JSX.Element {
  const theme = useNshTheme();
  const pos = () => (typeof props.position === "function" ? props.position() : props.position);
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      role="region"
      style={[
        {
          backgroundColor: theme.colors.bgSurface,
          borderColor: theme.colors.borderStrong,
          borderLeftWidth: pos() === "right" ? 1 : 0,
          borderTopWidth: pos() === "bottom" ? 1 : 0,
          width: pos() === "right" ? 276 : "100%",
          height: pos() === "bottom" ? 220 : "100%",
          flexShrink: 0,
          display: "flex",
          flexDirection: "column"
        },
        props.style
      ]}
    >
      <View
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          paddingVertical: 8,
          paddingHorizontal: 10,
          borderBottomWidth: 1,
          borderColor: theme.colors.borderSubtle,
          backgroundColor: theme.colors.bgRail,
          gap: 6
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text
            style={{
              color: theme.colors.textPrimary,
              fontSize: theme.fontSize.sm,
              fontWeight: "700"
            }}
          >
            {props.title}
          </Text>
          {props.subtitle ? (
            <Text style={{ color: theme.colors.textMuted, fontSize: theme.fontSize.xs }}>
              {props.subtitle}
            </Text>
          ) : null}
        </View>
        <View
          style={{
            display: "flex",
            flexDirection: "row",
            gap: 4,
            alignItems: "center",
            flexShrink: 0
          }}
        >
          {props.headerExtra}
          {props.onTogglePosition ? (
            <Button
              size="sm"
              variant="ghost"
              label={pos() === "right" ? "Bottom" : "Right"}
              {...(props.testID ? { testID: `${props.testID}-dock-toggle` } : {})}
              onPress={props.onTogglePosition}
            />
          ) : null}
          {props.onClose ? (
            <Button
              size="sm"
              variant="ghost"
              label="×"
              accessibilityLabel={`Close ${props.title}`}
              {...(props.testID ? { testID: `${props.testID}-close` } : {})}
              onPress={props.onClose}
            />
          ) : null}
        </View>
      </View>
      <View
        style={{
          flex: 1,
          minHeight: 0,
          padding: 10,
          paddingBottom: 42,
          gap: 8,
          overflow: "hidden"
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

export type BadgeProps = Parameters<typeof Badge>[0];
export type MetricProps = Parameters<typeof Metric>[0];
export type PanelProps = Parameters<typeof Panel>[0];
export type CollapsibleProps = Parameters<typeof Collapsible>[0];
export type DockPanelProps = Parameters<typeof DockPanel>[0];
