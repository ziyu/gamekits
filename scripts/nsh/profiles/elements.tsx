import {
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
