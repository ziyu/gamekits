import { Scroll, signal, Text, View, type JSX, type StyleProp, type ViewStyle } from "nsh";
import { Dialog, Input } from "nsh/base";
import type { UiRuntime } from "@gamekits/ui-core";
import { useNshTheme } from "./theme";

export type StackProps = {
  direction?: "row" | "column";
  gap?: number;
  align?: "flex-start" | "center" | "flex-end" | "stretch";
  justify?: "flex-start" | "center" | "flex-end" | "space-between";
  wrap?: boolean;
  padding?: number;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
};

export function Stack(props: StackProps): JSX.Element {
  return (
    <View
      style={[
        {
          display: "flex",
          flexDirection: props.direction ?? "column",
          gap: props.gap ?? 8,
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

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  active?: boolean | (() => boolean);
  disabled?: boolean | (() => boolean);
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
};

export function Button(props: ButtonProps): JSX.Element {
  const theme = useNshTheme();
  const isActive = () =>
    typeof props.active === "function" ? props.active() : Boolean(props.active);
  const isDisabled = () =>
    typeof props.disabled === "function" ? props.disabled() : Boolean(props.disabled);
  const variant = () => props.variant ?? "secondary";
  const padV = props.size === "sm" ? 5 : 8;
  const padH = props.size === "sm" ? 9 : 12;
  const fontSize = props.size === "sm" ? theme.fontSize.xs : theme.fontSize.sm;

  const baseBg = () => {
    if (isActive()) return theme.colors.accent;
    if (variant() === "primary") return theme.colors.accent;
    if (variant() === "danger") return theme.colors.dangerBg;
    if (variant() === "ghost") return "transparent";
    return theme.colors.bgSurfaceRaised;
  };

  const borderColor = () => {
    if (isActive()) return theme.colors.borderFocus;
    if (variant() === "danger") return theme.colors.danger;
    if (variant() === "ghost") return "transparent";
    return theme.colors.borderSubtle;
  };

  const textColor = () => {
    if (isActive() || variant() === "primary") return theme.colors.accentText;
    if (variant() === "danger") return "#ffd8dc";
    return theme.colors.textPrimary;
  };
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      role="button"
      focusable={!isDisabled()}
      disabled={isDisabled()}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: isDisabled(), pressed: isActive() }}
      onPress={() => {
        if (!isDisabled()) props.onPress();
      }}
      style={[
        {
          paddingVertical: padV,
          paddingHorizontal: padH,
          borderRadius: theme.radius.sm,
          borderWidth: 1,
          borderColor: borderColor(),
          backgroundColor: baseBg(),
          alignItems: "center",
          justifyContent: "center"
        },
        props.style
      ]}
      hoverStyle={{ backgroundColor: theme.colors.bgSurfaceActive }}
      activeStyle={{ opacity: 0.85 }}
      focusVisibleStyle={{ borderColor: theme.colors.borderFocus, borderWidth: 2 }}
      disabledStyle={{ opacity: 0.45 }}
    >
      <Text style={{ color: textColor(), fontSize, fontWeight: "600" }}>{props.label}</Text>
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
  const tone = props.tone ?? "neutral";
  const bg =
    tone === "accent"
      ? theme.colors.accentMuted
      : tone === "success"
        ? "rgba(57, 196, 132, 0.2)"
        : tone === "warning"
          ? "rgba(229, 169, 60, 0.2)"
          : tone === "danger"
            ? theme.colors.dangerBg
            : theme.colors.bgSurfaceRaised;
  const fg =
    tone === "accent"
      ? "#8ed4ff"
      : tone === "success"
        ? "#7ae8b4"
        : tone === "warning"
          ? "#ffd479"
          : tone === "danger"
            ? "#ff9ca3"
            : theme.colors.textSecondary;
  const text = () => (typeof props.label === "function" ? props.label() : props.label);
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      style={{
        paddingVertical: 2,
        paddingHorizontal: 7,
        borderRadius: theme.radius.pill,
        backgroundColor: bg,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle
      }}
    >
      <Text style={{ color: fg, fontSize: theme.fontSize.xs, fontWeight: "600" }}>{text()}</Text>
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
      {props.title ? (
        <View
          style={{
            display: "flex",
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 8
          }}
        >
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
          {props.actions}
        </View>
      ) : null}
      {props.children}
    </View>
  );
}

export type TextFieldProps = {
  label?: string;
  value: string | (() => string);
  onChange: (value: string) => void;
  onSubmit?: () => void;
  onFocusChange?: (focused: boolean) => void;
  placeholder?: string;
  multiline?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  uiRuntime?: UiRuntime;
  style?: StyleProp<ViewStyle>;
};

/** Native text input with Chinese/CJK IME composition support and optional UiRuntime text-input focus sync. */
export function TextField(props: TextFieldProps): JSX.Element {
  const theme = useNshTheme();
  const readValue = () => (typeof props.value === "function" ? props.value() : props.value);
  return (
    <View style={[{ gap: 4 }, props.style]}>
      {props.label ? (
        <Text
          style={{
            color: theme.colors.textSecondary,
            fontSize: theme.fontSize.xs,
            fontWeight: "600"
          }}
        >
          {props.label}
        </Text>
      ) : null}
      <Input
        {...(props.testID ? { testID: props.testID } : {})}
        accessibilityLabel={
          props.accessibilityLabel ?? props.label ?? props.placeholder ?? "Text input"
        }
        value={readValue()}
        {...(props.placeholder !== undefined ? { placeholder: props.placeholder } : {})}
        {...(props.multiline !== undefined ? { multiline: props.multiline } : {})}
        onChange={({ value }) => props.onChange(value)}
        {...(props.onSubmit ? { onSubmit: () => props.onSubmit?.() } : {})}
        onFocus={() => {
          props.uiRuntime?.setFocus({
            scope: "text-input",
            target: props.testID ?? "text-field",
            reason: "focus"
          });
          props.onFocusChange?.(true);
        }}
        onBlur={() => {
          if (props.uiRuntime?.snapshot().focus.scope === "text-input") {
            props.uiRuntime.setFocus({ scope: "none", reason: "blur" });
          }
          props.onFocusChange?.(false);
        }}
        style={{
          paddingVertical: 7,
          paddingHorizontal: 10,
          borderRadius: theme.radius.sm,
          borderWidth: 1,
          borderColor: theme.colors.borderStrong,
          backgroundColor: theme.colors.bgCanvas,
          color: theme.colors.textPrimary,
          fontSize: theme.fontSize.sm
        }}
        focusStyle={{ borderColor: theme.colors.borderFocus }}
      />
    </View>
  );
}

export function Checkbox(props: {
  label: string;
  checked: boolean | (() => boolean);
  onChange: (next: boolean) => void;
  disabled?: boolean;
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  const isChecked = () => (typeof props.checked === "function" ? props.checked() : props.checked);
  const disabled = Boolean(props.disabled);
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      role="checkbox"
      focusable={!disabled}
      disabled={disabled}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: isChecked(), disabled }}
      onPress={() => {
        if (!disabled) props.onChange(!isChecked());
      }}
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 4
      }}
      focusVisibleStyle={{ borderColor: theme.colors.borderFocus }}
    >
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: isChecked() ? theme.colors.borderFocus : theme.colors.borderStrong,
          backgroundColor: isChecked() ? theme.colors.accent : theme.colors.bgCanvas,
          alignItems: "center",
          justifyContent: "center"
        }}
      >
        <Text style={{ color: theme.colors.accentText, fontSize: 11, fontWeight: "700" }}>
          {isChecked() ? "✓" : ""}
        </Text>
      </View>
      <Text style={{ color: theme.colors.textPrimary, fontSize: theme.fontSize.sm }}>
        {props.label}
      </Text>
    </View>
  );
}

export function Slider(props: {
  label: string;
  value: number | (() => number);
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  formatValue?: (value: number) => string;
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  const step = props.step ?? (props.max - props.min) / 20;
  let trackWidth = 1;
  const readVal = () => (typeof props.value === "function" ? props.value() : props.value);
  const clamp = (raw: number) => {
    const stepped = Math.round((raw - props.min) / step) * step + props.min;
    return Number(Math.min(props.max, Math.max(props.min, stepped)).toFixed(4));
  };
  const ratio = () => {
    const span = Math.max(1e-6, props.max - props.min);
    return Math.min(1, Math.max(0, (readVal() - props.min) / span));
  };
  const formatted = () =>
    props.formatValue ? props.formatValue(readVal()) : String(Number(readVal().toFixed(2)));

  return (
    <View {...(props.testID ? { testID: props.testID } : {})} style={{ gap: 6 }}>
      <View
        style={{
          display: "flex",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center"
        }}
      >
        <Text style={{ color: theme.colors.textSecondary, fontSize: theme.fontSize.xs }}>
          {props.label}
        </Text>
        <Text
          style={{
            color: theme.colors.textPrimary,
            fontSize: theme.fontSize.xs,
            fontWeight: "600",
            fontVariant: ["tabular-nums"]
          }}
        >
          {formatted()}
        </Text>
      </View>
      <View style={{ display: "flex", flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Button
          size="sm"
          label="-"
          {...(props.testID ? { testID: `${props.testID}-dec` } : {})}
          accessibilityLabel={`Decrease ${props.label}`}
          onPress={() => props.onChange(clamp(readVal() - step))}
        />
        <View
          role="adjustable"
          focusable
          accessibilityLabel={props.label}
          accessibilityValue={{ min: props.min, max: props.max, now: readVal(), text: formatted() }}
          onLayout={({ bounds }) => {
            trackWidth = Math.max(1, bounds.size.width);
          }}
          onPress={(e) => {
            if (e.clickCount === 0) return;
            const t = Math.min(1, Math.max(0, e.position.x / trackWidth));
            props.onChange(clamp(props.min + t * (props.max - props.min)));
          }}
          style={{
            flex: 1,
            height: 16,
            justifyContent: "center"
          }}
        >
          <View
            style={{
              height: 6,
              borderRadius: theme.radius.pill,
              backgroundColor: theme.colors.bgCanvas,
              borderWidth: 1,
              borderColor: theme.colors.borderSubtle,
              overflow: "hidden"
            }}
          >
            <View
              style={{
                width: `${Math.round(ratio() * 100)}%`,
                height: "100%",
                backgroundColor: theme.colors.accent
              }}
            />
          </View>
        </View>
        <Button
          size="sm"
          label="+"
          {...(props.testID ? { testID: `${props.testID}-inc` } : {})}
          accessibilityLabel={`Increase ${props.label}`}
          onPress={() => props.onChange(clamp(readVal() + step))}
        />
      </View>
    </View>
  );
}

export function Collapsible(props: {
  title: string;
  defaultOpen?: boolean;
  testID?: string;
  children?: JSX.Element;
}): JSX.Element {
  const theme = useNshTheme();
  const open = signal(Boolean(props.defaultOpen));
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
        role="button"
        focusable
        accessibilityLabel={props.title}
        accessibilityState={{ expanded: open() }}
        onPress={() => open.update((v) => !v)}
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

export function ScrollList(props: {
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  emptyText?: string;
  isEmpty?: boolean | (() => boolean);
  testID?: string;
  children?: JSX.Element;
}): JSX.Element {
  const theme = useNshTheme();
  const empty = () =>
    typeof props.isEmpty === "function" ? props.isEmpty() : Boolean(props.isEmpty);
  return (
    <Scroll
      {...(props.testID ? { testID: props.testID } : {})}
      style={[{ flex: 1 }, props.style]}
      contentStyle={[{ gap: 6, paddingBottom: 8 }, props.contentStyle]}
    >
      <If when={empty()} else={props.children}>
        <View style={{ padding: 12, alignItems: "center" }}>
          <Text style={{ color: theme.colors.textMuted, fontSize: theme.fontSize.sm }}>
            {props.emptyText ?? "No items"}
          </Text>
        </View>
      </If>
    </Scroll>
  );
}

export type TabItem<T extends string = string> = {
  readonly id: T;
  readonly label: string;
  readonly badge?: string;
};

export function Tabs<T extends string>(props: {
  items: readonly TabItem<T>[];
  activeId: T | (() => T);
  onSelect: (id: T) => void;
  testID?: string;
}): JSX.Element {
  const theme = useNshTheme();
  const currentId = () =>
    typeof props.activeId === "function" ? props.activeId() : props.activeId;
  return (
    <View
      {...(props.testID ? { testID: props.testID } : {})}
      role="tablist"
      style={{
        display: "flex",
        flexDirection: "row",
        flexWrap: "wrap",
        gap: 6
      }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) => {
          const selected = () => currentId() === item().id;
          return (
            <View
              testID={props.testID ? `${props.testID}-${item().id}` : `tab-${item().id}`}
              role="tab"
              focusable
              accessibilityLabel={item().label}
              accessibilityState={{ selected: selected() }}
              onPress={() => props.onSelect(item().id)}
              style={{
                display: "flex",
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingVertical: 5,
                paddingHorizontal: 10,
                borderRadius: theme.radius.sm,
                borderWidth: 1,
                borderColor: selected() ? theme.colors.borderFocus : theme.colors.borderSubtle,
                backgroundColor: selected()
                  ? theme.colors.accentMuted
                  : theme.colors.bgSurfaceRaised
              }}
            >
              <Text
                style={{
                  color: selected() ? theme.colors.textPrimary : theme.colors.textSecondary,
                  fontSize: theme.fontSize.xs,
                  fontWeight: selected() ? "700" : "500"
                }}
              >
                {item().label}
              </Text>
              <If when={Boolean(item().badge)}>
                <Text style={{ color: theme.colors.textMuted, fontSize: 10 }}>
                  {item().badge ?? ""}
                </Text>
              </If>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

export function Modal(props: {
  open: boolean | (() => boolean);
  title: string;
  onClose: () => void;
  testID?: string;
  uiRuntime?: UiRuntime;
  children?: JSX.Element;
}): JSX.Element {
  const theme = useNshTheme();
  const isOpen = () => (typeof props.open === "function" ? props.open() : props.open);
  return (
    <Dialog
      open={isOpen()}
      accessibilityLabel={props.title}
      onOpenChange={({ open }) => {
        if (!open) {
          if (props.uiRuntime?.snapshot().focus.scope === "modal") {
            props.uiRuntime.setFocus({ scope: "none", reason: "modal.close" });
          }
          props.onClose();
        }
      }}
      backdropStyle={{ backgroundColor: "rgba(3, 7, 12, 0.7)" }}
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center"
      }}
    >
      <View
        testID={props.testID ?? "modal-surface"}
        role="dialog"
        accessibilityLabel={props.title}
        style={{
          width: 460,
          maxWidth: "92%",
          backgroundColor: theme.colors.bgSurface,
          borderWidth: 1,
          borderColor: theme.colors.borderStrong,
          borderRadius: theme.radius.lg,
          padding: theme.space.lg,
          gap: theme.space.md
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
            style={{
              color: theme.colors.textPrimary,
              fontSize: theme.fontSize.lg,
              fontWeight: "700"
            }}
          >
            {props.title}
          </Text>
          <Button
            size="sm"
            variant="ghost"
            label="Close"
            testID={props.testID ? `${props.testID}-close` : "modal-close"}
            onPress={() => {
              if (props.uiRuntime?.snapshot().focus.scope === "modal") {
                props.uiRuntime.setFocus({ scope: "none", reason: "modal.close" });
              }
              props.onClose();
            }}
          />
        </View>
        {props.children}
      </View>
    </Dialog>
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
