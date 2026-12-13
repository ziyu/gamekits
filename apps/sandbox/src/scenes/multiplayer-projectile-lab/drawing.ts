import type { SceneCanvasContext as CanvasRenderingContext2D } from "../drawing-context";
import { getMultiplayerProjectileWeapon, type MultiplayerProjectileVisualKind } from "./arsenal";
import { MULTIPLAYER_PROJECTILE_OBSTACLES, MULTIPLAYER_PROJECTILE_WORLD } from "./battlefield";
import type {
  MultiplayerProjectileLabLaneSample,
  MultiplayerProjectileLabSnapshot,
  MultiplayerProjectileLabTargetSnapshot
} from "./runtime";

export function describeCorrection(snapshot: MultiplayerProjectileLabSnapshot): string {
  const physics = snapshot.shots.at(-1)?.physicsReconciliation;
  if (physics !== undefined) {
    if (physics.status === "membership-mismatch") {
      return "ISLAND DEFERRED";
    }
    if (physics.status === "history-overflow") {
      return "HISTORY MISS";
    }
    if (physics.status === "stale-generation") {
      return "STALE ISLAND";
    }
    if (physics.status === "confirmed") {
      return `ISLAND CONFIRMED · ${physics.replayedTicks}T`;
    }
    return `ISLAND CORRECTED ${physics.correctionMagnitude.toFixed(2)}U · ${physics.replayedTicks}T`;
  }
  const result = snapshot.reconciliation;
  if (result === undefined) {
    return "WAITING";
  }
  if (result.status === "pending") {
    return "IN FLIGHT";
  }
  if (result.status === "confirmed") {
    return "CONFIRMED";
  }
  const error = Number.isFinite(result.finishPositionError)
    ? result.finishPositionError.toFixed(2)
    : "∞";
  return `CORRECTED ${error}U`;
}

export function formatBytes(value: number): string {
  if (value < 1_024) {
    return `${value} B`;
  }
  if (value < 1_024 * 1_024) {
    return `${(value / 1_024).toFixed(1)} KB`;
  }
  return `${(value / (1_024 * 1_024)).toFixed(1)} MB`;
}

type CanvasViewport = {
  left: number;
  top: number;
  width: number;
  height: number;
  x(value: number): number;
  y(value: number): number;
};

export function drawProjectileBattlefield(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  context.clearRect(0, 0, width, height);
  const viewport = createCanvasViewport(width, height);
  drawTerrain(context, width, height, viewport);
  drawAimLine(context, viewport, snapshot);
  for (const obstacle of MULTIPLAYER_PROJECTILE_OBSTACLES) {
    drawObstacle(context, viewport, obstacle);
  }
  if (snapshot.faultInjection) {
    drawAuthorityDesyncCover(context, viewport);
  }
  for (const target of snapshot.targets) {
    drawTarget(context, viewport, target, snapshot.tick);
  }
  drawShooter(context, viewport, snapshot);
  drawProjectiles(context, viewport, snapshot);
  drawCanvasHud(context, width, height, snapshot);
}

function createCanvasViewport(width: number, height: number): CanvasViewport {
  const left = 34;
  const top = 34;
  const drawWidth = width - 68;
  const drawHeight = height - 68;
  return {
    left,
    top,
    width: drawWidth,
    height: drawHeight,
    x: (value) => left + (value / MULTIPLAYER_PROJECTILE_WORLD.width) * drawWidth,
    y: (value) => top + (value / MULTIPLAYER_PROJECTILE_WORLD.height) * drawHeight
  };
}

function drawTerrain(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  viewport: CanvasViewport
): void {
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, "#20231f");
  gradient.addColorStop(0.55, "#151a19");
  gradient.addColorStop(1, "#111514");
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);

  context.fillStyle = "rgba(212, 164, 94, 0.055)";
  context.beginPath();
  context.moveTo(viewport.x(0), viewport.y(31));
  context.lineTo(viewport.x(120), viewport.y(25));
  context.lineTo(viewport.x(120), viewport.y(48));
  context.lineTo(viewport.x(0), viewport.y(43));
  context.closePath();
  context.fill();

  context.strokeStyle = "rgba(196, 183, 151, 0.065)";
  context.lineWidth = 1;
  for (let x = 0; x <= MULTIPLAYER_PROJECTILE_WORLD.width; x += 6) {
    context.beginPath();
    context.moveTo(viewport.x(x), viewport.top);
    context.lineTo(viewport.x(x), viewport.top + viewport.height);
    context.stroke();
  }
  for (let y = 0; y <= MULTIPLAYER_PROJECTILE_WORLD.height; y += 6) {
    context.beginPath();
    context.moveTo(viewport.left, viewport.y(y));
    context.lineTo(viewport.left + viewport.width, viewport.y(y));
    context.stroke();
  }

  const craters = [
    { x: 35, y: 20, radius: 3.8 },
    { x: 57, y: 63, radius: 5.2 },
    { x: 91, y: 42, radius: 4.4 },
    { x: 27, y: 59, radius: 2.7 }
  ];
  for (const crater of craters) {
    const radius = (crater.radius / MULTIPLAYER_PROJECTILE_WORLD.width) * viewport.width;
    context.fillStyle = "rgba(0, 0, 0, 0.18)";
    context.beginPath();
    context.ellipse(
      viewport.x(crater.x),
      viewport.y(crater.y),
      radius,
      radius * 0.55,
      -0.2,
      0,
      Math.PI * 2
    );
    context.fill();
    context.strokeStyle = "rgba(190, 154, 101, 0.12)";
    context.stroke();
  }

  context.strokeStyle = "rgba(255, 199, 106, 0.18)";
  context.setLineDash([7, 10]);
  context.beginPath();
  context.moveTo(viewport.x(4), viewport.y(36));
  context.lineTo(viewport.x(118), viewport.y(36));
  context.stroke();
  context.setLineDash([]);
}

function drawAimLine(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  const target = snapshot.targets.find((entry) => entry.id === snapshot.selectedTargetId);
  if (target === undefined || !target.alive) {
    return;
  }
  context.save();
  context.strokeStyle = "rgba(255, 209, 102, 0.26)";
  context.lineWidth = 1;
  context.setLineDash([3, 8]);
  context.beginPath();
  context.moveTo(
    viewport.x(MULTIPLAYER_PROJECTILE_WORLD.muzzle.x),
    viewport.y(MULTIPLAYER_PROJECTILE_WORLD.muzzle.y)
  );
  context.lineTo(viewport.x(target.position.x), viewport.y(target.position.y));
  context.stroke();
  context.restore();
}

function drawObstacle(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  obstacle: (typeof MULTIPLAYER_PROJECTILE_OBSTACLES)[number]
): void {
  const width = (obstacle.width / MULTIPLAYER_PROJECTILE_WORLD.width) * viewport.width;
  const height = (obstacle.height / MULTIPLAYER_PROJECTILE_WORLD.height) * viewport.height;
  const x = viewport.x(obstacle.position.x) - width / 2;
  const y = viewport.y(obstacle.position.y) - height / 2;
  context.fillStyle = "rgba(0, 0, 0, 0.3)";
  context.fillRect(x + 7, y + 9, width, height);
  context.fillStyle =
    obstacle.kind === "container" ? "#39413d" : obstacle.kind === "relay" ? "#343936" : "#4a4539";
  context.fillRect(x, y, width, height);
  context.strokeStyle = "#726b57";
  context.lineWidth = 1;
  context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
  context.strokeStyle = "rgba(226, 192, 126, 0.2)";
  for (let offset = 8; offset < width; offset += 12) {
    context.beginPath();
    context.moveTo(x + offset, y + 2);
    context.lineTo(x + offset, y + height - 2);
    context.stroke();
  }
  context.fillStyle = "rgba(240, 213, 165, 0.45)";
  context.font = "600 8px 'IBM Plex Mono', monospace";
  context.fillText(obstacle.label.toUpperCase(), x + 5, y - 6);
}

function drawAuthorityDesyncCover(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport
): void {
  const cover = MULTIPLAYER_PROJECTILE_WORLD.authorityDesyncCover;
  const width = (cover.width / MULTIPLAYER_PROJECTILE_WORLD.width) * viewport.width;
  const height = (cover.height / MULTIPLAYER_PROJECTILE_WORLD.height) * viewport.height;
  const x = viewport.x(cover.position.x) - width / 2;
  const y = viewport.y(cover.position.y) - height / 2;
  context.save();
  context.fillStyle = "rgba(255, 91, 73, 0.08)";
  context.strokeStyle = "rgba(255, 105, 85, 0.8)";
  context.setLineDash([4, 4]);
  context.fillRect(x, y, width, height);
  context.strokeRect(x, y, width, height);
  context.setLineDash([]);
  context.fillStyle = "#ff7563";
  context.font = "700 9px 'IBM Plex Mono', monospace";
  context.fillText("AUTHORITY-ONLY COVER", x - 31, y - 8);
  context.restore();
}

function drawTarget(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  target: MultiplayerProjectileLabTargetSnapshot,
  tick: number
): void {
  const x = viewport.x(target.position.x);
  const y = viewport.y(target.position.y);
  const radius = Math.max(
    13,
    (target.radius / MULTIPLAYER_PROJECTILE_WORLD.width) * viewport.width
  );
  const hitFlash = target.hitAgeTicks !== undefined && target.hitAgeTicks < 8;
  context.save();
  context.translate(x, y);
  if (!target.alive) {
    context.fillStyle = "rgba(0, 0, 0, 0.38)";
    context.beginPath();
    context.ellipse(3, 8, radius * 1.2, radius * 0.45, 0, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#665b50";
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(-radius * 0.7, -radius * 0.5);
    context.lineTo(radius * 0.75, radius * 0.55);
    context.moveTo(radius * 0.7, -radius * 0.55);
    context.lineTo(-radius * 0.7, radius * 0.55);
    context.stroke();
    context.restore();
    return;
  }

  context.fillStyle = "rgba(0, 0, 0, 0.45)";
  context.beginPath();
  context.ellipse(4, radius * 0.66, radius * 1.15, radius * 0.43, 0, 0, Math.PI * 2);
  context.fill();

  if (target.id === "target.drone") {
    context.strokeStyle = hitFlash ? "#fff5d6" : "#c95745";
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(-radius * 1.15, 0);
    context.lineTo(radius * 1.15, 0);
    context.stroke();
    context.fillStyle = hitFlash ? "#fff5d6" : "#713d35";
    context.beginPath();
    context.ellipse(0, 0, radius * 0.65, radius * 0.46, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#ff5d49";
    context.beginPath();
    context.arc(0, 0, 3, 0, Math.PI * 2);
    context.fill();
  } else {
    context.fillStyle = hitFlash ? "#fff2cf" : target.armor === "heavy" ? "#6b3d35" : "#57342f";
    context.beginPath();
    context.arc(0, -radius * 0.2, radius * 0.66, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = "#bd5b49";
    context.lineWidth = target.armor === "heavy" ? 5 : 3;
    context.stroke();
    context.strokeStyle = "#c86b52";
    context.lineWidth = 4;
    context.beginPath();
    context.moveTo(-radius * 0.36, radius * 0.38);
    context.lineTo(-radius * 0.7, radius * 0.9);
    context.moveTo(radius * 0.36, radius * 0.38);
    context.lineTo(radius * 0.7, radius * 0.9);
    context.stroke();
    context.strokeStyle = "#8a4d3f";
    context.lineWidth = 5;
    context.beginPath();
    context.moveTo(-radius * 0.18, -radius * 0.24);
    context.lineTo(-radius * 1.15, -radius * 0.42);
    context.stroke();
  }

  if (target.selected) {
    const pulse = 1 + Math.sin(tick * 0.12) * 0.08;
    context.strokeStyle = "#ffd166";
    context.lineWidth = 1.5;
    context.setLineDash([6, 5]);
    context.beginPath();
    context.arc(0, 0, radius * 1.65 * pulse, 0, Math.PI * 2);
    context.stroke();
    context.setLineDash([]);
    drawTargetBrackets(context, radius * 1.35);
  }
  context.restore();

  const barWidth = 76;
  const barY = y - radius - 25;
  context.fillStyle = "rgba(0, 0, 0, 0.65)";
  context.fillRect(x - barWidth / 2, barY, barWidth, 4);
  context.fillStyle = target.health / target.maxHealth > 0.35 ? "#dc6b54" : "#ffb24c";
  context.fillRect(x - barWidth / 2, barY, barWidth * (target.health / target.maxHealth), 4);
  context.fillStyle = target.selected ? "#f6ddb1" : "rgba(230, 213, 184, 0.72)";
  context.font = "700 9px 'IBM Plex Mono', monospace";
  context.textAlign = "center";
  context.fillText(target.callsign, x, barY - 7);
  context.textAlign = "start";
}

function drawTargetBrackets(context: CanvasRenderingContext2D, radius: number): void {
  context.strokeStyle = "#ffd166";
  context.lineWidth = 2;
  const size = 8;
  for (const [x, y, sx, sy] of [
    [-radius, -radius, 1, 1],
    [radius, -radius, -1, 1],
    [-radius, radius, 1, -1],
    [radius, radius, -1, -1]
  ] as const) {
    context.beginPath();
    context.moveTo(x, y + sy * size);
    context.lineTo(x, y);
    context.lineTo(x + sx * size, y);
    context.stroke();
  }
}

function drawShooter(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  const position = MULTIPLAYER_PROJECTILE_WORLD.shooter.position;
  const x = viewport.x(position.x);
  const y = viewport.y(position.y);
  const latestShot = snapshot.shots.at(-1);
  const muzzleFlash = latestShot !== undefined && snapshot.tick - latestShot.firedAtTick < 4;
  context.save();
  context.translate(x, y);
  context.fillStyle = "rgba(0, 0, 0, 0.5)";
  context.beginPath();
  context.ellipse(4, 16, 25, 8, 0, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#38584f";
  context.beginPath();
  context.arc(0, 0, 17, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = "#67c6a8";
  context.lineWidth = 3;
  context.stroke();
  context.fillStyle = "#182b27";
  context.beginPath();
  context.arc(0, 0, 8, 0, Math.PI * 2);
  context.fill();
  context.rotate(snapshot.aimAngle);
  context.strokeStyle = "#8bd0b8";
  context.lineWidth = 7;
  context.beginPath();
  context.moveTo(2, 0);
  context.lineTo(33, 0);
  context.stroke();
  context.strokeStyle = "#263e38";
  context.lineWidth = 3;
  context.beginPath();
  context.moveTo(12, 0);
  context.lineTo(38, 0);
  context.stroke();
  if (muzzleFlash) {
    context.fillStyle = "#ffe49b";
    context.beginPath();
    context.moveTo(38, 0);
    context.lineTo(51, -8);
    context.lineTo(47, 0);
    context.lineTo(51, 8);
    context.closePath();
    context.fill();
  }
  context.restore();

  context.fillStyle = "#8ef0cc";
  context.font = "700 10px 'IBM Plex Mono', monospace";
  context.textAlign = "center";
  context.fillText("VANGUARD-7 / OWNER", x, y - 30);
  context.textAlign = "start";
}

function drawProjectiles(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  for (const shot of snapshot.shots) {
    const weapon = getMultiplayerProjectileWeapon(shot.weaponId);
    if (shot.owner !== undefined && projectileSampleIsVisible(shot.owner, snapshot.tick)) {
      drawProjectileSample(
        context,
        viewport,
        shot.owner,
        snapshot.tick,
        weapon.visualKind,
        weapon.color,
        weapon.glow
      );
    }
    if (shot.authority !== undefined) {
      drawNetworkGhost(context, viewport, shot.authority, "#ff9f43", "authority");
    }
    if (shot.remote !== undefined) {
      drawNetworkGhost(context, viewport, shot.remote, "#75a7ff", "remote");
    }
  }
}

function drawProjectileSample(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  sample: MultiplayerProjectileLabLaneSample,
  tick: number,
  kind: MultiplayerProjectileVisualKind,
  color: string,
  glow: string
): void {
  const x = viewport.x(sample.position.x);
  const y = viewport.y(sample.position.y);
  const previousX = viewport.x(sample.previousPosition.x);
  const previousY = viewport.y(sample.previousPosition.y);
  context.save();
  if (kind === "rocket") {
    context.strokeStyle = "rgba(203, 192, 167, 0.32)";
    context.lineWidth = 6;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(previousX, previousY);
    context.lineTo(x, y);
    context.stroke();
  } else if (kind === "physical") {
    const gradient = context.createLinearGradient(previousX, previousY, x, y);
    gradient.addColorStop(0, "rgba(65, 141, 255, 0)");
    gradient.addColorStop(1, "rgba(134, 185, 255, 0.9)");
    context.strokeStyle = gradient;
    context.lineWidth = 4;
    context.lineCap = "round";
    context.beginPath();
    context.moveTo(previousX, previousY);
    context.lineTo(x, y);
    context.stroke();
  } else {
    context.strokeStyle = color;
    context.globalAlpha = kind === "pellet" ? 0.55 : 0.82;
    context.lineWidth = kind === "tracer" ? 3 : 2;
    context.beginPath();
    context.moveTo(previousX, previousY);
    context.lineTo(x, y);
    context.stroke();
  }
  context.globalAlpha = 1;
  context.shadowColor = glow;
  context.shadowBlur = kind === "plasma" ? 20 : 10;
  context.fillStyle = color;
  if (kind === "rocket") {
    const angle = Math.atan2(y - previousY, x - previousX);
    context.translate(x, y);
    context.rotate(angle);
    context.fillRect(-8, -3, 16, 6);
    context.fillStyle = "#ffe0a2";
    context.beginPath();
    context.moveTo(-8, 0);
    context.lineTo(-15, -4);
    context.lineTo(-15, 4);
    context.closePath();
    context.fill();
  } else if (kind === "physical") {
    const angle = Math.atan2(y - previousY, x - previousX);
    context.translate(x, y);
    context.rotate(angle + tick * 0.24);
    context.fillStyle = "#d9e8ff";
    context.fillRect(-6, -3, 12, 6);
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.strokeRect(-7, -4, 14, 8);
    context.strokeStyle = "rgba(134, 185, 255, 0.54)";
    context.lineWidth = 1;
    context.beginPath();
    context.arc(0, 0, 11, 0, Math.PI * 2);
    context.stroke();
  } else {
    context.beginPath();
    context.arc(x, y, kind === "plasma" ? 7 : kind === "pellet" ? 2.5 : 3.5, 0, Math.PI * 2);
    context.fill();
    if (kind === "plasma") {
      context.strokeStyle = "rgba(220, 255, 245, 0.9)";
      context.lineWidth = 1;
      context.beginPath();
      context.arc(x, y, 10, 0, Math.PI * 2);
      context.stroke();
    }
  }
  context.restore();

  if (sample.finished && projectileSampleIsVisible(sample, tick)) {
    context.save();
    context.strokeStyle = color;
    context.globalAlpha = 0.62;
    context.lineWidth = 2;
    context.beginPath();
    context.arc(x, y, kind === "rocket" ? 27 : kind === "plasma" ? 18 : 11, 0, Math.PI * 2);
    context.stroke();
    context.restore();
  }
}

function projectileSampleIsVisible(
  sample: MultiplayerProjectileLabLaneSample,
  tick: number
): boolean {
  return sample.active || (sample.finishTick !== undefined && tick - sample.finishTick <= 24);
}

function drawNetworkGhost(
  context: CanvasRenderingContext2D,
  viewport: CanvasViewport,
  sample: MultiplayerProjectileLabLaneSample,
  color: string,
  kind: "authority" | "remote"
): void {
  if (!sample.active) {
    return;
  }
  const x = viewport.x(sample.position.x);
  const y = viewport.y(sample.position.y);
  context.save();
  context.strokeStyle = color;
  context.globalAlpha = kind === "authority" ? 0.72 : 0.5;
  context.lineWidth = 1.5;
  if (kind === "authority") {
    context.setLineDash([3, 3]);
    context.beginPath();
    context.arc(x, y, 7, 0, Math.PI * 2);
    context.stroke();
  } else {
    context.translate(x, y);
    context.rotate(Math.PI / 4);
    context.strokeRect(-4, -4, 8, 8);
  }
  context.restore();
}

function drawCanvasHud(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  context.fillStyle = "rgba(9, 12, 11, 0.72)";
  context.fillRect(16, 15, 178, 26);
  context.fillStyle = "#87e1c1";
  context.font = "700 10px 'IBM Plex Mono', monospace";
  context.fillText(`OWNER // TICK ${snapshot.tick}`, 26, 32);

  context.fillStyle = "rgba(9, 12, 11, 0.72)";
  context.fillRect(width - 202, 15, 186, 26);
  context.fillStyle = snapshot.faultInjection ? "#ff7563" : "#d9c7a6";
  context.fillText(
    snapshot.faultInjection ? "WORLD STATE // DIVERGED" : `NETWORK // ${snapshot.latencyMs} MS RTT`,
    width - 191,
    32
  );

  context.fillStyle = "rgba(9, 12, 11, 0.72)";
  context.fillRect(16, height - 42, 314, 27);
  context.fillStyle = "rgba(226, 210, 180, 0.72)";
  context.fillText("CLICK CONTACT TO TARGET · SPACE TO FIRE · 1—5 LOADOUT", 26, height - 24);
}

export function projectileBattlefieldPoint(width: number, height: number, x: number, y: number) {
  const viewport = createCanvasViewport(width, height);
  return {
    x: ((x - viewport.left) / viewport.width) * MULTIPLAYER_PROJECTILE_WORLD.width,
    y: ((y - viewport.top) / viewport.height) * MULTIPLAYER_PROJECTILE_WORLD.height
  };
}
