import { Image, Text, View, type ImageProps, type TextProps, type ViewProps } from "nsh";

// Only direct SDK imports compile to intrinsic nodes. A forwarded component spreads all
// enumerable props before inserting children, which mounts a lazy child twice. Preserve
// reactive getters for the spread and let the intrinsic own the child subtree once.
const attributes: ProxyHandler<object> = {
  ownKeys: (props) => Object.keys(props).filter((key) => key !== "children")
};

function WindowView(props: ViewProps) {
  return <View {...new Proxy(props, attributes)}>{props.children}</View>;
}

function WindowText(props: TextProps) {
  return <Text {...new Proxy(props, attributes)}>{props.children}</Text>;
}

function WindowImage(props: ImageProps) {
  return <Image {...new Proxy(props, attributes)}>{props.children}</Image>;
}

export { WindowView as View, WindowText as Text, WindowImage as Image };
