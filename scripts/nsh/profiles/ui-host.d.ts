import type { ViewRef as NativeViewRef } from "nsh";
import "../../../packages/ui-kit/src/elements";

declare module "../../../packages/ui-kit/src/elements" {
  interface UiHostTypes {
    node: NativeViewRef;
  }
}
