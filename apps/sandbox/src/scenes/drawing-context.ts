type Gradient = { addColorStop(offset: number, color: string): void };

// The DOM and NSH canvases share these drawing operations. Their gradient and
// animated property types differ, but the scene only writes numbers and colors.
export type SceneCanvasContext = Pick<
  CanvasRenderingContext2D,
  | "arc"
  | "beginPath"
  | "bezierCurveTo"
  | "clearRect"
  | "closePath"
  | "ellipse"
  | "fillRect"
  | "font"
  | "lineCap"
  | "lineJoin"
  | "lineTo"
  | "moveTo"
  | "quadraticCurveTo"
  | "restore"
  | "rotate"
  | "save"
  | "setLineDash"
  | "shadowBlur"
  | "shadowColor"
  | "strokeRect"
  | "textAlign"
  | "textBaseline"
  | "translate"
> & {
  get fillStyle(): unknown;
  set fillStyle(value: string | Gradient);
  get strokeStyle(): unknown;
  set strokeStyle(value: string | Gradient);
  get lineWidth(): unknown;
  set lineWidth(value: number);
  get globalAlpha(): unknown;
  set globalAlpha(value: number);
  fill(): void;
  stroke(): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): Gradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number
  ): Gradient;
};
