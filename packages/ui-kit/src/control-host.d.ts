import type { UiRuntime, UiFocusScope, UiRuntimeSnapshot } from "@gamekits/ui-core";
import type {
  JSX,
  StyleProp,
  ViewStyle,
  TextStyle,
  ScrollProps,
  InputRef,
  ImageProps,
  Accessor
} from "./elements";
import type {
  Choice,
  StatusTone,
  ThemeTokens,
  ToastMessage,
  TreeNode,
  MenuEntry,
  UiValue,
  ButtonProps as ButtonContract,
  SelectProps as SelectContract,
  ComboBoxProps as ComboBoxContract,
  ModalProps as ModalContract,
  TableColumn as ColumnContract,
  TableProps as TableContract
} from "./contract";
type Placement = "left" | "right" | "top" | "bottom";
export type ButtonProps = ButtonContract<JSX.Element, StyleProp<ViewStyle>>;
export type IconButtonProps = Omit<
  ButtonProps,
  "label" | "icon" | "accessibilityLabel" | "children"
> & {
  icon: JSX.Element;
  accessibilityLabel: string;
};
export declare function IconButton(props: IconButtonProps): JSX.Element;
export declare function Button(props: ButtonProps): JSX.Element;
export type ButtonGroupProps = {
  label: string;
  children: JSX.Element;
  style?: StyleProp<ViewStyle>;
};
export declare function ButtonGroup(props: ButtonGroupProps): JSX.Element;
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
export declare function Checkbox(props: CheckboxProps): JSX.Element;
export declare function Switch(props: SwitchProps): JSX.Element;
export declare function Radio(props: RadioProps): JSX.Element;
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
export declare function RadioGroup<T extends string>(props: RadioGroupProps<T>): JSX.Element;
export declare function SegmentedControl<T extends string>(
  props: SegmentedControlProps<T>
): JSX.Element;
export type TabItem<T extends string = string> = Choice<T> & { readonly badge?: string };
export type TabsProps<T extends string = string> = {
  items: readonly TabItem<T>[];
  activeId: UiValue<T>;
  onSelect: (id: T) => void;
  testID?: string;
  label?: string;
  disabled?: boolean;
};
export declare function Tabs<T extends string>(props: TabsProps<T>): JSX.Element;
export type EmptyStateProps = { title: string; description?: string; children?: JSX.Element };
export declare function EmptyState(props: EmptyStateProps): JSX.Element;
export type TableColumn<Row> = ColumnContract<Row, JSX.Element>;
export type TableProps<Row> = TableContract<Row, JSX.Element>;
export declare function Table<Row>(props: TableProps<Row>): JSX.Element;
export type PaginationProps = {
  page: UiValue<number>;
  totalPages: number;
  onChange: (page: number) => void;
  label?: string;
  disabled?: boolean;
  testID?: string;
};
export declare function Pagination(props: PaginationProps): JSX.Element;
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
export declare function Tree(props: TreeProps): JSX.Element;
export type AccordionProps = {
  items: readonly (Choice & { render: () => JSX.Element })[];
  value: UiValue<string | null>;
  onChange: (id: string | null) => void;
};
export declare function Accordion(props: AccordionProps): JSX.Element;
export type ListItemProps = {
  label: string;
  description?: string;
  leading?: JSX.Element;
  trailing?: JSX.Element;
  onPress?: () => void;
  disabled?: boolean;
  selected?: boolean;
};
export declare function ListItem(props: ListItemProps): JSX.Element;
export type KeyValueProps = { label: string; value: UiValue<string | number> };
export declare function KeyValue(props: KeyValueProps): JSX.Element;
export type TagProps = { label: string; tone?: BadgeTone; onRemove?: () => void };
export declare function Tag(props: TagProps): JSX.Element;
export type AvatarProps = { name: string; source?: ImageProps["src"]; size?: number };
export declare function Avatar(props: AvatarProps): JSX.Element;
export type BreadcrumbProps = {
  items: readonly Choice[];
  onSelect: (id: string) => void;
  label?: string;
};
export declare function Breadcrumb(props: BreadcrumbProps): JSX.Element;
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
export declare function TextField(props: TextFieldProps): JSX.Element;
export declare function TextArea(props: TextAreaProps): JSX.Element;
export type NumberFieldProps = FieldProps & {
  label: string;
  value: UiValue<number | null>;
  min?: number;
  max?: number;
  step?: number;
  onChange: (value: number | null) => void;
};
export declare function NumberField(props: NumberFieldProps): JSX.Element;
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
export declare function Slider(props: SliderProps): JSX.Element;
export declare function RangeSlider(props: RangeSliderProps): JSX.Element;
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
export declare function Select<T extends string>(props: SelectProps<T>): JSX.Element;
export declare function ComboBox<T extends string>(props: ComboBoxProps<T>): JSX.Element;
export type ThemeProviderProps = { value: UiValue<ThemeTokens>; children?: JSX.Element };
export declare function ThemeProvider(props: ThemeProviderProps): JSX.Element;
type Container = { children?: JSX.Element; style?: StyleProp<ViewStyle>; testID?: string };
export type GridProps = Container & { columns: number | string; rows?: string; gap?: number };
export declare function Grid(props: GridProps): JSX.Element;
export type SpacerProps = { size?: number };
export declare function Spacer(props: SpacerProps): JSX.Element;
export type DividerProps = { vertical?: boolean };
export declare function Divider(props: DividerProps): JSX.Element;
export type HeadingProps = {
  level?: 1 | 2 | 3 | 4;
  children: JSX.Element;
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
};
export declare function Heading(props: HeadingProps): JSX.Element;
export type ToolbarProps = Container & { label: string };
export type StatusBarProps = Container & { label?: string };
export declare function Toolbar(props: ToolbarProps): JSX.Element;
export declare function StatusBar(props: StatusBarProps): JSX.Element;
export type CardProps = Container & { onPress?: () => void; label?: string };
export declare function Card(props: CardProps): JSX.Element;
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
export declare function ScrollArea(props: ScrollAreaProps): JSX.Element;
export declare function ScrollList(props: ScrollListProps): JSX.Element;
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
export declare function SplitPane(props: SplitPaneProps): JSX.Element;
export type ModalProps = ModalContract<JSX.Element, StyleProp<ViewStyle>>;
export type DrawerProps = ModalProps & { side?: "left" | "right" | "bottom" };
export type AlertDialogProps = ModalProps & {
  message: string;
  onConfirm: () => void;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
};
export declare function Modal(props: ModalProps): JSX.Element;
export declare function Drawer(props: DrawerProps): JSX.Element;
export declare function AlertDialog(props: AlertDialogProps): JSX.Element;
type TriggerProps = {
  label: string;
  testID?: string;
  trigger?: JSX.Element;
  onOpenChange?: (open: boolean) => void;
};
export type PopoverProps = TriggerProps & {
  children: JSX.Element;
  placement?: Placement;
  open?: UiValue<boolean>;
};
export declare function Popover(props: PopoverProps): JSX.Element;
export type TooltipProps = {
  label: string;
  delay?: number;
  placement?: Placement;
  children: JSX.Element;
  testID?: string;
};
export declare function Tooltip(props: TooltipProps): JSX.Element;
export type DropdownMenuProps = TriggerProps & {
  items: readonly MenuEntry[];
  onSelect: (id: string) => void;
  disabled?: boolean;
};
export type ContextMenuProps = DropdownMenuProps;
export declare function DropdownMenu(props: DropdownMenuProps): JSX.Element;
export declare function ContextMenu(props: ContextMenuProps): JSX.Element;
export type BannerProps = {
  message: string;
  tone?: StatusTone;
  onDismiss?: () => void;
  testID?: string;
};
export declare function Banner(props: BannerProps): JSX.Element;
export type ToastQueue = {
  push: (toast: ToastMessage) => number;
  dismiss: (id: number) => void;
  items: () => readonly (ToastMessage & { id: number })[];
};
export declare function createToastQueue(): ToastQueue;
export type ToastProps = { queue: ToastQueue; limit?: number; testID?: string };
export declare function Toast(props: ToastProps): JSX.Element;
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
export declare function Stack(props: StackProps): JSX.Element;
export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";
export type BadgeProps = {
  label: string | (() => string);
  tone?: BadgeTone;
  testID?: string;
};
export declare function Badge(props: BadgeProps): JSX.Element;
export type MetricProps = {
  label: string;
  value: string | (() => string);
  testID?: string;
};
export declare function Metric(props: MetricProps): JSX.Element;
export type PanelProps = {
  title?: string;
  subtitle?: string;
  actions?: JSX.Element;
  header?: JSX.Element;
  footer?: JSX.Element;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
  testID?: string;
};
export declare function Panel(props: PanelProps): JSX.Element;
export type CollapsibleProps = {
  title: string;
  defaultOpen?: boolean;
  open?: UiValue<boolean>;
  onChange?: (open: boolean) => void;
  disabled?: boolean;
  testID?: string;
  children?: JSX.Element;
};
export declare function Collapsible(props: CollapsibleProps): JSX.Element;
export type DockPosition = "right" | "bottom";
export type DockPanelProps = {
  title: string;
  subtitle?: string;
  position: DockPosition | (() => DockPosition);
  onTogglePosition?: () => void;
  onClose?: () => void;
  headerExtra?: JSX.Element;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  children?: JSX.Element;
};
export declare function DockPanel(props: DockPanelProps): JSX.Element;
export type SpinnerProps = { size?: number; color?: string; label?: string };
export declare function Spinner(props: SpinnerProps): JSX.Element;
export type ProgressBarProps = { label: string; value?: UiValue<number>; indeterminate?: boolean };
export declare function ProgressBar(props: ProgressBarProps): JSX.Element;
export type SkeletonProps = { height?: number; width?: number };
export declare function Skeleton(props: SkeletonProps): JSX.Element;
export declare const ThemeContext: {
  (): ThemeTokens;
  Provider(props: { value: ThemeTokens; children?: JSX.Element }): JSX.Element;
};
export declare function useTheme(): ThemeTokens;
export declare function useUiSnapshot(ui: UiRuntime): Accessor<UiRuntimeSnapshot>;
export declare function useUiFocusScope(ui: UiRuntime): Accessor<UiFocusScope>;
