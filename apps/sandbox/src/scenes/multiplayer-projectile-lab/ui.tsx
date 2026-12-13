import { createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import {
  getMultiplayerProjectileWeapon,
  MULTIPLAYER_PROJECTILE_WEAPONS,
  type MultiplayerProjectileWeaponId
} from "./arsenal";
import {
  describeCorrection,
  drawProjectileBattlefield,
  formatBytes,
  projectileBattlefieldPoint
} from "./drawing";
import type { MultiplayerProjectileLabRuntime, MultiplayerProjectileLabSnapshot } from "./runtime";

export type MultiplayerProjectileLabUi = {
  root: Root;
  canvas: HTMLCanvasElement;
  fireButton: HTMLButtonElement;
  resetButton: HTMLButtonElement;
  latencyInput: HTMLInputElement;
  faultInput: HTMLInputElement;
  autoFireInput: HTMLInputElement;
  status: HTMLElement;
  matchStatus: HTMLElement;
  correction: HTMLElement;
  targetReadout: HTMLElement;
  weaponReadout: HTMLElement;
  queueDepth: HTMLElement;
  damageReadout: HTMLElement;
  defeatedReadout: HTMLElement;
  ownerSweeps: HTMLElement;
  physicsReplay: HTMLElement;
  checkpointBytes: HTMLElement;
  physicsContacts: HTMLElement;
  cooldownFill: HTMLElement;
  firePrompt: HTMLElement;
  weaponButtons: Map<MultiplayerProjectileWeaponId, HTMLButtonElement>;
  targetButtons: Map<string, HTMLButtonElement>;
  targetHealth: Map<string, HTMLElement>;
};

export function renderMultiplayerProjectileLabUi(
  rootElement: HTMLElement
): MultiplayerProjectileLabUi {
  const canvasRef = createRef<HTMLCanvasElement>();
  const reactRoot = createRoot(rootElement);
  flushSync(() => {
    reactRoot.render(
      <section className="multiplayer-projectile-lab">
        <div className="multiplayer-projectile-lab__scanline" aria-hidden="true" />
        <header className="multiplayer-projectile-lab__header">
          <div className="multiplayer-projectile-lab__title-lockup">
            <span className="multiplayer-projectile-lab__eyebrow">
              FORWARD RANGE HECATE-7 · LOCAL LOOPBACK
            </span>
            <h1>Projectile Combat Field</h1>
            <p>
              One combat unit. Four swept projectiles and one solver-owned rigid body compared
              across three in-process peer views.
            </p>
          </div>
          <div className="multiplayer-projectile-lab__session">
            <span>RAPIER 2D / MEMORY BACKEND</span>
            <strong className="multiplayer-projectile-lab__status" data-ui="mp-status">
              BOOTING
            </strong>
          </div>
        </header>

        <main className="multiplayer-projectile-lab__workspace">
          <section className="multiplayer-projectile-lab__stage">
            <div className="multiplayer-projectile-lab__stage-header">
              <div>
                <span>TACTICAL FEED 01</span>
                <strong>OWNER PREDICTED VIEW</strong>
              </div>
              <div className="multiplayer-projectile-lab__truth-legend">
                <span data-tone="owner">Owner</span>
                <span data-tone="authority">Authority ghost</span>
                <span data-tone="remote">Remote ghost</span>
              </div>
            </div>
            <div className="multiplayer-projectile-lab__viewport-frame">
              <canvas
                ref={canvasRef}
                data-ui="mp-canvas"
                tabIndex={0}
                aria-label="Combat range. Click a hostile unit to select it."
              />
              <div className="multiplayer-projectile-lab__corner multiplayer-projectile-lab__corner--tl" />
              <div className="multiplayer-projectile-lab__corner multiplayer-projectile-lab__corner--br" />
            </div>
            <div className="multiplayer-projectile-lab__stage-footer">
              <div>
                <span>ACTIVE TARGET</span>
                <strong data-ui="mp-target-readout">RED GUNNER</strong>
              </div>
              <div>
                <span>CHAMBERED</span>
                <strong data-ui="mp-weapon-readout">VX-9 CARBINE</strong>
              </div>
              <div>
                <span>NETWORK RESULT</span>
                <strong data-ui="mp-match">IDLE</strong>
              </div>
              <div>
                <span>RECONCILIATION</span>
                <strong data-ui="mp-correction">WAITING</strong>
              </div>
            </div>
          </section>

          <aside className="multiplayer-projectile-lab__command-rail">
            <section className="multiplayer-projectile-lab__unit-card">
              <div className="multiplayer-projectile-lab__section-label">
                <span>FIRETEAM UNIT</span>
                <small>LOCAL OWNER</small>
              </div>
              <div className="multiplayer-projectile-lab__unit-identity">
                <div className="multiplayer-projectile-lab__unit-glyph" aria-hidden="true">
                  V7
                </div>
                <div>
                  <strong>VANGUARD-7</strong>
                  <span>Expeditionary rifle unit</span>
                </div>
              </div>
            </section>

            <section className="multiplayer-projectile-lab__loadout">
              <div className="multiplayer-projectile-lab__section-label">
                <span>PROJECTILE LOADOUT</span>
                <small>KEYS 1—5</small>
              </div>
              <div className="multiplayer-projectile-lab__weapon-list">
                {MULTIPLAYER_PROJECTILE_WEAPONS.map((weapon, index) => (
                  <button
                    type="button"
                    className="multiplayer-projectile-lab__weapon"
                    data-weapon-id={weapon.id}
                    key={weapon.id}
                  >
                    <span className="multiplayer-projectile-lab__weapon-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="multiplayer-projectile-lab__weapon-copy">
                      <strong>{weapon.name}</strong>
                      <small>
                        {weapon.projectileName} · {weapon.damage} DMG
                      </small>
                    </span>
                    <i style={{ "--weapon-tone": weapon.color } as React.CSSProperties} />
                  </button>
                ))}
              </div>
            </section>

            <section className="multiplayer-projectile-lab__targets">
              <div className="multiplayer-projectile-lab__section-label">
                <span>HOSTILE CONTACTS</span>
                <small>CLICK FEED OR CONTACT</small>
              </div>
              <div className="multiplayer-projectile-lab__target-list">
                {[
                  ["target.gunner", "RED GUNNER", "MED"],
                  ["target.overwatch", "OVERWATCH", "LGT"],
                  ["target.drone", "SKIMMER-4", "LGT"],
                  ["target.bulwark", "BULWARK", "HVY"]
                ].map(([id, callsign, armor]) => (
                  <button type="button" data-target-id={id} key={id}>
                    <span>
                      <strong>{callsign}</strong>
                      <small>{armor} ARMOR</small>
                    </span>
                    <output data-target-health={id}>100%</output>
                  </button>
                ))}
              </div>
            </section>

            <section className="multiplayer-projectile-lab__fire-control">
              <button type="button" data-ui="mp-fire" disabled>
                <span data-ui="mp-fire-prompt">FIRE WEAPON</span>
                <small>SPACE · OWNER PREDICTS NEXT FRAME</small>
                <i data-ui="mp-cooldown-fill" />
              </button>
              <label className="multiplayer-projectile-lab__auto-fire">
                <input data-ui="mp-auto-fire" type="checkbox" />
                <span>
                  <strong>AUTO ENGAGE</strong>
                  <small>Repeat at the selected weapon cadence</small>
                </span>
              </label>
            </section>

            <details className="multiplayer-projectile-lab__network" open>
              <summary>LOCAL NETWORK SIMULATION</summary>
              <label className="multiplayer-projectile-lab__range">
                <span>
                  Simulated RTT
                  <output data-ui="mp-latency-value">240 MS</output>
                </span>
                <input
                  data-ui="mp-latency"
                  type="range"
                  min="0"
                  max="1000"
                  step="20"
                  defaultValue="240"
                />
              </label>
              <label className="multiplayer-projectile-lab__toggle">
                <input data-ui="mp-fault" type="checkbox" />
                <span>
                  <strong>Authority cover desync</strong>
                  <small>Server sees a stale blast door across the center lane.</small>
                </span>
              </label>
              <button type="button" data-ui="mp-reset" disabled>
                RESET ENCOUNTER / GENERATION
              </button>
            </details>
          </aside>
        </main>

        <footer className="multiplayer-projectile-lab__telemetry">
          <Telemetry label="Damage confirmed" selector="mp-damage" suffix="DMG" />
          <Telemetry label="Targets down" selector="mp-defeated" suffix="/ 4" />
          <Telemetry label="Packet queues" selector="mp-queues" />
          <Telemetry label="Owner sweeps" selector="mp-owner-sweeps" />
          <Telemetry label="Island replay" selector="mp-physics-replay" suffix="TICKS" />
          <Telemetry label="Checkpoint heap" selector="mp-checkpoint-bytes" />
          <Telemetry label="Rigid contacts" selector="mp-physics-contacts" />
          <div className="multiplayer-projectile-lab__invariant">
            <span>SPATIAL INVARIANT</span>
            <strong>NO KNOWN-BLOCKER PENETRATION</strong>
          </div>
        </footer>
      </section>
    );
  });

  return {
    root: reactRoot,
    canvas: requireUi(rootElement, "mp-canvas", HTMLCanvasElement),
    fireButton: requireUi(rootElement, "mp-fire", HTMLButtonElement),
    resetButton: requireUi(rootElement, "mp-reset", HTMLButtonElement),
    latencyInput: requireUi(rootElement, "mp-latency", HTMLInputElement),
    faultInput: requireUi(rootElement, "mp-fault", HTMLInputElement),
    autoFireInput: requireUi(rootElement, "mp-auto-fire", HTMLInputElement),
    status: requireUi(rootElement, "mp-status", HTMLElement),
    matchStatus: requireUi(rootElement, "mp-match", HTMLElement),
    correction: requireUi(rootElement, "mp-correction", HTMLElement),
    targetReadout: requireUi(rootElement, "mp-target-readout", HTMLElement),
    weaponReadout: requireUi(rootElement, "mp-weapon-readout", HTMLElement),
    queueDepth: requireUi(rootElement, "mp-queues", HTMLElement),
    damageReadout: requireUi(rootElement, "mp-damage", HTMLElement),
    defeatedReadout: requireUi(rootElement, "mp-defeated", HTMLElement),
    ownerSweeps: requireUi(rootElement, "mp-owner-sweeps", HTMLElement),
    physicsReplay: requireUi(rootElement, "mp-physics-replay", HTMLElement),
    checkpointBytes: requireUi(rootElement, "mp-checkpoint-bytes", HTMLElement),
    physicsContacts: requireUi(rootElement, "mp-physics-contacts", HTMLElement),
    cooldownFill: requireUi(rootElement, "mp-cooldown-fill", HTMLElement),
    firePrompt: requireUi(rootElement, "mp-fire-prompt", HTMLElement),
    weaponButtons: new Map(
      [...rootElement.querySelectorAll<HTMLButtonElement>("[data-weapon-id]")].map((button) => [
        button.dataset.weaponId as MultiplayerProjectileWeaponId,
        button
      ])
    ),
    targetButtons: new Map(
      [...rootElement.querySelectorAll<HTMLButtonElement>("[data-target-id]")].map((button) => [
        button.dataset.targetId!,
        button
      ])
    ),
    targetHealth: new Map(
      [...rootElement.querySelectorAll<HTMLElement>("[data-target-health]")].map((element) => [
        element.dataset.targetHealth!,
        element
      ])
    )
  };
}

function Telemetry({
  label,
  selector,
  suffix
}: {
  label: string;
  selector: string;
  suffix?: string;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>
        <b data-ui={selector}>—</b>
        {suffix === undefined ? null : <small>{suffix}</small>}
      </strong>
    </div>
  );
}

export function bindMultiplayerProjectileLabUi(
  ui: MultiplayerProjectileLabUi,
  runtime: MultiplayerProjectileLabRuntime
): void {
  ui.fireButton.disabled = false;
  ui.resetButton.disabled = false;
  ui.fireButton.addEventListener("click", () => {
    void runtime.fire();
  });
  ui.resetButton.addEventListener("click", () => {
    runtime.reset();
  });
  ui.latencyInput.addEventListener("input", () => {
    runtime.setLatency(Number(ui.latencyInput.value));
  });
  ui.faultInput.addEventListener("change", () => {
    runtime.setFaultInjection(ui.faultInput.checked);
  });
  ui.autoFireInput.addEventListener("change", () => {
    runtime.setAutoFire(ui.autoFireInput.checked);
  });
  for (const [weaponId, button] of ui.weaponButtons) {
    button.addEventListener("click", () => {
      runtime.selectWeapon(weaponId);
    });
  }
  for (const [targetId, button] of ui.targetButtons) {
    button.addEventListener("click", () => {
      runtime.selectTarget(targetId);
    });
  }
  ui.canvas.addEventListener("pointerdown", (event) => {
    ui.canvas.focus();
    const point = canvasPointerToWorld(ui.canvas, event);
    if (point !== undefined) {
      runtime.selectTargetAt(point);
    }
  });
  ui.canvas.addEventListener("keydown", (event) => {
    if (event.code === "Space") {
      event.preventDefault();
      void runtime.fire();
      return;
    }
    const index = Number(event.key) - 1;
    const weapon = MULTIPLAYER_PROJECTILE_WEAPONS[index];
    if (weapon !== undefined) {
      runtime.selectWeapon(weapon.id);
    }
  });
}

export function updateMultiplayerProjectileLabUi(
  ui: MultiplayerProjectileLabUi,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  ui.status.textContent = snapshot.ready ? `${snapshot.peers} LOCAL PEERS` : "STOPPED";
  ui.status.dataset.ready = snapshot.ready ? "true" : "false";
  const latencyOutput = ui.latencyInput
    .closest("label")
    ?.querySelector<HTMLOutputElement>("output");
  if (latencyOutput) {
    latencyOutput.textContent = `${snapshot.latencyMs} MS`;
  }
  const selectedTarget = snapshot.targets.find((target) => target.id === snapshot.selectedTargetId);
  const weapon = getMultiplayerProjectileWeapon(snapshot.selectedWeaponId);
  ui.targetReadout.textContent = selectedTarget?.callsign ?? "NO CONTACT";
  ui.weaponReadout.textContent = weapon.name.toUpperCase();
  ui.matchStatus.textContent = (snapshot.matchStatus ?? "idle").toUpperCase();
  ui.matchStatus.dataset.tone = snapshot.matchStatus ?? "idle";
  ui.correction.textContent = describeCorrection(snapshot);
  ui.correction.dataset.tone =
    snapshot.shots.at(-1)?.physicsReconciliation?.status ??
    snapshot.reconciliation?.status ??
    "idle";
  ui.queueDepth.textContent = `${snapshot.pendingCommands} / ${snapshot.pendingRecords}`;
  ui.damageReadout.textContent = String(snapshot.damageDealt);
  ui.defeatedReadout.textContent = String(snapshot.defeatedTargets);
  ui.ownerSweeps.textContent = String(snapshot.diagnostics.ownerSweeps);
  ui.physicsReplay.textContent = String(snapshot.diagnostics.resimulatedTicks);
  ui.checkpointBytes.textContent = formatBytes(snapshot.diagnostics.checkpointBytes);
  ui.physicsContacts.textContent = String(snapshot.diagnostics.physicsContacts);
  ui.cooldownFill.style.transform = `scaleX(${Math.max(0, Math.min(1, snapshot.cooldownProgress))})`;
  ui.fireButton.disabled = !snapshot.canFire;
  ui.fireButton.dataset.ready = snapshot.canFire ? "true" : "false";
  ui.firePrompt.textContent = snapshot.canFire ? "FIRE WEAPON" : "CYCLING…";
  ui.autoFireInput.checked = snapshot.autoFire;
  ui.faultInput.checked = snapshot.faultInjection;
  for (const [weaponId, button] of ui.weaponButtons) {
    button.dataset.selected = weaponId === snapshot.selectedWeaponId ? "true" : "false";
  }
  for (const target of snapshot.targets) {
    const button = ui.targetButtons.get(target.id);
    const health = ui.targetHealth.get(target.id);
    if (button !== undefined) {
      button.dataset.selected = target.selected ? "true" : "false";
      button.dataset.alive = target.alive ? "true" : "false";
      button.disabled = !target.alive;
    }
    if (health !== undefined) {
      health.textContent = target.alive
        ? `${Math.ceil((target.health / target.maxHealth) * 100)}%`
        : "DOWN";
    }
  }
  drawMultiplayerProjectileLab(ui.canvas, snapshot);
}

function drawMultiplayerProjectileLab(
  canvas: HTMLCanvasElement,
  snapshot: MultiplayerProjectileLabSnapshot
): void {
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(760, Math.floor(rect.width || 1080));
  const height = Math.max(520, Math.floor(rect.height || 620));
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  if (canvas.width !== Math.floor(width * ratio) || canvas.height !== Math.floor(height * ratio)) {
    canvas.width = Math.floor(width * ratio);
    canvas.height = Math.floor(height * ratio);
  }
  const context = canvas.getContext("2d");
  if (context) {
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawProjectileBattlefield(context, width, height, snapshot);
  }
}

function canvasPointerToWorld(
  canvas: HTMLCanvasElement,
  event: PointerEvent
): { x: number; y: number } | undefined {
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return undefined;
  }
  return projectileBattlefieldPoint(
    rect.width,
    rect.height,
    event.clientX - rect.left,
    event.clientY - rect.top
  );
}

function requireUi<TElement extends Element>(
  root: HTMLElement,
  selector: string,
  constructor: { new (): TElement }
): TElement {
  const element = root.querySelector(`[data-ui="${selector}"]`);
  if (!(element instanceof constructor)) {
    throw new Error(`Missing multiplayer projectile lab UI element: ${selector}`);
  }
  return element;
}
