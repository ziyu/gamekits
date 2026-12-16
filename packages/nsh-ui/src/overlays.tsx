import {
  cleanup,
  computed,
  effect,
  keymap,
  signal,
  Text,
  untracked,
  View,
  type JSX,
  type Placement,
  type StyleProp,
  type ViewStyle
} from "nsh";
import {
  ContextMenu as NativeContextMenu,
  Dialog,
  Menu,
  MenuItem,
  MenuSeparator,
  Popover as NativePopover,
  Tooltip as NativeTooltip
} from "nsh/base";
import type { UiFocusState } from "@gamekits/ui-core";
import type {
  MenuEntry,
  ModalProps as ModalContract,
  StatusTone,
  ToastMessage,
  UiValue
} from "@gamekits/ui-kit/contract";
import { Button, IconButton } from "./buttons";
import { useNshTheme } from "./theme";
import { readValue, toneColors } from "./values";

export type ModalProps = ModalContract<JSX.Element, StyleProp<ViewStyle>>;
export type DrawerProps = ModalProps & { side?: "left" | "right" | "bottom" };
export type AlertDialogProps = ModalProps & {
  message: string;
  onConfirm: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};
export function Modal(props: ModalProps) {
  return dialog(props, "modal");
}
export function Drawer(props: DrawerProps) {
  return dialog(props, "drawer");
}
export function AlertDialog(props: AlertDialogProps) {
  return dialog(props, "alert", props);
}
function dialog(props: DrawerProps, kind: "modal" | "drawer" | "alert", alert?: AlertDialogProps) {
  const t = useNshTheme();
  const id = props.testID ?? "modal";
  const open = computed(() => readValue(props.open));
  const width = () =>
    typeof props.size === "number"
      ? props.size
      : props.size === "lg"
        ? 680
        : props.size === "sm"
          ? 340
          : 460;
  let previous: UiFocusState | undefined;
  function restore() {
    const ui = props.uiRuntime;
    if (previous && ui?.focus().scope === "modal" && ui.focus().target === id)
      ui.setFocus(previous);
    previous = undefined;
  }
  effect(() => {
    const ui = props.uiRuntime;
    if (!open() || !ui) return;
    // Runtime listeners can read signals while publishing the focus change. Only track open and ui.
    untracked(() => {
      previous = ui.focus();
      ui.setFocus({ scope: "modal", target: id, reason: "modal.open" });
    });
    return () => untracked(restore);
  });
  function close() {
    restore();
    props.onClose();
  }
  const drawer = kind === "drawer";
  const renderHeader = props.renderHeader;
  return (
    <Dialog
      open={open()}
      autoFocus
      role={alert ? "alertdialog" : "dialog"}
      accessibilityLabel={props.title}
      accessibilityDescription={alert?.message ?? ""}
      closeOnEscape={props.closeOnEscape ?? true}
      closeOnBackdropPress={props.closeOnBackdropPress ?? true}
      onOpenChange={(e) => {
        if (!e.open) close();
      }}
      backdropTestID={`${id}-backdrop`}
      backdropStyle={{ backgroundColor: t.colors.bgOverlay }}
      style={
        drawer
          ? props.side === "bottom"
            ? { position: "absolute", bottom: 0, width: "100%" }
            : {
                position: "absolute",
                top: 0,
                bottom: 0,
                ...(props.side === "left" ? { left: 0 } : { right: 0 }),
                width: width(),
                maxWidth: "92%"
              }
          : {
              width: width(),
              maxWidth: "92%",
              maxHeight: "92%",
              alignSelf: "center",
              marginVertical: "auto"
            }
      }
    >
      <View
        testID={props.testID ?? "modal-surface"}
        style={[
          {
            ...(drawer && props.side !== "bottom" ? { flex: 1 } : {}),
            backgroundColor: t.colors.bgSurface,
            borderWidth: 1,
            borderColor: t.colors.borderStrong,
            borderRadius: drawer ? 0 : t.radius.lg,
            padding: t.space.lg,
            gap: t.space.md
          },
          props.style
        ]}
      >
        {renderHeader ? (
          renderHeader(close)
        ) : (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: t.space.sm
            }}
          >
            <Text
              role="header"
              style={{
                numberOfLines: 1,
                flex: 1,
                color: t.colors.textPrimary,
                fontSize: t.fontSize.lg,
                fontWeight: "700"
              }}
            >
              {props.title}
            </Text>
            {!alert ? (
              <Button
                size="sm"
                variant="ghost"
                label="Close"
                testID={`${id}-close`}
                onPress={close}
              />
            ) : null}
          </View>
        )}
        {alert ? (
          <Text style={{ fontSize: t.fontSize.md, color: t.colors.textSecondary }}>
            {alert.message}
          </Text>
        ) : null}
        {props.children}
        {alert ? (
          <View style={{ flexDirection: "row", gap: t.space.sm, justifyContent: "flex-end" }}>
            <Button testID={`${id}-cancel`} label={alert.cancelLabel ?? "Cancel"} onPress={close} />
            <Button
              testID={`${id}-confirm`}
              label={alert.confirmLabel ?? "Confirm"}
              variant={alert.danger ? "danger" : "primary"}
              onPress={() => {
                alert.onConfirm();
                close();
              }}
            />
          </View>
        ) : null}
      </View>
    </Dialog>
  );
}

type TriggerProps = {
  label: string;
  testID?: string;
  trigger?: JSX.Element;
  onOpenChange?: (open: boolean) => void;
};
function Trigger(props: TriggerProps) {
  const t = useNshTheme();
  return (
    <View
      style={{
        minHeight: t.controlHeight.md,
        paddingHorizontal: t.space.md,
        borderRadius: t.radius.sm,
        justifyContent: "center",
        backgroundColor: t.colors.bgSurfaceRaised
      }}
    >
      <Text style={{ fontSize: t.fontSize.sm, color: t.colors.textPrimary }}>{props.label}</Text>
    </View>
  );
}
export type PopoverProps = TriggerProps & {
  children: JSX.Element;
  placement?: Placement;
  open?: UiValue<boolean>;
};
export function Popover(props: PopoverProps) {
  const t = useNshTheme();
  return (
    <NativePopover
      testID={props.testID ?? ""}
      accessibilityLabel={props.label}
      placement={props.placement ?? "bottom"}
      offset={5}
      closeOnEscape
      closeOnPressOutside
      open={props.open === undefined ? null : readValue(props.open)}
      onOpenChange={(e) => props.onOpenChange?.(e.open)}
      trigger={props.trigger ?? <Trigger label={props.label} />}
      focusVisibleStyle={{ borderWidth: 2, borderColor: t.colors.borderFocus }}
      popupStyle={{
        minWidth: 160,
        padding: t.space.md,
        backgroundColor: t.colors.bgSurface,
        borderRadius: t.radius.md,
        borderWidth: 1,
        borderColor: t.colors.borderStrong
      }}
    >
      {props.children}
    </NativePopover>
  );
}
export type TooltipProps = {
  label: string;
  delay?: number;
  placement?: Placement;
  children: JSX.Element;
  testID?: string;
};
export function Tooltip(props: TooltipProps) {
  const t = useNshTheme();
  return (
    <View
      testID={props.testID ?? ""}
      focusable
      accessibilityLabel={props.label}
      focusVisibleStyle={{ borderWidth: 1, borderColor: t.colors.borderFocus }}
      tooltip={
        <NativeTooltip delay={props.delay ?? 400} placement={props.placement ?? "top"}>
          <Text
            style={{
              padding: t.space.sm,
              fontSize: t.fontSize.sm,
              backgroundColor: t.colors.textPrimary,
              color: t.colors.bgSurface,
              borderRadius: t.radius.sm
            }}
          >
            {props.label}
          </Text>
        </NativeTooltip>
      }
    >
      {props.children}
    </View>
  );
}
export type DropdownMenuProps = TriggerProps & {
  items: readonly MenuEntry[];
  onSelect: (id: string) => void;
  disabled?: boolean;
};
export type ContextMenuProps = DropdownMenuProps;
export function DropdownMenu(props: DropdownMenuProps) {
  return menu(props, false);
}
export function ContextMenu(props: ContextMenuProps) {
  return menu(props, true);
}
function menu(props: DropdownMenuProps, contextual: boolean) {
  const t = useNshTheme();
  effect(() => {
    const remove: Array<() => void> = [];
    if (!props.disabled)
      for (const entry of props.items) {
        if ("separator" in entry || !entry.shortcut || entry.disabled) continue;
        remove.push(
          keymap.bind(entry.shortcut, () => props.onSelect(entry.id), { when: "notEditing" })
        );
      }
    return () => {
      for (const unbind of remove) unbind();
    };
  });
  const shared = {
    get testID() {
      return props.testID ?? "";
    },
    get accessibilityLabel() {
      return props.label;
    },
    get trigger() {
      return props.trigger ?? <Trigger label={props.label} />;
    },
    get focusVisibleStyle() {
      return { borderWidth: 2, borderColor: t.colors.borderFocus };
    },
    get popupStyle() {
      return {
        padding: t.space.xs,
        minWidth: 190,
        backgroundColor: t.colors.bgSurface,
        borderRadius: t.radius.md,
        borderColor: t.colors.borderStrong,
        borderWidth: 1
      };
    },
    onOpenChange: ({ open }: { open: boolean }) => props.onOpenChange?.(open)
  };
  const content = () => (
    <Each of={props.items} key={(entry) => entry.id}>
      {(entry) => {
        const item = () => {
          const e = entry();
          return "separator" in e ? undefined : e;
        };
        return (
          <If
            when={item()}
            else={
              <MenuSeparator
                style={{ height: 1, backgroundColor: t.colors.borderSubtle, marginVertical: 4 }}
              />
            }
          >
            {(row) => (
              <MenuItem
                testID={`${props.testID ?? "menu"}-${row().id}`}
                disabled={Boolean(row().disabled)}
                accessibilityLabel={row().label}
                onSelect={() => props.onSelect(row().id)}
                style={{
                  flexDirection: "row",
                  gap: t.space.lg,
                  justifyContent: "space-between",
                  padding: t.space.sm,
                  borderRadius: t.radius.sm
                }}
                disabledStyle={{ opacity: t.disabledOpacity }}
                hoverStyle={{ backgroundColor: t.colors.bgSurfaceActive }}
                focusStyle={{ backgroundColor: t.colors.accentMuted }}
              >
                <Text
                  style={{
                    color: row().danger ? t.colors.danger : t.colors.textPrimary,
                    fontSize: t.fontSize.sm
                  }}
                >
                  {row().label}
                </Text>
                <Text style={{ color: t.colors.textMuted, fontSize: t.fontSize.xs }}>
                  {row().shortcut ?? ""}
                </Text>
              </MenuItem>
            )}
          </If>
        );
      }}
    </Each>
  );
  return (
    <If
      when={!props.disabled}
      else={
        <View disabled style={{ opacity: t.disabledOpacity }}>
          <Trigger label={props.label} />
        </View>
      }
    >
      {contextual ? (
        <NativeContextMenu {...shared}>{content()}</NativeContextMenu>
      ) : (
        <Menu {...shared}>{content()}</Menu>
      )}
    </If>
  );
}

export type BannerProps = {
  message: string;
  tone?: StatusTone;
  onDismiss?: () => void;
  testID?: string;
};
export function Banner(props: BannerProps) {
  const t = useNshTheme();
  const colors = computed(() => toneColors(t, props.tone ?? "info"));
  return (
    <View
      testID={props.testID ?? ""}
      role="alert"
      accessibilityLabel={props.message}
      accessibilityLiveRegion={props.tone === "error" ? "assertive" : "polite"}
      style={{
        flexDirection: "row",
        alignItems: "center",
        padding: t.space.sm,
        gap: t.space.sm,
        borderRadius: t.radius.sm,
        backgroundColor: colors().backgroundColor
      }}
    >
      <Text style={{ flex: 1, color: colors().color, fontSize: t.fontSize.sm, fontWeight: "600" }}>
        {props.message}
      </Text>
      <If when={props.onDismiss}>
        <IconButton
          size="sm"
          variant="ghost"
          icon="×"
          accessibilityLabel="Dismiss"
          testID={`${props.testID ?? "banner"}-dismiss`}
          onPress={() => props.onDismiss?.()}
        />
      </If>
    </View>
  );
}
export type ToastQueue = {
  push: (toast: ToastMessage) => number;
  dismiss: (id: number) => void;
  items: () => readonly (ToastMessage & { id: number })[];
};
export function createToastQueue(): ToastQueue {
  let next = 0;
  const items = signal<(ToastMessage & { id: number })[]>([]);
  return {
    items,
    push(toast) {
      const id = ++next;
      items.update((list) => [...list, { ...toast, id }]);
      return id;
    },
    dismiss(id) {
      items.update((list) => list.filter((item) => item.id !== id));
    }
  };
}
export type ToastProps = { queue: ToastQueue; limit?: number; testID?: string };
export function Toast(props: ToastProps) {
  const t = useNshTheme();
  return (
    <View
      style={{
        position: "absolute",
        right: t.space.lg,
        bottom: 44,
        width: 320,
        maxWidth: "90%",
        gap: t.space.sm
      }}
    >
      <Each of={props.queue.items().slice(0, props.limit ?? 3)} key={(item) => item.id}>
        {(item) => {
          const { id, durationMs = 4000 } = item();
          const dismiss = () => props.queue.dismiss(id);
          if (durationMs > 0) {
            const timer = setTimeout(dismiss, durationMs);
            cleanup(() => clearTimeout(timer));
          }
          return (
            <View
              style={{
                backgroundColor: t.colors.bgSurface,
                borderRadius: t.radius.sm,
                borderWidth: 1,
                borderColor: t.colors.borderStrong
              }}
            >
              <Banner
                testID={`${props.testID ?? "toast"}-${id}`}
                tone={item().tone ?? "info"}
                message={item().message}
                onDismiss={dismiss}
              />
            </View>
          );
        }}
      </Each>
    </View>
  );
}
