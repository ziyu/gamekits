import { computed, Text, View, type JSX, type StyleProp, type ViewStyle } from "nsh";
import {
  Checkbox as NativeCheckbox,
  Radio as NativeRadio,
  RadioGroup as NativeGroup,
  Switch as NativeSwitch,
  Tab,
  Tabs as NativeTabs
} from "nsh/base";
import type { ButtonProps as ButtonContract, Choice, UiValue } from "@gamekits/ui-kit/contract";
import { createPressBehavior } from "@gamekits/ui-kit/behavior";
import { useNshTheme } from "./theme";
import { readValue } from "./values";
import { Spinner } from "./progress";
import { useFocusTargets } from "./focus-targets";

export type { ButtonVariant } from "@gamekits/ui-kit/contract";
export type ButtonProps = ButtonContract<JSX.Element, StyleProp<ViewStyle>>;
export type IconButtonProps = Omit<
  ButtonProps,
  "label" | "icon" | "accessibilityLabel" | "children"
> & {
  icon: JSX.Element;
  accessibilityLabel: string;
};
export function IconButton(props: IconButtonProps) {
  return renderButton(props);
}
export function Button(props: ButtonProps) {
  return renderButton(props);
}
function renderButton(props: ButtonProps | IconButtonProps) {
  const t = useNshTheme();
  const press = createPressBehavior(props);
  const target = useFocusTargets()?.track();
  const bind = press.ref;
  press.ref = (node) => {
    bind(node);
    target?.ref(node);
  };
  const activate = press.onPress;
  press.onPress = () => {
    if (press.disabled) return;
    target?.focus();
    activate();
  };
  if (props.renderRoot) return props.renderRoot(press);
  const size = () => props.size ?? "md";
  const active = computed(() => readValue(props.active ?? false));
  const busy = () => press.accessibilityState.busy;
  const primary = () => active() || props.variant === "primary";
  const color = () =>
    primary()
      ? t.colors.accentText
      : props.variant === "danger"
        ? t.colors.danger
        : t.colors.textPrimary;
  function icon() {
    const content = props.icon;
    return typeof content === "string" ? (
      <Text style={{ color: color(), fontSize: t.fontSize.md }}>{content}</Text>
    ) : (
      content
    );
  }
  return (
    <View
      ref={press.ref}
      onFocus={() => target?.focus()}
      testID={press.testID}
      role={press.role}
      focusable={press.focusable}
      disabled={press.disabled}
      accessibilityLabel={press.accessibilityLabel}
      accessibilityState={press.accessibilityState}
      onPressDown={press.onPressDown}
      onPress={press.onPress}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: t.space.xs,
          minHeight: t.controlHeight[size()],
          ...(props.block || props.fullWidth
            ? { width: "100%" as const }
            : !("label" in props)
              ? { width: t.controlHeight[size()] }
              : {}),
          paddingHorizontal: !("label" in props) ? 0 : size() === "sm" ? 9 : t.space[size()],
          borderRadius: t.radius.sm,
          borderWidth: 1,
          borderColor: active()
            ? t.colors.borderFocus
            : props.variant === "danger"
              ? t.colors.danger
              : props.variant === "ghost"
                ? "transparent"
                : t.colors.borderSubtle,
          backgroundColor: primary()
            ? t.colors.accent
            : props.variant === "danger"
              ? t.colors.dangerBg
              : props.variant === "ghost"
                ? "transparent"
                : t.colors.bgSurfaceRaised
        },
        props.style
      ]}
      hoverStyle={{ borderColor: t.colors.borderFocus }}
      activeStyle={{ opacity: 0.85 }}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus, borderWidth: 2 }}
      disabledStyle={{ opacity: t.disabledOpacity }}
    >
      <If when={busy()} else={icon()}>
        <Spinner size={14} color={color()} />
      </If>
      {"label" in props
        ? (props.children ?? (
            <Text
              style={{
                numberOfLines: 1,
                fontSize:
                  size() === "sm" ? t.fontSize.xs : size() === "lg" ? t.fontSize.md : t.fontSize.sm,
                fontWeight: "600",
                color: color()
              }}
            >
              {props.label}
            </Text>
          ))
        : null}
    </View>
  );
}
export type ButtonGroupProps = {
  label: string;
  children: JSX.Element;
  style?: StyleProp<ViewStyle>;
};
export function ButtonGroup(props: ButtonGroupProps) {
  const t = useNshTheme();
  return (
    <View
      role="group"
      accessibilityLabel={props.label}
      style={[{ flexDirection: "row", flexWrap: "wrap", gap: t.space.xs }, props.style]}
    >
      {props.children}
    </View>
  );
}

export type CheckboxProps = {
  label: string;
  checked: UiValue<boolean>;
  onChange: (next: boolean) => void;
  disabled?: UiValue<boolean>;
  indeterminate?: UiValue<boolean>;
  testID?: string;
};
export type SwitchProps = Omit<CheckboxProps, "indeterminate">;
export type RadioProps = SwitchProps;
export function Checkbox(props: CheckboxProps) {
  const t = useNshTheme();
  const mixed = computed(() => readValue(props.indeterminate ?? false));
  const checked = computed(() => readValue(props.checked));
  return (
    <NativeCheckbox
      testID={props.testID ?? ""}
      disabled={readValue(props.disabled ?? false)}
      checked={checked()}
      indeterminate={mixed()}
      accessibilityLabel={props.label}
      onChange={(e) => {
        if (!readValue(props.disabled ?? false)) props.onChange(mixed() || e.checked);
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: t.space.sm,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: "transparent",
        borderRadius: t.radius.sm
      }}
      disabledStyle={{ opacity: t.disabledOpacity }}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
      indicatorStyle={{
        width: 18,
        height: 18,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 4,
        borderWidth: 1,
        borderColor: t.colors.borderStrong,
        backgroundColor: checked() || mixed() ? t.colors.accent : t.colors.bgCanvas
      }}
      indicator={
        <Text style={{ color: t.colors.accentText, fontSize: t.fontSize.xs }}>
          {mixed() ? "−" : checked() ? "✓" : ""}
        </Text>
      }
    >
      <Text style={{ color: t.colors.textPrimary, fontSize: t.fontSize.sm }}>{props.label}</Text>
    </NativeCheckbox>
  );
}
export function Switch(props: SwitchProps) {
  const t = useNshTheme();
  const checked = computed(() => readValue(props.checked));
  return (
    <NativeSwitch
      testID={props.testID ?? ""}
      accessibilityLabel={props.label}
      checked={checked()}
      disabled={readValue(props.disabled ?? false)}
      onChange={(e) => props.onChange(e.checked)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: t.space.sm,
        borderRadius: t.radius.sm,
        borderWidth: 1,
        borderColor: "transparent",
        padding: 3
      }}
      trackStyle={{
        width: 34,
        height: 20,
        padding: 3,
        borderRadius: 10,
        backgroundColor: checked() ? t.colors.accent : t.colors.borderStrong,
        alignItems: checked() ? "flex-end" : "flex-start"
      }}
      thumbStyle={{ width: 14, height: 14, borderRadius: 7, backgroundColor: t.colors.accentText }}
      disabledStyle={{ opacity: t.disabledOpacity }}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
    >
      <Text style={{ fontSize: t.fontSize.sm, color: t.colors.textPrimary }}>{props.label}</Text>
    </NativeSwitch>
  );
}
export function Radio(props: RadioProps) {
  return renderRadio(props, false);
}
function renderRadio(props: RadioProps, segment: boolean) {
  const t = useNshTheme();
  const checked = computed(() => readValue(props.checked));
  return (
    <NativeRadio
      testID={props.testID ?? ""}
      checked={checked()}
      disabled={readValue(props.disabled ?? false)}
      accessibilityLabel={props.label}
      onChange={() => props.onChange(true)}
      style={{
        flexDirection: "row",
        gap: t.space.xs,
        alignItems: "center",
        padding: segment ? t.space.sm : t.space.xs,
        borderWidth: 1,
        borderRadius: t.radius.sm,
        borderColor: segment ? t.colors.borderSubtle : "transparent",
        backgroundColor: segment
          ? checked()
            ? t.colors.accentMuted
            : t.colors.bgSurfaceRaised
          : "transparent"
      }}
      focusVisibleStyle={{ borderColor: t.colors.borderFocus }}
      disabledStyle={{ opacity: t.disabledOpacity }}
    >
      {segment ? null : (
        <View
          style={{
            width: 16,
            height: 16,
            borderRadius: 8,
            borderWidth: checked() ? 5 : 1,
            borderColor: checked() ? t.colors.accent : t.colors.borderStrong
          }}
        />
      )}
      <Text
        style={{
          fontSize: t.fontSize.sm,
          color: checked() ? t.colors.accentForeground : t.colors.textPrimary
        }}
      >
        {props.label}
      </Text>
    </NativeRadio>
  );
}
export type RadioGroupProps<T extends string = string> = {
  label: string;
  items: readonly Choice<T>[];
  value: UiValue<T>;
  onChange: (id: T) => void;
  disabled?: boolean;
  vertical?: boolean;
  testID?: string;
};
export type SegmentedControlProps<T extends string = string> = RadioGroupProps<T>;
export function RadioGroup<T extends string>(props: RadioGroupProps<T>) {
  return group(props, false);
}
export function SegmentedControl<T extends string>(props: SegmentedControlProps<T>) {
  return group(props, true);
}
function group<T extends string>(props: RadioGroupProps<T>, segment: boolean) {
  const current = computed(() => readValue(props.value));
  return (
    <NativeGroup
      accessibilityLabel={props.label}
      style={{
        flexDirection: props.vertical ? "column" : "row",
        gap: segment ? 2 : 6,
        flexWrap: "wrap"
      }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) =>
          renderRadio(
            {
              get label() {
                return item().label;
              },
              get testID() {
                return `${props.testID ?? "radio"}-${item().id}`;
              },
              checked: () => current() === item().id,
              disabled: () => Boolean(props.disabled || item().disabled),
              onChange: () => props.onChange(item().id)
            },
            segment
          )
        }
      </Each>
    </NativeGroup>
  );
}
export type TabItem<T extends string = string> = Choice<T> & { readonly badge?: string };
export type TabsProps<T extends string = string> = {
  items: readonly TabItem<T>[];
  activeId: UiValue<T>;
  onSelect: (id: T) => void;
  testID?: string;
  label?: string;
  disabled?: boolean;
};
export function Tabs<T extends string>(props: TabsProps<T>) {
  const t = useNshTheme();
  const current = computed(() => readValue(props.activeId));
  return (
    <NativeTabs
      testID={props.testID ?? ""}
      accessibilityLabel={props.label ?? "Tabs"}
      orientation="horizontal"
      style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) => {
          const selected = () => current() === item().id;
          return (
            <Tab
              testID={`${props.testID ?? "tab"}-${item().id}`}
              accessibilityLabel={item().label}
              selected={selected()}
              disabled={Boolean(props.disabled || item().disabled)}
              onPress={() => props.onSelect(item().id)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingVertical: 5,
                paddingHorizontal: 10,
                borderRadius: t.radius.sm,
                borderWidth: 1,
                borderColor: selected() ? t.colors.borderFocus : t.colors.borderSubtle,
                backgroundColor: selected() ? t.colors.accentMuted : t.colors.bgSurfaceRaised
              }}
              disabledStyle={{ opacity: t.disabledOpacity }}
              focusVisibleStyle={{ borderWidth: 2, borderColor: t.colors.borderFocus }}
            >
              <Text
                style={{
                  color: selected() ? t.colors.textPrimary : t.colors.textSecondary,
                  fontSize: t.fontSize.xs,
                  fontWeight: selected() ? "700" : "500"
                }}
              >
                {item().label}
              </Text>
              <If when={item().badge}>
                <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.xs }}>
                  {item().badge}
                </Text>
              </If>
            </Tab>
          );
        }}
      </Each>
    </NativeTabs>
  );
}
