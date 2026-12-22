import "../../../packages/ui-kit/src/contract";

declare module "../../../packages/ui-kit/src/contract" {
  interface ViewportSurface {
    readonly slot: number;
  }
}
