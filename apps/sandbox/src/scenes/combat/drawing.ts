import type { CombatRangeObjectSnapshot, CombatRangeSnapshot } from "./runtime";

type RangeGradient = { addColorStop(offset: number, color: string): void };

type RangeContext = {
  get fillStyle(): unknown;
  set fillStyle(value: string | RangeGradient);
  get strokeStyle(): unknown;
  set strokeStyle(value: string);
  get lineWidth(): unknown;
  set lineWidth(value: number);
  get globalAlpha(): unknown;
  set globalAlpha(value: number);
  shadowBlur: number;
  shadowColor: string;
  font: string;
  textAlign: "start" | "end" | "left" | "right" | "center";
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  setLineDash(segments: number[]): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, radius: number, start: number, end: number): void;
  stroke(): void;
  fill(): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): RangeGradient;
  createRadialGradient(
    x0: number,
    y0: number,
    r0: number,
    x1: number,
    y1: number,
    r1: number
  ): RangeGradient;
};

export function drawRange(
  context: RangeContext,
  cssWidth: number,
  cssHeight: number,
  snapshot: CombatRangeSnapshot
): void {
  context.clearRect(0, 0, cssWidth, cssHeight);
  drawArena(context, cssWidth, cssHeight);
  for (const object of snapshot.objects) {
    drawObject(context, cssWidth, cssHeight, object);
  }
  for (const projectile of snapshot.projectiles) {
    const point = worldToScreen(cssWidth, cssHeight, projectile.x, projectile.y);
    const glow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, 18);
    glow.addColorStop(0, "rgba(155, 255, 232, 1)");
    glow.addColorStop(0.25, "rgba(85, 229, 205, .9)");
    glow.addColorStop(1, "rgba(85, 229, 205, 0)");
    context.fillStyle = glow;
    context.beginPath();
    context.arc(point.x, point.y, 18, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#effff9";
    context.fillRect(point.x - 5, point.y - 2, 14, 4);
  }
  drawCombatCues(context, cssWidth, cssHeight, snapshot);
}

function drawArena(context: RangeContext, width: number, height: number): void {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#111a18");
  gradient.addColorStop(0.55, "#0a1110");
  gradient.addColorStop(1, "#15120d");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(173, 214, 198, .075)";
  context.lineWidth = 1;
  for (let x = 0; x < width; x += 48) {
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x, height);
    context.stroke();
  }
  for (let y = 0; y < height; y += 48) {
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  for (const y of [1.2, -1.6]) {
    const start = worldToScreen(width, height, -6.2, y);
    const end = worldToScreen(width, height, 6.2, y);
    context.setLineDash([10, 10]);
    context.strokeStyle = "rgba(217, 179, 95, .2)";
    context.beginPath();
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
    context.stroke();
  }
  context.setLineDash([]);
}

function drawCombatCues(
  context: RangeContext,
  width: number,
  height: number,
  snapshot: CombatRangeSnapshot
): void {
  const objectsByActor = new Map(
    snapshot.objects.flatMap((object) =>
      object.actorId === undefined ? [] : ([[object.actorId, object]] as const)
    )
  );
  for (const cue of snapshot.cues) {
    const progress = Math.max(0, Math.min(1, (snapshot.elapsed - cue.startedAt) / cue.durationMs));
    const source =
      cue.sourceActorId === undefined ? undefined : objectsByActor.get(cue.sourceActorId);
    const target =
      cue.targetActorId === undefined ? undefined : objectsByActor.get(cue.targetActorId);
    const sourcePoint = source && worldToScreen(width, height, source.x, source.y);
    const targetPoint =
      cue.point === undefined
        ? target && worldToScreen(width, height, target.x, target.y)
        : worldToScreen(width, height, cue.point.x, cue.point.y);

    context.save();
    context.globalAlpha = Math.max(0, 1 - progress);
    if (cue.type === "combat.attack.melee" && sourcePoint) {
      context.strokeStyle = "#b8fff0";
      context.lineWidth = 8 - progress * 5;
      context.shadowBlur = 18;
      context.shadowColor = "#70ead2";
      context.beginPath();
      context.arc(sourcePoint.x + 28, sourcePoint.y, 48 + progress * 20, -1.15, 1.15);
      context.stroke();
    } else if (
      (cue.type === "combat.attack.hitscan" || cue.type === "combat.attack.cover") &&
      sourcePoint
    ) {
      const endpoint =
        targetPoint ??
        worldToScreen(
          width,
          height,
          cue.type === "combat.attack.cover" ? 0 : -3.35,
          cue.type === "combat.attack.cover" ? -1.6 : 1.2
        );
      const color = cue.type === "combat.attack.cover" ? "#ffb75a" : "#b8fff0";
      context.strokeStyle = color;
      context.lineWidth = 6 - progress * 4;
      context.shadowBlur = 16;
      context.shadowColor = color;
      context.beginPath();
      context.moveTo(sourcePoint.x, sourcePoint.y);
      context.lineTo(endpoint.x, endpoint.y);
      context.stroke();
      if (cue.type === "combat.attack.cover") {
        drawImpactBurst(context, endpoint.x, endpoint.y, progress, "#ffb75a");
      }
    } else if (cue.type === "combat.attack.area") {
      const center = worldToScreen(width, height, 1.2, 1.5);
      const radius = worldScale(width, height) * 1.45 * (0.55 + progress * 0.45);
      context.fillStyle = "rgba(104, 238, 209, .12)";
      context.strokeStyle = "#70ead2";
      context.lineWidth = 5 - progress * 3;
      context.shadowBlur = 18;
      context.shadowColor = "#70ead2";
      context.beginPath();
      context.arc(center.x, center.y, radius, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      const selectedActorIds = cue.selectedActorIds ?? [];
      context.setLineDash([5, 7]);
      context.strokeStyle = "rgba(240, 173, 82, .8)";
      context.lineWidth = 1.5;
      for (let index = 0; index < selectedActorIds.length; index += 1) {
        const actorId = selectedActorIds[index];
        const selected = actorId === undefined ? undefined : objectsByActor.get(actorId);
        if (selected === undefined) {
          continue;
        }
        const point = worldToScreen(width, height, selected.x, selected.y);
        context.beginPath();
        context.moveTo(center.x, center.y);
        context.lineTo(point.x, point.y);
        context.stroke();
        drawTargetLock(context, point.x, point.y, index + 1, progress);
      }
      context.setLineDash([]);
    } else if (
      (cue.type === "combat.attack.projectile" || cue.type === "combat.attack.heal") &&
      sourcePoint
    ) {
      drawImpactBurst(context, sourcePoint.x + 24, sourcePoint.y, progress, "#70ead2");
    } else if (cue.type === "combat.impact.damage" && targetPoint) {
      drawImpactBurst(context, targetPoint.x, targetPoint.y, progress, "#ffb75a");
    } else if (cue.type === "combat.impact.repair" && targetPoint) {
      drawRepairPulse(context, targetPoint.x, targetPoint.y, progress);
    }
    context.restore();
  }
}

function drawTargetLock(
  context: RangeContext,
  x: number,
  y: number,
  index: number,
  progress: number
): void {
  const size = 29 + progress * 8;
  const corner = 9;
  context.save();
  context.setLineDash([]);
  context.strokeStyle = "#ffc267";
  context.fillStyle = "#ffc267";
  context.lineWidth = 2.5 - progress;
  context.shadowBlur = 14;
  context.shadowColor = "#f0ad52";
  for (const [scaleX, scaleY] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1]
  ] as const) {
    const cornerX = x + size * scaleX;
    const cornerY = y + size * scaleY;
    context.beginPath();
    context.moveTo(cornerX - corner * scaleX, cornerY);
    context.lineTo(cornerX, cornerY);
    context.lineTo(cornerX, cornerY - corner * scaleY);
    context.stroke();
  }
  context.font = "700 10px SFMono-Regular, monospace";
  context.fillText(`LOCK ${String(index).padStart(2, "0")}`, x - size, y - size - 8);
  context.restore();
}

function drawImpactBurst(
  context: RangeContext,
  x: number,
  y: number,
  progress: number,
  color: string
): void {
  context.strokeStyle = color;
  context.lineWidth = 4 - progress * 2;
  context.shadowBlur = 20;
  context.shadowColor = color;
  const inner = 10 + progress * 16;
  const outer = 24 + progress * 34;
  for (let index = 0; index < 8; index += 1) {
    const angle = (Math.PI * 2 * index) / 8;
    context.beginPath();
    context.moveTo(x + Math.cos(angle) * inner, y + Math.sin(angle) * inner);
    context.lineTo(x + Math.cos(angle) * outer, y + Math.sin(angle) * outer);
    context.stroke();
  }
}

function drawRepairPulse(context: RangeContext, x: number, y: number, progress: number): void {
  context.strokeStyle = "#70ead2";
  context.fillStyle = "rgba(112, 234, 210, .13)";
  context.lineWidth = 4 - progress * 2;
  context.shadowBlur = 22;
  context.shadowColor = "#70ead2";
  for (const offset of [0, 18]) {
    context.beginPath();
    context.arc(x, y, 18 + offset + progress * 30, 0, Math.PI * 2);
    context.fill();
    context.stroke();
  }
}

function drawObject(
  context: RangeContext,
  width: number,
  height: number,
  object: CombatRangeObjectSnapshot
): void {
  const point = worldToScreen(width, height, object.x, object.y);
  const downed = (object.health ?? 1) <= 0;
  context.save();
  context.translate(point.x, point.y);
  context.globalAlpha = downed ? 0.34 : 1;

  if (object.role === "cover") {
    context.fillStyle = "#2d302b";
    context.strokeStyle = "#c08a45";
    context.lineWidth = 2;
    context.fillRect(-10, -42, 20, 84);
    context.strokeRect(-10, -42, 20, 84);
    for (let y = -31; y <= 31; y += 14) {
      context.fillStyle = y % 28 === 0 ? "#c08a45" : "#151714";
      context.fillRect(-7, y, 14, 6);
    }
    context.restore();
    return;
  }

  const cyan = object.team === "cyan";
  const accent = cyan ? "#70ead2" : "#f0ad52";
  context.shadowBlur = 22;
  context.shadowColor = accent;
  context.fillStyle = cyan ? "#183e38" : "#4b2d13";
  context.strokeStyle = accent;
  context.lineWidth = 2;
  context.rotate(object.role === "operator" ? Math.PI / 4 : 0);
  const size = object.role === "operator" ? 22 : 18;
  context.fillRect(-size, -size, size * 2, size * 2);
  context.strokeRect(-size, -size, size * 2, size * 2);
  context.shadowBlur = 0;
  context.fillStyle = accent;
  context.fillRect(-5, -5, 10, 10);
  context.rotate(object.role === "operator" ? -Math.PI / 4 : 0);

  context.fillStyle = "rgba(5, 8, 7, .78)";
  context.fillRect(-45, 31, 90, 20);
  context.fillStyle = "#e9eee9";
  context.font = "700 10px 'Avenir Next Condensed', sans-serif";
  context.textAlign = "center";
  context.fillText(object.label.toUpperCase(), 0, 44);
  context.restore();
}

function worldToScreen(width: number, height: number, x: number, y: number) {
  const scale = worldScale(width, height);
  return {
    x: width / 2 + x * scale,
    y: height / 2 - y * scale
  };
}

function worldScale(width: number, height: number): number {
  return Math.min(width / 15, height / 8);
}
