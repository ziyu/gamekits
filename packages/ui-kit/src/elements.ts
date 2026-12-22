export type Accessor<T> = () => T;
export interface Signal<T> {
  (): T;
  set(value: T): void;
  update(update: (previous: T) => T): void;
}
export interface FocusTarget {
  focus(): void;
  blur(): void;
}
/** A target can supply its mounted node type for its own compilation. */
export interface UiHostTypes {}
type MountedNode = UiHostTypes extends { node: infer Node } ? Node : FocusTarget;
export type UiElement =
  | MountedNode
  | string
  | number
  | boolean
  | null
  | undefined
  | UiElement[]
  | (() => UiElement);
export declare namespace JSX {
  type Element = UiElement;
  interface ElementChildrenAttribute {
    children: unknown;
  }
  interface IntrinsicElements {}
}
export type Component<P> = (props: P) => UiElement;
export type StyleProp<T> = T | false | null | undefined | readonly StyleProp<T>[];
type Length = number | `${number}%`;
type Dimension = Length | "auto";
type Inset = number | `${number}%` | `env(${string})` | `calc(${string})`;
type Align = "flex-start" | "center" | "flex-end" | "stretch" | "baseline";
export interface ViewStyle {
  pointerEvents?: "auto" | "none" | "box-none" | "box-only";
  display?: "flex" | "grid" | "none";
  position?: "relative" | "absolute";
  left?: Dimension;
  right?: Dimension;
  top?: Dimension;
  bottom?: Dimension;
  width?: Dimension;
  height?: Dimension;
  minWidth?: Length;
  minHeight?: Length;
  maxWidth?: Length;
  maxHeight?: Length;
  flex?: number;
  flexGrow?: number;
  flexShrink?: number;
  flexBasis?: Dimension;
  flexDirection?: "row" | "column" | "row-reverse" | "column-reverse";
  flexWrap?: "wrap" | "nowrap" | "wrap-reverse";
  alignItems?: Align;
  alignSelf?: Align | "auto";
  justifyContent?:
    | "flex-start"
    | "center"
    | "flex-end"
    | "space-between"
    | "space-around"
    | "space-evenly";
  gap?: number;
  rowGap?: number;
  columnGap?: number;
  padding?: Inset;
  paddingVertical?: Inset;
  paddingHorizontal?: Inset;
  paddingLeft?: Inset;
  paddingRight?: Inset;
  paddingTop?: Inset;
  paddingBottom?: Inset;
  margin?: Inset;
  marginVertical?: Inset;
  marginHorizontal?: Inset;
  marginLeft?: Inset;
  marginRight?: Inset;
  marginTop?: Inset;
  marginBottom?: Inset;
  borderWidth?: number;
  borderLeftWidth?: number;
  borderRightWidth?: number;
  borderTopWidth?: number;
  borderBottomWidth?: number;
  borderRadius?: number;
  backgroundColor?: string;
  borderColor?: string;
  opacity?: number;
  overflow?: "visible" | "hidden";
  gridTemplateColumns?: string;
  gridTemplateRows?: string;
}
export interface TextStyle extends ViewStyle {
  color?: string;
  fontSize?: number;
  fontFamily?: string;
  fontVariant?:
    | string
    | ("small-caps" | "oldstyle-nums" | "lining-nums" | "tabular-nums" | "proportional-nums")[];
  fontWeight?:
    | "normal"
    | "bold"
    | "100"
    | "200"
    | "300"
    | "400"
    | "500"
    | "600"
    | "700"
    | "800"
    | "900";
  textAlign?: "left" | "center" | "right";
  lineHeight?: number;
  numberOfLines?: number;
  letterSpacing?: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface CanvasSize {
  width: number;
  height: number;
}
export interface Bounds {
  origin: Point;
  size: CanvasSize;
}
export interface ViewRef extends FocusTarget {
  measure(): Promise<{ bounds: Bounds; pagePosition: Point } | null>;
  reveal(options?: { vertical?: "start" | "end" | "center" | "nearest"; animated?: boolean }): void;
}
export interface InputRef extends ViewRef {
  setSelection(start: number, end?: number): void;
  insertText(text: string): void;
  commitComposition(): void;
}
export interface ScrollRef extends ViewRef {
  scrollTo(options: { x?: number; y?: number; animated?: boolean }): void;
  scrollToEnd(options?: { animated?: boolean }): void;
}
export interface KeyEvent {
  key: string;
  code: string;
  repeat: boolean;
  modifiers: { shift: boolean; alt: boolean; control: boolean; platform: boolean };
  defaultPrevented: boolean;
}
export interface PointerEvent {
  identifier: number;
  locationX: number;
  locationY: number;
  pageX: number;
  pageY: number;
}
export interface PressEvent {
  position: Point;
  clickCount: number;
}
export interface ScrollEvent {
  offset: Point;
  contentSize: CanvasSize;
  size: CanvasSize;
  zoomScale: number;
}
export interface ViewProps<S = ViewStyle, R = ViewRef> {
  children?: UiElement;
  style?: StyleProp<S>;
  ref?: (ref: R) => void;
  testID?: string;
  role?:
    | "none"
    | "button"
    | "link"
    | "search"
    | "textbox"
    | "image"
    | "imagebutton"
    | "keyboardkey"
    | "text"
    | "adjustable"
    | "header"
    | "summary"
    | "alert"
    | "checkbox"
    | "combobox"
    | "menu"
    | "menubar"
    | "menuitem"
    | "progressbar"
    | "radio"
    | "radiogroup"
    | "scrollbar"
    | "spinbutton"
    | "switch"
    | "tab"
    | "tablist"
    | "timer"
    | "toolbar"
    | "list"
    | "grid"
    | "table"
    | "row"
    | "cell"
    | "columnheader"
    | "rowgroup"
    | "listbox"
    | "option"
    | "group"
    | "region"
    | "navigation"
    | "tree"
    | "treeitem"
    | "menuitemcheckbox"
    | "menuitemradio"
    | "dialog"
    | "alertdialog"
    | "tabpanel";
  accessibilityLabel?: string;
  accessibilityDescription?: string;
  accessibilityState?: {
    selected?: boolean;
    disabled?: boolean;
    busy?: boolean;
    pressed?: boolean;
    current?: boolean | "page";
    expanded?: boolean;
  };
  focusable?: boolean;
  disabled?: boolean;
  captureKeys?: readonly string[];
  hoverStyle?: StyleProp<S>;
  activeStyle?: StyleProp<S>;
  focusVisibleStyle?: StyleProp<S>;
  disabledStyle?: StyleProp<S>;
  onFocus?: () => void;
  onBlur?: () => void;
  onLayout?: (event: { bounds: Bounds }) => void;
  onPress?: (event: PressEvent) => void;
  onPressDown?: (event: PressEvent) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onTouchStart?: (event: PointerEvent) => void;
  onTouchMove?: (event: PointerEvent) => void;
  onTouchEnd?: (event: PointerEvent) => void;
  onTouchCancel?: (event: PointerEvent) => void;
  onKeyDown?: (event: KeyEvent) => void;
  onKeyUp?: (event: KeyEvent) => void;
}
export interface TextProps extends ViewProps<TextStyle> {
  numberOfLines?: number;
  selectable?: boolean;
}
export interface ImageAsset {
  url: string;
  size: CanvasSize;
  scales?: number[];
}
export interface ImageProps extends ViewProps {
  src?: string | ImageAsset;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
}
export interface ScrollProps extends ViewProps<ViewStyle, ScrollRef> {
  contentStyle?: StyleProp<ViewStyle>;
  horizontal?: boolean;
  scrollbar?: boolean;
  contentOffset?: Point;
  onScroll?: (event: ScrollEvent) => void;
  onScrollEnd?: (event: { offset: Point }) => void;
  onScrollDragStart?: (event: { offset: Point }) => void;
  onScrollDragEnd?: (event: { offset: Point }) => void;
  onWheel?: (event: { delta: Point }) => void;
  scrollEventThrottle?: number;
}
export interface CanvasGradient {
  addColorStop(offset: number, color: string): void;
}
export interface CanvasRenderingContext2D {
  get fillStyle(): string | CanvasGradient | object;
  set fillStyle(value: string | CanvasGradient);
  get strokeStyle(): string | CanvasGradient | object;
  set strokeStyle(value: string | CanvasGradient);
  get lineWidth(): number | object;
  set lineWidth(value: number);
  font: string;
  get globalAlpha(): number | object;
  set globalAlpha(value: number);
  textAlign: "left" | "right" | "center" | "start" | "end";
  shadowBlur: number;
  shadowColor: string;
  lineCap: "butt" | "round" | "square";
  lineJoin: "round" | "bevel" | "miter";
  textBaseline: "top" | "hanging" | "middle" | "alphabetic" | "ideographic" | "bottom";
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CanvasGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number
  ): CanvasGradient;
  bezierCurveTo(cx1: number, cy1: number, cx2: number, cy2: number, x: number, y: number): void;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void;
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  fill(): void;
  stroke(): void;
  arc(
    x: number,
    y: number,
    radius: number,
    start: number,
    end: number,
    anticlockwise?: boolean
  ): void;
  ellipse(
    x: number,
    y: number,
    rx: number,
    ry: number,
    rotation: number,
    start: number,
    end: number,
    anticlockwise?: boolean
  ): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  strokeRect(x: number, y: number, width: number, height: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  setLineDash(segments: number[]): void;
  drawImage(image: string | ImageAsset, x: number, y: number, width: number, height: number): void;
}
export interface CanvasProps extends ViewProps {
  draw(context: CanvasRenderingContext2D, size: CanvasSize): void;
}
export interface InputProps extends ViewProps<TextStyle, InputRef> {
  value?: string;
  placeholder?: string;
  onChange?(event: { value: string }): void;
}
export interface DialogProps extends Pick<
  ViewProps,
  "testID" | "style" | "children" | "accessibilityLabel" | "accessibilityDescription"
> {
  role?: "dialog" | "alertdialog";
  open: boolean;
  onOpenChange?(event: { open: boolean }): void;
  backdropStyle?: StyleProp<ViewStyle>;
  autoFocus?: boolean;
  closeOnEscape?: boolean;
  closeOnBackdropPress?: boolean;
}
