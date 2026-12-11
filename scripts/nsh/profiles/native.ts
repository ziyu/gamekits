import { gpuView } from "nsh";
export { Frames } from "gamekits-nsh";
export const Surface = gpuView<{ slot: number }>("gamekits.viewport", { props: ["slot"] });
