import {
  cleanup,
  computed,
  Text,
  View,
  type InputRef,
  type JSX,
  type StyleProp,
  type ViewStyle
} from "nsh";
import {
  Input,
  NumberInput,
  Slider as NativeSlider,
  Select as NativeSelect,
  Combobox
} from "nsh/base";
import type {
  ComboBoxProps as ComboBoxContract,
  SelectProps as SelectContract,
  UiValue
} from "@gamekits/ui-kit/contract";
import type { UiFocusState, UiRuntime } from "@gamekits/ui-core";
import { Button, IconButton } from "./buttons";
import { useNshTheme } from "./theme";
import { clampStep, readValue } from "./values";

type FieldProps = {
  label?: string;
  placeholder?: string;
  disabled?: UiValue<boolean>;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  uiRuntime?: UiRuntime;
  onFocusChange?: (focused: boolean) => void;
};
export type TextFieldProps = FieldProps & {
  value: UiValue<string>;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  multiline?: boolean;
  accessibilityLabel?: string;
  error?: string;
  helper?: string;
  prefix?: string;
  suffix?: string;
  clearable?: boolean;
  password?: boolean;
  inputRef?: (ref: InputRef) => void;
};
export type TextAreaProps = Omit<TextFieldProps, "multiline" | "password">;

function fieldFocus(props: FieldProps) {
  let previous: UiFocusState | undefined;
  const release = () => {
    const ui = props.uiRuntime;
    if (
      previous &&
      ui?.focus().scope === "text-input" &&
      ui.focus().target === (props.testID ?? "text-field")
    ) {
      ui.setFocus(
        previous.scope === "modal" || previous.scope === "devtools"
          ? previous
          : { scope: "none", reason: "blur" }
      );
    }
    previous = undefined;
  };
  cleanup(release);
  return {
    onFocus() {
      const ui = props.uiRuntime;
      previous = ui?.focus();
      ui?.setFocus({ scope: "text-input", target: props.testID ?? "text-field", reason: "focus" });
      props.onFocusChange?.(true);
    },
    onBlur() {
      release();
      props.onFocusChange?.(false);
    }
  };
}
export function TextField(props: TextFieldProps) {
  return field(props, false);
}
export function TextArea(props: TextAreaProps) {
  return field(props, true);
}
function field(props: TextFieldProps, area: boolean) {
  const t = useNshTheme();
  const disabled = computed(() => readValue(props.disabled ?? false));
  const text = computed(() => readValue(props.value));
  const focus = fieldFocus(props);
  let input: InputRef | undefined;
  return (
    <View style={[{ gap: t.space.xs, opacity: disabled() ? t.disabledOpacity : 1 }, props.style]}>
      <If when={props.label}>
        <Text style={{ color: t.colors.textSecondary, fontSize: t.fontSize.xs, fontWeight: "600" }}>
          {props.label}
        </Text>
      </If>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.xs,
          paddingHorizontal: 9,
          borderRadius: t.radius.sm,
          borderWidth: 1,
          borderColor: props.error ? t.colors.danger : t.colors.borderStrong,
          backgroundColor: t.colors.bgCanvas
        }}
        focusWithinStyle={{ borderColor: props.error ? t.colors.danger : t.colors.borderFocus }}
      >
        <If when={props.prefix}>
          <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.sm }}>{props.prefix}</Text>
        </If>
        <Input
          ref={(node) => {
            input = node;
            props.inputRef?.(node);
          }}
          testID={props.testID ?? ""}
          accessibilityLabel={
            props.accessibilityLabel ?? props.label ?? props.placeholder ?? "Text input"
          }
          accessibilityState={{ invalid: Boolean(props.error), disabled: disabled() }}
          accessibilityDescription={props.error ?? props.helper ?? ""}
          value={text()}
          placeholder={props.placeholder ?? ""}
          disabled={disabled()}
          readonly={disabled()}
          masked={Boolean(props.password)}
          multiline={area || Boolean(props.multiline)}
          onChange={({ value }) => {
            if (!disabled()) props.onChange(value);
          }}
          {...(props.onSubmit ? { onSubmit: () => props.onSubmit?.() } : {})}
          {...focus}
          style={{
            flex: 1,
            minWidth: 0,
            minHeight: area || props.multiline ? 80 : t.controlHeight.md - 2,
            paddingVertical: 7,
            color: t.colors.textPrimary,
            fontSize: t.fontSize.sm
          }}
        />
        <If when={props.clearable && text().length > 0}>
          <IconButton
            size="sm"
            variant="ghost"
            testID={`${props.testID ?? "field"}-clear`}
            disabled={disabled}
            accessibilityLabel={`Clear ${props.label ?? "text"}`}
            icon="×"
            onPress={() => {
              props.onChange("");
              input?.focus();
            }}
          />
        </If>
        <If when={props.suffix}>
          <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.sm }}>{props.suffix}</Text>
        </If>
      </View>
      <If when={props.error || props.helper}>
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: props.error ? t.colors.danger : t.colors.textMuted,
            fontSize: t.fontSize.xs
          }}
        >
          {props.error || props.helper}
        </Text>
      </If>
    </View>
  );
}
export type NumberFieldProps = FieldProps & {
  label: string;
  value: UiValue<number | null>;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number | null) => void;
};
export function NumberField(props: NumberFieldProps) {
  const t = useNshTheme();
  const focus = fieldFocus(props);
  const control = () => ({
    width: t.controlHeight.md,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    backgroundColor: t.colors.bgSurfaceRaised
  });
  return (
    <NumberInput
      testID={props.testID ?? ""}
      value={readValue(props.value)}
      disabled={readValue(props.disabled ?? false)}
      min={props.min ?? null}
      max={props.max ?? null}
      step={props.step ?? 1}
      placeholder={props.placeholder ?? null}
      accessibilityLabel={props.label}
      onChange={(e) => props.onChange(e.value)}
      {...focus}
      style={[
        {
          flexDirection: "row",
          height: t.controlHeight.md,
          backgroundColor: t.colors.bgCanvas,
          borderWidth: 1,
          borderColor: t.colors.borderStrong,
          borderRadius: t.radius.sm,
          overflow: "hidden"
        },
        props.style
      ]}
      focusWithinStyle={{ borderColor: t.colors.borderFocus }}
      disabledStyle={{ opacity: t.disabledOpacity }}
      inputStyle={{
        flex: 1,
        textAlign: "center",
        fontSize: t.fontSize.sm,
        color: t.colors.textPrimary
      }}
      decrementButtonStyle={control()}
      incrementButtonStyle={control()}
      decrementButton={<Text style={{ color: t.colors.textPrimary }}>−</Text>}
      incrementButton={<Text style={{ color: t.colors.textPrimary }}>+</Text>}
    />
  );
}
export type SliderProps = {
  label: string;
  value: UiValue<number>;
  min: number;
  max: number;
  step?: number;
  onChange: (next: number) => void;
  formatValue?: (value: number) => string;
  disabled?: UiValue<boolean>;
  testID?: string;
};
export type RangeSliderProps = Omit<SliderProps, "value" | "onChange"> & {
  value: UiValue<[number, number]>;
  onChange: (range: [number, number]) => void;
};
export function Slider(props: SliderProps) {
  return slider(props);
}
export function RangeSlider(props: RangeSliderProps) {
  return slider(props);
}
function slider(props: SliderProps | RangeSliderProps) {
  const t = useNshTheme();
  const value = computed(() => readValue<number | [number, number]>(props.value));
  const step = () =>
    props.step && props.step > 0 ? props.step : (props.max - props.min) / 20 || 1;
  const format = (v: number) => props.formatValue?.(v) ?? String(Number(v.toFixed(2)));
  const label = computed(() => {
    const v = value();
    return typeof v === "number" ? format(v) : v.map(format).join(" – ");
  });
  const disabled = computed(() => readValue(props.disabled ?? false) || props.min >= props.max);
  function adjust(direction: number) {
    const v = value();
    if (typeof v === "number" && !disabled())
      (props as SliderProps).onChange(
        clampStep(v + direction * step(), props.min, props.max, step())
      );
  }
  return (
    <View testID={props.testID ?? ""} style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <Text style={{ color: t.colors.textSecondary, fontSize: t.fontSize.xs }}>
          {props.label}
        </Text>
        <Text
          style={{
            color: t.colors.textPrimary,
            fontSize: t.fontSize.xs,
            fontWeight: "600",
            fontVariant: ["tabular-nums"]
          }}
        >
          {label()}
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <If when={typeof value() === "number"}>
          <Button
            label="-"
            size="sm"
            disabled={disabled}
            testID={`${props.testID ?? "slider"}-dec`}
            accessibilityLabel={`Decrease ${props.label}`}
            onPress={() => adjust(-1)}
          />
        </If>
        <NativeSlider
          value={value()}
          min={props.min}
          max={props.max}
          step={step()}
          disabled={disabled()}
          accessibilityLabel={props.label}
          startAccessibilityLabel={`${props.label} start`}
          onChange={(e) => {
            if (disabled()) return;
            if (typeof e.value === "number") (props as SliderProps).onChange(e.value);
            else (props as RangeSliderProps).onChange(e.value);
          }}
          style={{ flex: 1, height: 22, justifyContent: "center", paddingHorizontal: 7 }}
          disabledStyle={{ opacity: t.disabledOpacity }}
          focusWithinStyle={{ borderColor: t.colors.borderFocus, borderWidth: 1 }}
          trackStyle={{ height: 6, borderRadius: 3, backgroundColor: t.colors.borderStrong }}
          indicatorStyle={{ height: 6 }}
          rangeStyle={{ height: 6, backgroundColor: t.colors.accent, borderRadius: 3 }}
          thumbStyle={{
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: t.colors.accent,
            borderColor: t.colors.accentText,
            borderWidth: 1
          }}
        />
        <If when={typeof value() === "number"}>
          <Button
            label="+"
            size="sm"
            disabled={disabled}
            testID={`${props.testID ?? "slider"}-inc`}
            accessibilityLabel={`Increase ${props.label}`}
            onPress={() => adjust(1)}
          />
        </If>
      </View>
    </View>
  );
}
export type SelectProps<T extends string = string> = SelectContract<
  T,
  JSX.Element,
  StyleProp<ViewStyle>
>;
export type ComboBoxProps<T extends string = string> = ComboBoxContract<
  T,
  JSX.Element,
  StyleProp<ViewStyle>
>;
export function Select<T extends string>(props: SelectProps<T>) {
  return picker(props, false);
}
export function ComboBox<T extends string>(props: ComboBoxProps<T>) {
  return picker(props, true);
}
function picker<T extends string>(
  props: SelectProps<T> & ComboBoxProps<T>,
  search: boolean
): JSX.Element {
  const t = useNshTheme();
  const choices = computed(() =>
    props.items.map((item) => ({ title: item.label, value: item.id, disabled: !!item.disabled }))
  );
  const value = computed(() => readValue(props.value));
  const selected = computed(() => choices().find((c) => c.value === value()));
  function choose(id: string | null | undefined) {
    const option = choices().find((c) => c.value === id);
    if (option && !option.disabled && !readValue(props.disabled ?? false))
      props.onChange(option.value);
  }
  const renderItem = props.renderItem;
  const shared = {
    ...(renderItem
      ? { renderItem: ({ index }: { index: number }) => renderItem(props.items[index]!) }
      : {}),
    get items() {
      return choices();
    },
    get accessibilityLabel() {
      return props.label;
    },
    get disabled() {
      return readValue(props.disabled ?? false);
    },
    get testID() {
      return props.testID ?? "";
    },
    get style(): StyleProp<ViewStyle> {
      return [
        {
          minHeight: t.controlHeight.md,
          borderRadius: t.radius.sm,
          borderWidth: 1,
          borderColor: t.colors.borderStrong,
          backgroundColor: t.colors.bgCanvas,
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: t.space.sm
        },
        props.style
      ];
    },
    get focusWithinStyle() {
      return { borderColor: t.colors.borderFocus };
    },
    get focusVisibleStyle() {
      return { borderColor: t.colors.borderFocus };
    },
    get disabledStyle() {
      return { opacity: t.disabledOpacity };
    },
    get popupStyle() {
      return {
        minWidth: 180,
        maxHeight: 240,
        padding: t.space.xs,
        borderRadius: t.radius.sm,
        borderColor: t.colors.borderStrong,
        borderWidth: 1,
        backgroundColor: t.colors.bgSurface
      };
    },
    get itemStyle() {
      return { fontSize: t.fontSize.sm, color: t.colors.textPrimary, padding: t.space.sm };
    },
    itemClass: "focus:bg-sky-500/25 selected:bg-sky-500/20 disabled:opacity-40 hover:bg-sky-500/15",
    get empty() {
      return (
        <Text style={{ padding: t.space.md, color: t.colors.textMuted }}>
          {props.emptyText ?? "No results"}
        </Text>
      );
    }
  };
  if (search)
    return (
      <Combobox
        {...shared}
        inputTestID={`${props.testID ?? "combo"}-input`}
        placeholder={props.placeholder ?? props.label}
        inputStyle={{ flex: 1, fontSize: t.fontSize.sm, color: t.colors.textPrimary }}
        triggerButton={<Text style={{ color: t.colors.textMuted }}>▾</Text>}
        value={selected() ? [selected()!.value] : []}
        onChange={(e) => choose(e.value[0])}
        onQueryChange={(e) => props.onQueryChange?.(e.query)}
      />
    );
  return (
    <NativeSelect
      {...shared}
      value={value()}
      onChange={(e) => choose(e.value)}
      trigger={
        props.trigger ?? (
          <View
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between"
            }}
          >
            <Text
              style={{
                numberOfLines: 1,
                color: selected() ? t.colors.textPrimary : t.colors.textMuted,
                fontSize: t.fontSize.sm
              }}
            >
              {selected()?.title ?? props.placeholder ?? props.label}
            </Text>
            <Text style={{ color: t.colors.textMuted }}>▾</Text>
          </View>
        )
      }
    />
  );
}
