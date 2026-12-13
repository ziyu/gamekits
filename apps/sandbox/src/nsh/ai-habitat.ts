import type { CanvasRenderingContext2D, CanvasSize } from "nsh";
import { activityBubbleLabel, periodKey, resourceLabel } from "sandbox-domain";
import type { AiLabSnapshot } from "../scenes/ai-lab/types";
import { textures } from "sandbox-ai-art";

const {
  berries,
  clover,
  hedgehog,
  mouse,
  mushrooms,
  rabbit,
  rock,
  seeds,
  shelter,
  squirrel,
  water
} = textures;
const terrain = {
  dawn: textures["terrain-dawn"],
  day: textures["terrain-day"],
  dusk: textures["terrain-dusk"],
  night: textures["terrain-night"]
};
const alert = textures["terrain-alert"];
export const animalArt = { rabbit, squirrel, hedgehog, mouse };
const resourceArt = {
  berries,
  clover,
  seeds,
  mushrooms,
  pond: water,
  spring: water,
  burrow: shelter,
  "hollow-log": shelter
};
const obstacleArt = { "fallen-log": textures["fallen-log"], rock };
const animalRadius = 25;

export function drawHabitat(
  ctx: CanvasRenderingContext2D,
  { width, height }: CanvasSize,
  snapshot: AiLabSnapshot
) {
  const x = (coordinate: number) => (coordinate * width) / 100;
  const y = (coordinate: number) => (coordinate * height) / 100;
  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(
    snapshot.forestAlert ? alert : terrain[periodKey(snapshot.dayProgress)],
    0,
    0,
    width,
    height
  );
  for (const animal of snapshot.animals) {
    if (animal.id !== snapshot.selectedId && !snapshot.forestAlert && !snapshot.routeSurgeActive)
      continue;
    const points =
      animal.routePoints.length < 2 && animal.targetX !== undefined && animal.targetY !== undefined
        ? [{ x: animal.targetX, y: animal.targetY }]
        : animal.routePoints;
    if (!points.length) continue;
    ctx.strokeStyle = animal.routeMode === "detour" ? "#f4c270" : "#e8e4b3";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(x(animal.x), y(animal.y));
    for (const point of points) ctx.lineTo(x(point.x), y(point.y));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.textAlign = "center";
  ctx.font = "600 10px sans-serif";
  for (const resource of snapshot.resources) {
    const px = x(resource.x);
    const py = y(resource.y);
    const stock = Math.min(1, resource.amount / Math.max(1, resource.capacity));
    ctx.globalAlpha = resource.kind !== "shelter" && stock < 0.24 ? 0.56 : 1;
    ctx.drawImage(resourceArt[resource.variant], px - 23, py - 31, 46, 46);
    ctx.fillStyle = "#2f4931";
    ctx.fillText(resourceLabel(resource.variant), px, py + 14);
    if (resource.kind !== "shelter") {
      ctx.fillStyle = "#ece8c7";
      ctx.fillRect(px - 11, py + 18, 22, 3);
      ctx.fillStyle = resource.kind === "water" ? "#4c91a0" : "#5e8957";
      ctx.fillRect(px - 11, py + 18, 22 * stock, 3);
    }
  }
  for (const obstacle of snapshot.obstacles) {
    const px = x(obstacle.x);
    const py = y(obstacle.y);
    const w = Math.max(34, x(obstacle.width));
    const h = Math.max(18, y(obstacle.height));
    ctx.globalAlpha = obstacle.enabled ? 1 : 0.22;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(((obstacle.kind === "rock" ? 5 : -9) * Math.PI) / 180);
    ctx.drawImage(obstacleArt[obstacle.kind], -w * 0.6, -h, w * 1.2, h * 2);
    ctx.restore();
    ctx.fillStyle = "#2f4931";
    ctx.fillText(obstacle.label, px, py + h / 2 + 11);
  }
  ctx.globalAlpha = 1;
  for (const echo of snapshot.checkpointEchoes) {
    ctx.strokeStyle = "#eee6b9";
    ctx.beginPath();
    ctx.arc(x(echo.x), y(echo.y), 18, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const animal of snapshot.animals) {
    const px = x(animal.x);
    const py = y(animal.y);
    const selected = animal.id === snapshot.selectedId;
    const bob = Math.sin((snapshot.elapsed / 1100) * Math.PI) * 2;
    if (selected) {
      ctx.strokeStyle = "#ffe7a5";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, animalRadius, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(px, py + bob);
    if (animal.velocityX < -0.05) ctx.scale(-1, 1);
    ctx.drawImage(animalArt[animal.species], -38, -38, 76, 76);
    ctx.restore();
    if (selected || snapshot.animals.length <= 24) {
      ctx.fillStyle = "#fbf4d1";
      ctx.fillText(animal.name, px, py + 27);
      ctx.fillStyle = "#2f4931";
      ctx.fillText(activityBubbleLabel(animal.activity, animal.behaviorPhase), px, py - 22);
    }
  }
}

export function pickHabitat(
  snapshot: AiLabSnapshot,
  width: number,
  height: number,
  x: number,
  y: number
) {
  let id: string | undefined;
  let closest = animalRadius ** 2;
  for (const animal of snapshot.animals) {
    const distance = (x - (animal.x * width) / 100) ** 2 + (y - (animal.y * height) / 100) ** 2;
    if (distance <= closest) {
      id = animal.id;
      closest = distance;
    }
  }
  if (id) return { kind: "animal", id } as const;
  for (const obstacle of snapshot.obstacles) {
    if (
      Math.abs(x - (obstacle.x * width) / 100) <= Math.max(17, (obstacle.width * width) / 200) &&
      Math.abs(y - (obstacle.y * height) / 100) <= Math.max(9, (obstacle.height * height) / 200)
    ) {
      return { kind: "obstacle", id: obstacle.id } as const;
    }
  }
}
