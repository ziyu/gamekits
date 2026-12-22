import type { CanvasRenderingContext2D as Pen, CanvasSize } from "@gamekits/ui-kit";
import type { Item } from "./items";
export const ink = {
  canvas: "#101c20",
  panel: "#192a2e",
  text: "#f6eacf",
  soft: "#b8c6bc",
  gold: "#edc77e",
  Common: "#8da995",
  Rare: "#68c7be",
  Relic: "#e4b46a"
};
function polygon(pen: Pen, points: readonly number[], color: string) {
  pen.fillStyle = color;
  pen.beginPath();
  pen.moveTo(points[0]!, points[1]!);
  for (let i = 2; i < points.length; i += 2) pen.lineTo(points[i]!, points[i + 1]!);
  pen.closePath();
  pen.fill();
}
export function drawItem(pen: Pen, item: Item) {
  const color = ink[item.grade],
    light = "#f6e7c3",
    shadow = "#2a5251";
  switch (item.kind) {
    case "flask":
      polygon(
        pen,
        [-7, -18, 7, -18, 7, -8, 17, 5, 16, 16, 9, 21, -10, 21, -17, 15, -17, 6, -7, -8],
        light
      );
      polygon(
        pen,
        [-12, 5, 12, 5, 14, 14, 7, 18, -8, 18, -14, 13],
        item.grade === "Rare" ? "#d86e56" : "#81a778"
      );
      pen.fillStyle = "#bd8d60";
      pen.fillRect(-8, -22, 16, 6);
      pen.fillStyle = "#ffffff";
      pen.fillRect(-8, 1, 3, 7);
      break;
    case "gem":
      polygon(pen, [0, -22, 16, -9, 19, 8, 0, 23, -18, 8, -14, -9], color);
      polygon(pen, [0, -22, 5, -6, 0, 23, -8, -5], light);
      polygon(pen, [5, -6, 16, -9, 19, 8, 0, 23], shadow);
      break;
    case "compass":
      pen.fillStyle = color;
      pen.beginPath();
      pen.arc(0, 0, 21, 0, Math.PI * 2);
      pen.fill();
      pen.fillStyle = "#2c4748";
      pen.beginPath();
      pen.arc(0, 0, 17, 0, Math.PI * 2);
      pen.fill();
      polygon(pen, [8, -14, 4, 4, -9, 15, -4, -4], light);
      polygon(pen, [8, -14, 4, 4, -4, -4], "#db7559");
      break;
    case "herb":
      pen.strokeStyle = light;
      pen.lineWidth = 2;
      pen.beginPath();
      pen.moveTo(-12, 20);
      pen.lineTo(10, -19);
      pen.stroke();
      for (let i = 0; i < 3; i++) {
        const y = 11 - i * 9,
          x = -9 + i * 5;
        polygon(pen, [x, y, x - 11, y - 1, x - 14, y - 10, x - 4, y - 6], color);
        polygon(pen, [x + 2, y - 2, x + 15, y - 7, x + 17, y - 15, x + 6, y - 10], "#69967f");
      }
      break;
    case "key":
      pen.strokeStyle = color;
      pen.lineWidth = 5;
      pen.beginPath();
      pen.arc(-7, -10, 9, 0, Math.PI * 2);
      pen.stroke();
      pen.beginPath();
      pen.moveTo(-3, -2);
      pen.lineTo(14, 18);
      pen.lineTo(19, 14);
      pen.moveTo(8, 10);
      pen.lineTo(14, 5);
      pen.stroke();
      break;
    case "scroll":
      polygon(
        pen,
        [-15, -19, 14, -17, 16, -12, 10, 14, 13, 19, -13, 18, -17, 13, -12, -12],
        "#ddbd85"
      );
      pen.strokeStyle = "#836144";
      pen.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        pen.beginPath();
        pen.moveTo(-7, -9 + i * 6);
        pen.lineTo(7 - i, -8 + i * 6);
        pen.stroke();
      }
      break;
  }
}
export function drawSlot(
  pen: Pen,
  size: CanvasSize,
  item: Item,
  selected: boolean,
  carried: boolean
) {
  const w = size.width,
    h = size.height;
  pen.fillStyle = selected ? "#345153" : "#203538";
  pen.fillRect(3, 3, w - 6, h - 6);
  pen.strokeStyle = selected ? ink.gold : ink[item.grade];
  pen.lineWidth = selected ? 3 : 1;
  pen.strokeRect(5, 5, w - 10, h - 10);
  pen.save();
  pen.translate(w / 2, h * 0.43);
  drawItem(pen, item);
  pen.restore();
  if (item.cooldown) {
    pen.fillStyle = "#101c2077";
    pen.fillRect(6, 6, (w - 12) * Math.min(1, item.cooldown / 3), h - 12);
  }
  pen.fillStyle = ink[item.grade];
  pen.fillRect(11, 11, carried ? 28 : 10, 3);
}
export function drawMap(pen: Pen, { width: w, height: h }: CanvasSize) {
  pen.fillStyle = ink.canvas;
  pen.fillRect(0, 0, w, h);
  pen.strokeStyle = "#223438";
  pen.lineWidth = 1;
  for (let band = 0; band < 14; band++) {
    pen.beginPath();
    for (let x = 0; x <= w + 8; x += 8) {
      const y = h * 0.65 + band * 11 + Math.sin(x / 91 + band * 0.16) * 28 + Math.cos(x / 48) * 10;
      if (x) pen.lineTo(x, y);
      else pen.moveTo(x, y);
    }
    pen.stroke();
  }
}
