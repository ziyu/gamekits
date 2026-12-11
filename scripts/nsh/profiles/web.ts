import { host, nativeComponent } from "nsh";
export const Surface = nativeComponent<{ slot: number }>("gamekits.viewport", { props: ["slot"] });
let next = 0;
export const Frames = {
  open: (shader: string, vertices: number) => {
    const id = ++next;
    host.post("viewport.open", { slot: id, shader, vertices });
    return id;
  },
  submit: (slot: number, angle: number, flags: number) =>
    host.post("viewport.frame", { slot, angle, flags }),
  close: (slot: number) => host.post("viewport.close", { slot })
};
