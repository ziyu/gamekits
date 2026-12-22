import {
  computed,
  Image,
  Scroll,
  Text,
  View,
  type ImageProps,
  type ScrollProps,
  type TextProps as NativeTextProps,
  type ViewProps
} from "nsh";

// Only direct SDK imports compile to intrinsic nodes. A forwarded component spreads all
// enumerable props before inserting children, which mounts a lazy child twice. Preserve
// reactive getters for the spread and let the intrinsic own the child subtree once.
const attributes: ProxyHandler<object> = {
  ownKeys: (props) => Object.keys(props).filter((key) => key !== "children")
};

function WindowView(props: ViewProps) {
  return <View {...new Proxy(props, attributes)}>{props.children}</View>;
}

export type TextProps = NativeTextProps & { numberOfLines?: number };
const textAttributes: ProxyHandler<TextProps> = {
  ownKeys: (props) =>
    Object.keys(props).filter(
      (key) => key !== "children" && key !== "style" && key !== "numberOfLines"
    )
};

function WindowText(props: TextProps) {
  return (
    <Text
      {...new Proxy(props, textAttributes)}
      style={[
        props.style,
        props.numberOfLines === undefined ? null : { numberOfLines: props.numberOfLines }
      ]}
    >
      {props.children}
    </Text>
  );
}

function WindowImage(props: ImageProps) {
  return <Image {...new Proxy(props, attributes)}>{props.children}</Image>;
}

function WindowScroll(props: ScrollProps) {
  return <Scroll {...new Proxy(props, attributes)}>{props.children}</Scroll>;
}

export { WindowView as View, WindowText as Text, WindowImage as Image, WindowScroll as Scroll };
export { Canvas, cleanup, computed, effect, keymap, signal } from "nsh";
export { Dialog, Input } from "nsh/base";
import type { JSX } from "nsh";

function Conditional<T>(props: {
  when: T;
  else?: JSX.Element;
  children?: JSX.Element | ((value: () => NonNullable<T>) => JSX.Element);
}) {
  return (
    <If when={props.when} else={props.else}>
      {(value) => {
        const child = props.children;
        // A nested condition is itself an accessor. Its first read must be
        // tracked, while a render callback must be mounted only once per value.
        return typeof child === "function" ? computed(() => child(value)) : child;
      }}
    </If>
  );
}

function KeyedList<T>(props: {
  of: readonly T[];
  key?: ((item: T, index: number) => unknown) | "index";
  children: (item: () => T, index: () => number) => JSX.Element;
}) {
  return (
    <Each of={props.of} key={props.key ?? ((item: T) => item)}>
      {(item, index) => props.children(item, index)}
    </Each>
  );
}
export { Conditional as If, KeyedList as Each };
