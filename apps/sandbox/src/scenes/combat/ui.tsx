import { DevToolsOverlay } from "@gamekits/devtools-ui";
import type { DevToolsRuntime } from "@gamekits/devtools";
import { GameKitsUiShell, UiFocusBridge } from "@gamekits/react-ui";
import type { UiRuntime } from "@gamekits/ui-core";
import { createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root as ReactRoot } from "react-dom/client";
import { drawRange } from "./drawing";
import { ACTIONS, ACTOR_ROWS, describeResult } from "./presentation";
import type { CombatRangeAction, CombatRangeController, CombatRangeSnapshot } from "./runtime";

export type CombatRangeUi = {
  root: HTMLElement;
  reactRoot: ReactRoot;
  uiRuntime: UiRuntime;
  canvas: HTMLCanvasElement;
  status: HTMLElement;
  targetCount: HTMLElement;
  projectileCount: HTMLElement;
  result: HTMLElement;
  feedback: HTMLOListElement;
  actionButtons: HTMLButtonElement[];
  resetButton: HTMLButtonElement;
  devtoolsRoot: HTMLElement;
  devtoolsReactRoot?: ReactRoot | undefined;
};

export function renderCombatRangeUi(rootElement: HTMLElement, uiRuntime: UiRuntime): CombatRangeUi {
  const canvasRef = createRef<HTMLCanvasElement>();
  const uiRootRef = createRef<HTMLElement>();
  const root = createRoot(rootElement);

  flushSync(() => {
    root.render(
      <GameKitsUiShell
        runtime={uiRuntime}
        className="combat-range-ui"
        density="compact"
        theme="combat-range"
      >
        <UiFocusBridge runtime={uiRuntime} gameViewportRef={canvasRef} uiRootRef={uiRootRef} />
        <section className="combat-range" ref={uiRootRef}>
          <header className="combat-range__header">
            <div className="combat-range__identity">
              <span className="combat-range__eyebrow">Sandbox / Combat 01</span>
              <h1>Combat Proving Ground</h1>
            </div>
            <div className="combat-range__brief">
              <span>Objective</span>
              <strong>Break the amber drones</strong>
              <small>Try each delivery pattern, then reset the range.</small>
            </div>
            <div className="combat-range__status" data-ui="combat-status">
              <span />
              booting
            </div>
          </header>

          <main className="combat-range__workspace">
            <section
              className="combat-range__stage-card"
              data-ui-panel="sandbox.combat-range.stage"
            >
              <div className="combat-range__stage-meta">
                <div>
                  <span>Lane A</span>
                  <strong>Open engagement</strong>
                </div>
                <div>
                  <span>Lane B</span>
                  <strong>Cover validation</strong>
                </div>
              </div>
              <div className="combat-range__canvas-wrap">
                <canvas ref={canvasRef} tabIndex={0} data-ui="combat-canvas" />
                <div className="combat-range__reticle" aria-hidden="true" />
                <div className="combat-range__arena-callout combat-range__arena-callout--area">
                  shock ring
                </div>
                <div className="combat-range__arena-callout combat-range__arena-callout--cover">
                  hard cover
                </div>
              </div>
              <div className="combat-range__result" aria-live="polite" data-ui="combat-result">
                Select a delivery to begin the exercise.
              </div>
            </section>

            <aside className="combat-range__deck" data-ui-panel="sandbox.combat-range.actions">
              <div className="combat-range__deck-heading">
                <span>Delivery Deck</span>
                <strong>Choose a test</strong>
              </div>
              <div className="combat-range__actions">
                {ACTIONS.map((action) => (
                  <button key={action.id} type="button" data-combat-action={action.id} disabled>
                    <span>{action.index}</span>
                    <strong>{action.label}</strong>
                    <small>{action.detail}</small>
                  </button>
                ))}
              </div>
              <button type="button" className="combat-range__reset" data-combat-reset disabled>
                Re-arm range
              </button>
            </aside>
          </main>

          <footer className="combat-range__footer">
            <section className="combat-range__roster">
              <div className="combat-range__footer-heading">
                <span>Range Roster</span>
                <div>
                  <strong data-ui="combat-target-count">5</strong>
                  <small>targets live</small>
                </div>
                <div>
                  <strong data-ui="combat-projectile-count">0</strong>
                  <small>bolts active</small>
                </div>
              </div>
              <div className="combat-range__actor-list">
                {ACTOR_ROWS.map(([id, label]) => (
                  <div key={id} className="combat-range__actor" data-combat-actor-id={id}>
                    <span>{label}</span>
                    <div>
                      <i />
                    </div>
                    <strong>--</strong>
                  </div>
                ))}
              </div>
            </section>
            <section
              className="combat-range__feedback"
              data-ui-panel="sandbox.combat-range.feedback"
            >
              <div className="combat-range__footer-heading">
                <span>Impact Feed</span>
                <small>Latest combat outcomes</small>
              </div>
              <ol data-ui="combat-feedback" />
            </section>
          </footer>
        </section>
        <div className="combat-range__devtools" data-ui="combat-devtools" />
      </GameKitsUiShell>
    );
  });

  return {
    root: rootElement,
    reactRoot: root,
    uiRuntime,
    canvas: readElement(rootElement, "combat-canvas", HTMLCanvasElement),
    status: readElement(rootElement, "combat-status", HTMLElement),
    targetCount: readElement(rootElement, "combat-target-count", HTMLElement),
    projectileCount: readElement(rootElement, "combat-projectile-count", HTMLElement),
    result: readElement(rootElement, "combat-result", HTMLElement),
    feedback: readElement(rootElement, "combat-feedback", HTMLOListElement),
    actionButtons: [...rootElement.querySelectorAll<HTMLButtonElement>("[data-combat-action]")],
    resetButton: requireElement(
      rootElement.querySelector("[data-combat-reset]"),
      HTMLButtonElement
    ),
    devtoolsRoot: readElement(rootElement, "combat-devtools", HTMLElement)
  };
}

export function bindCombatRangeUi(ui: CombatRangeUi, scene: CombatRangeController): void {
  for (const button of ui.actionButtons) {
    button.disabled = false;
    button.addEventListener("click", () => {
      const action = button.dataset.combatAction as CombatRangeAction;
      ui.uiRuntime.setFocus({
        scope: "ui",
        target: `combat.delivery.${action}`,
        reason: "sandbox.combat_action"
      });
      scene.perform(action);
      updateCombatRangeUi(ui, scene.snapshot());
    });
  }
  ui.resetButton.disabled = false;
  ui.resetButton.addEventListener("click", () => {
    scene.reset();
    updateCombatRangeUi(ui, scene.snapshot());
  });
}

export function mountCombatRangeDevTools(ui: CombatRangeUi, runtime: DevToolsRuntime): void {
  const root = ui.devtoolsReactRoot ?? createRoot(ui.devtoolsRoot);
  ui.devtoolsReactRoot = root;
  root.render(<DevToolsOverlay runtime={runtime} uiRuntime={ui.uiRuntime} />);
}

export function updateCombatRangeUi(ui: CombatRangeUi, snapshot: CombatRangeSnapshot): void {
  ui.status.classList.toggle("combat-range__status--ready", snapshot.running);
  ui.status.lastChild!.textContent = snapshot.running ? "range live" : "paused";
  ui.targetCount.textContent = String(snapshot.targetCount);
  ui.projectileCount.textContent = String(snapshot.projectiles.length);
  ui.result.textContent = describeResult(snapshot);

  for (const object of snapshot.objects) {
    const row = ui.root.querySelector<HTMLElement>(`[data-combat-actor-id="${object.id}"]`);
    if (!row || object.health === undefined) {
      continue;
    }
    const health = Math.max(0, Math.min(100, object.health));
    const meter = row.querySelector<HTMLElement>("i");
    const label = row.querySelector<HTMLElement>("strong");
    if (meter) {
      meter.style.width = `${health}%`;
    }
    if (label) {
      label.textContent = String(Math.round(health));
    }
    row.dataset.downed = health <= 0 ? "true" : "false";
  }

  ui.feedback.replaceChildren(
    ...snapshot.feedback.slice(0, 5).map((entry) => {
      const item = document.createElement("li");
      item.dataset.tone = entry.tone;
      item.textContent = entry.label;
      return item;
    })
  );
  drawCombatRange(ui.canvas, snapshot);
}

function drawCombatRange(canvas: HTMLCanvasElement, snapshot: CombatRangeSnapshot): void {
  const context = canvas.getContext("2d");
  if (!context) {
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(640, Math.round(rect.width * ratio));
  const height = Math.max(400, Math.round(rect.height * ratio));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  const cssWidth = width / ratio;
  const cssHeight = height / ratio;
  drawRange(context, cssWidth, cssHeight, snapshot);
}

function readElement<TElement extends Element>(
  root: HTMLElement,
  id: string,
  constructor: new (...args: never[]) => TElement
): TElement {
  return requireElement(root.querySelector(`[data-ui="${id}"]`), constructor);
}

function requireElement<TElement extends Element>(
  value: Element | null,
  constructor: new (...args: never[]) => TElement
): TElement {
  if (!(value instanceof constructor)) {
    throw new Error(`Combat range UI element is missing: ${constructor.name}`);
  }
  return value;
}
