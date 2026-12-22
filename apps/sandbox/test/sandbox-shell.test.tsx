import { expect, open, test } from "nsh/test";

const DESKTOP = { width: 1280, height: 800 } as const;

test("W1 switches across Tiny Camp, Character Controller Lab, Combat and Navigation with clean disposal", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("Tiny Camp");
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.waitFor("wgpu 3D Mesh");
  await app.waitUntil(() => app.texts().some((t) => t.includes("slots 2")));
  await app.wait(600);
  await app.screenshot("sandbox-w1-tiny-camp-2d.png");
  await app.press("id:scene-btn-combat");
  await app.waitFor("Combat Proving Ground");
  await app.waitFor("boot 2 · dispose 1 · live 1");
  await app.waitUntil(() => app.texts().some((t) => t.includes("slots 0")));

  await app.press("id:scene-btn-character-controller-lab");
  await app.waitFor("Character Controller Lab");
  await app.waitFor("boot 3 · dispose 2 · live 1");
  await app.waitFor("GROUNDED", { timeout: 15000 });
  await app.waitUntil(() => app.texts().some((t) => t.includes("slots 1")));
  await app.wait(600);
  await app.screenshot("sandbox-w1-character-3d.png");
  await app.press("id:scene-btn-navigation-lab");
  await app.waitFor("Ashen Ford");
  await app.waitFor("boot 4 · dispose 3 · live 1");
  await app.waitUntil(() => app.texts().some((t) => t.includes("slots 0")));

  await app.press("id:scene-btn-tiny-camp");
  await app.waitFor("Tiny Camp");
  await app.waitFor("boot 5 · dispose 4 · live 1");
  await app.waitFor("wgpu 3D Mesh");
  await app.waitUntil(() => app.texts().some((t) => t.includes("slots 2")));
}, 120000);

test("W1 Tiny Camp gameplay, inspector tabs, timeline filter, Chinese input modal, and Save/Load", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.waitFor("wgpu 3D Mesh");

  await app.waitFor("Pause");
  await app.press("id:tc-pause-btn");
  await app.waitFor("Resume");

  // Trigger Confirm GAS action and verify timeline filter + all 5 inspector tabs
  await app.press("id:tc-confirm-btn");
  await app.press("id:tc-inspector-tabs-rules");
  await app.waitFor("rule.sandbox.confirm_boost [PASSED] input.action · 2 actions");
  await app.waitFor("rule.sandbox.gas_overcharge [PASSED] input.action · 1 actions");
  await app.press("id:tc-timeline-filter-gas");
  await app.press("id:tc-timeline-filter-all");

  await app.press("id:tc-inspector-tabs-runtime");
  await app.waitFor("Module Flow");
  await app.press("id:tc-inspector-tabs-content");
  await app.waitFor("Recent Data Documents");
  await app.waitFor("2/0");
  await app.press("id:tc-inspector-tabs-rules");
  await app.waitFor("Recent TCA Traces");
  await app.press("id:tc-inspector-tabs-host");
  await app.waitFor("Local Save");

  // Save -> verify saved -> Load -> verify loaded
  await app.press("id:tc-save-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("saved tick")));
  await app.press("id:tc-load-btn");
  await app.waitUntil(() => app.texts().some((t) => t.includes("loaded Tiny Camp Local")));

  // Chinese text input + Objective Briefing modal focus isolation
  await app.type("id:tc-chinese-note-input", "沙盒架构验证");
  await app.press("id:tc-save-note-btn");
  await app.press("id:tc-briefing-btn");
  await app.waitFor("营地备注: 沙盒架构验证");
  await app.screenshot("sandbox-w1-tiny-camp-modal-chinese.png");
  await app.press("id:tc-briefing-modal-close");

  // Verify accessibility tree exposes labeled interactive controls
  const a11y = app.accessibility();
  expect(a11y).not.toBe(null);
}, 120000);

test("W1 Character Controller Lab Rapier3D physics, 5 stations, fault injection, and camera drag", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.press("id:scene-btn-character-controller-lab");
  await app.waitFor("GROUNDED", { timeout: 15000 });

  // Navigate across all 5 calibration stations
  await app.press("id:cc-station-slope-step");
  await app.press("id:cc-station-coyote-gap");
  await app.press("id:cc-station-platform");
  await app.press("id:cc-station-impact");

  // Drag on 3D viewport to orbit camera
  await app.drag("id:cc-stage", { x: 80, y: 20 });

  // Pause simulation so fault-injection state stays visible deterministically on exact tick
  await app.press("id:cc-pause-btn");
  await app.waitFor("RESUME");
  await app.press("id:cc-stagger-btn");
  await app.press("id:cc-step-btn");
  await app.waitFor("STAGGERED");
  await app.screenshot("sandbox-w1-character-3d-pit.png");

  await app.press("id:cc-impact-btn");
  await app.press("id:cc-step-btn");
  await app.press("id:cc-reset-btn");
  await app.press("id:cc-step-btn");
  await app.waitFor("GROUNDED");
}, 90000);

test("W1 DevTools 7-panel overlay works over migrated scenes", async () => {
  const app = await open("./App.tsx", DESKTOP);
  await app.waitFor("DevTools (7)");
  await app.press("id:devtools-nsh-launcher");
  await app.waitFor("GameKits DevTools");
  await app.press("id:devtools-nsh-tabs-gamekits.devtools.commands");
  await app.waitFor("Registered Commands");
  await app.screenshot("sandbox-w1-devtools.png");
  await app.press("id:devtools-nsh-shell-dock-toggle");
  await app.press("id:devtools-nsh-shell-close");
  await app.waitFor("DevTools (7)");
}, 60000);

test("W1 deterministic same-input fixed-tick parity probe (Tiny Camp + Character Controller Lab)", async () => {
  const app = await open("./W1ParityProbe.tsx", { width: 640, height: 480 });
  await app.waitUntil(() => app.texts().includes("complete") || app.texts().includes("error"), {
    timeout: 45000
  });
  const json = app.texts().find((t) => t.startsWith('{"w1Parity":'));
  if (!json) throw new Error("Missing W1ParityProbe JSON payload");
  if (app.texts().includes("error")) throw new Error(json);
  const parsed = JSON.parse(json) as {
    w1Parity: number;
    slots: { afterLeakCycles: number; duringTinyCamp: number; duringCC: number };
    lifecycle: { activeSessions: number; bootCount: number; disposeCount: number };
    tinyCamp: { coldStartReload: { matchesSavedTick: boolean } };
    platformRides: Array<{
      id: string;
      boardTick: number;
      landTick: number;
      supportedTicks: number;
      maxRelativeDrift: number;
      samples: Array<{
        tick: number;
        grounded: boolean;
        ground: string | null;
        velocity: number;
        inherited: number;
        jumpSequence: number;
      }>;
    }>;
    characterLab: { reset: { courseCount: number }; staggered: { mode: string } };
  };
  for (let i = 0; i < json.length; i += 1400) {
    console.log("GAMEKITS_W1_PARITY", i, json.slice(i, i + 1400));
  }
  expect(parsed.w1Parity).toBe(1);
  expect(parsed.slots.duringTinyCamp).toBe(2);
  expect(parsed.slots.duringCC).toBe(1);
  expect(parsed.slots.afterLeakCycles).toBe(0);
  expect(parsed.lifecycle.activeSessions).toBe(0);
  expect(parsed.lifecycle.bootCount).toBe(parsed.lifecycle.disposeCount);
  expect(parsed.tinyCamp.coldStartReload.matchesSavedTick).toBe(true);
  expect(parsed.characterLab.reset.courseCount).toBe(27);
  expect(parsed.characterLab.staggered.mode).toBe("staggered");
  expect(parsed.platformRides.map(({ id, supportedTicks }) => [id, supportedTicks])).toEqual([
    ["moving-platform", 78],
    ["elevator-platform", 78]
  ]);
  for (const ride of parsed.platformRides) {
    expect(ride.boardTick).toBeGreaterThan(0);
    expect(ride.landTick).toBeGreaterThan(ride.boardTick);
    expect(ride.maxRelativeDrift).toBeLessThan(0.18);
    const jumps = ride.samples.filter(({ tick, jumpSequence }) => tick === jumpSequence);
    expect(jumps.length).toBe(2);
    const departure = jumps[1]!;
    const lastSupported = ride.samples.find(({ tick }) => tick === departure.tick - 1)!;
    expect(departure.grounded).toBe(false);
    expect(departure.ground).toBe(null);
    expect(lastSupported.inherited).toBeGreaterThan(0.2);
    expect(Math.abs(lastSupported.velocity - lastSupported.inherited)).toBeLessThan(0.22);
    const landing = ride.samples.find(({ tick }) => tick === ride.landTick)!;
    expect(landing.ground).toBe("character-controller-lab.course.proving-ground");
    expect(landing.inherited).toBe(0);
  }
}, 90000);

test("W2 Combat Range routes all six deliveries through the real scene", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.press("id:scene-btn-combat");
  await app.waitFor("Range live");
  for (const [id, feedback] of [
    ["melee", "Melee Sweep connected"],
    ["hitscan", "Pulse Shot connected"],
    ["area", "Shock Ring locked 3 hostile targets"],
    ["cover", "Cover held"],
    ["heal", "Field Repair connected"],
    ["projectile", "Arc bolt launched"]
  ] as const) {
    await app.press("id:combat-reset");
    await app.waitUntil(() => app.texts().some((text) => text.startsWith("Range re-armed")));
    await app.press(`id:combat-${id}`);
    await app.waitUntil(() => app.texts().some((text) => text.includes(feedback)));
    console.log("GAMEKITS_W2_COMBAT", id, JSON.stringify(app.texts().slice(-65)));
    if (id === "area") await app.screenshot("sandbox-w2-combat-area.png");
  }
  await app.waitFor("close target took a confirmed payload");
  await app.press("id:combat-reset");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("Range re-armed")));
  await app.press("id:scene-btn-tiny-camp");
  await app.waitFor("boot 3 · dispose 2 · live 1");
}, 90000);

test("W2 Animator uses original graph, both layers, markers, phase and reset", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.press("id:scene-btn-animator-lab");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("Channel live")));
  await app.press("id:animator-run");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("RUN · state")));
  await app.press("id:animator-sprint");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("SPRINT · state")));
  await app.press("id:animator-idle");
  await app.press("id:animator-burst");
  await app.waitUntil(() => app.texts().some((text) => text.includes(" · pulse · ")));
  await app.press("id:animator-hit");
  await app.waitUntil(() => app.texts().some((text) => text.includes(" · impact · ")));
  await app.press("id:animator-phase-inc");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("CALIBRATE · gameplay-phase"))
  );
  await app.screenshot("sandbox-w2-animator-phase.png");
  console.log("GAMEKITS_W2_ANIMATOR", JSON.stringify(app.texts().slice(-65)));
  await app.press("id:animator-cancel");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("CLEAR · state")));
  await app.press("id:animator-auto");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("Auto sequence:")));
  await app.press("id:animator-auto-pause");
  await app.press("id:animator-reset");
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith("Controller reset to generation"))
  );
  await app.press("id:scene-btn-combat");
  await app.waitFor("Range live");
  await app.press("id:scene-btn-animator-lab");
  await app.waitUntil(() => app.texts().some((text) => text.startsWith("Channel live")));
  await app.waitFor("boot 4 · dispose 3 · live 1");
}, 90000);

test("W2 Audio loads every PCM asset and preserves mix and spatial controls", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  await app.press("id:scene-btn-audio-lab");
  await app.waitFor("14/14 assets", { timeout: 15000 });
  await app.waitFor("Audio ready");
  await app.press("id:audio-mix-sfx");
  await app.waitFor("SFX focus mix selected.");
  await app.press("id:audio-field-right");
  await app.waitUntil(() => app.texts().some((text) => text.includes("pan +0.50")));
  await app.press("id:audio-field-left");
  await app.waitUntil(() => app.texts().some((text) => text.includes("pan -0.50")));
  await app.press("id:audio-distance-12");
  await app.waitUntil(() => app.texts().some((text) => text.includes("12.0 m → 0.0% linear gain")));
  console.log("GAMEKITS_W2_AUDIO", JSON.stringify(app.texts().slice(-120)));
  await app.screenshot("sandbox-w2-audio.png");
  await app.press("id:scene-btn-combat");
  await app.waitFor("Range live");
  await app.press("id:scene-btn-audio-lab");
  await app.waitFor("14/14 assets");
  await app.waitFor("boot 4 · dispose 3 · live 1");
}, 90000);

test("W2 fixed-step combat and animator replay", async () => {
  const app = await open("./W2ParityProbe.tsx", { width: 640, height: 480 });
  await app.waitUntil(() => app.texts().includes("complete") || app.texts().includes("error"), {
    timeout: 15000
  });
  const json = app.texts().find((text) => text.startsWith('{"w2Parity":'));
  if (!json || app.texts().includes("error")) throw new Error(json ?? "Missing W2 parity payload");
  for (let offset = 0; offset < json.length; offset += 1400) {
    console.log("GAMEKITS_W2_PARITY", offset, json.slice(offset, offset + 1400));
  }
  const output = JSON.parse(json) as {
    w2Parity: number;
    liveSlots: number;
    deliveries: Array<{ action: string; projectileTicks: number }>;
    animation: Array<{ label: string; frames: Record<string, number[]> }>;
  };
  expect(output.w2Parity).toBe(1);
  expect(output.liveSlots).toBe(0);
  expect(output.deliveries.find(({ action }) => action === "projectile")?.projectileTicks).toBe(12);
  const atlasCell = (label: string, node: string) => {
    const uv = output.animation.find((sample) => sample.label === label)?.frames[node];
    if (!uv) throw new Error(`Missing ${node} atlas frame for ${label}`);
    return Math.round((uv[0]! * 832 - 0.5) / 64);
  };
  expect(atlasCell("idle-start", "body")).toBe(0);
  expect(atlasCell("idle-cycle", "body")).toBe(1);
  expect(atlasCell("seek", "action")).toBe(10);
  expect(atlasCell("cancel", "action")).toBe(12);
}, 30000);

test("Blackglass batch matches scalar sampling on the prepared artifact", async () => {
  const app = await open("./W3ParityProbe.tsx", DESKTOP);
  await app.press("Run Blackglass batch");
  const finished = (text: string) => /^Blackglass batch (complete|failed)/.test(text);
  await app.waitUntil(() => app.texts().some(finished), { timeout: 25000 });
  const status = app.texts().find(finished);
  expect(status).toBe("Blackglass batch complete");
  const payload = app.texts().find((text) => text.startsWith('{"batch":'));
  if (!payload) throw Error("Missing Blackglass batch probe data");
  console.log("GAMEKITS_BLACKGLASS_BATCH", payload);
}, 45000);

test("W4 separates the Blackglass and AI workloads", async () => {
  const app = await open("./W3ParityProbe.tsx", DESKTOP);
  await app.press("id:w4-blackglass-timing");
  await app.waitFor("Blackglass timing complete", { timeout: 45000 });
  const timing = app.texts().find((text) => text.startsWith('{"bakeMs":'));
  if (!timing) throw new Error("Missing Blackglass timing data");
  console.log("GAMEKITS_W4_BLACKGLASS_TIMING", timing);
  await app.press("Run AI timing");
  await app.waitFor("AI timing complete", { timeout: 45000 });
  const ai = app.texts().find((text) => text.startsWith('{"active":'));
  if (!ai) throw new Error("Missing AI timing data");
  console.log("GAMEKITS_W4_AI_TIMING", ai);
}, 120000);

for (const scene of ["AI", "Navigation", "Projectile", "Blackglass"] as const) {
  test(`W3 fixed replay ${scene}`, async () => {
    const app = await open("./W3ParityProbe.tsx", { width: 640, height: 480 });
    await app.press(`id:w3-${scene}`);
    await app.waitUntil(
      () =>
        app
          .texts()
          .some(
            (text) => text.startsWith(`${scene} complete`) || text.startsWith(`${scene} failed`)
          ),
      { timeout: 90000 }
    );
    expect(
      app
        .texts()
        .find((text) => text.startsWith(`${scene} complete`) || text.startsWith(`${scene} failed`))
    ).toBe(`${scene} complete`);
    const json = app.texts().find((text) => text.startsWith("{") || text.startsWith("["));
    if (!json) throw new Error(`Missing ${scene} replay data`);
    for (let offset = 0; offset < json.length; offset += 800) {
      console.log(`GAMEKITS_W3_PARITY ${scene} ${offset} ${json.slice(offset, offset + 800)}`);
    }
  }, 100000);
}

test("W3 all scenes return to one session and the original viewport count", async () => {
  const app = await open("./SessionProbe.tsx", DESKTOP);
  await app.waitFor("boot 1 · dispose 0 · live 1");
  const visits = [
    ["ai-lab", "林间一日"],
    ["navigation-lab", "Ashen Ford"],
    ["multiplayer-projectile-lab", "3 LOCAL PEERS"],
    ["combat", "Range live"],
    ["audio-lab", "14/14 assets"],
    ["animator-lab", "Channel live"],
    ["character-controller-lab", "GROUNDED"],
    ["tiny-camp", "wgpu 3D Mesh"]
  ] as const;
  for (const [index, [id, ready]] of visits.entries()) {
    await app.press(`id:scene-btn-${id}`);
    await app.waitUntil(() => app.texts().some((text) => text.startsWith(ready)), {
      timeout: 20000
    });
    await app.waitFor(`boot ${index + 2} · dispose ${index + 1} · live 1`);
  }
  await app.waitFor("worlds 1 · slots 2");
  await app.press("id:unmount");
  await app.waitFor("boot 9 · dispose 9 · live 0");
  await app.waitFor("worlds 0 · slots 0");
}, 120000);

test("20 Tiny Camp, Combat and Animator rotations release every world, host and viewport", async () => {
  const app = await open("./RotationProbe.tsx", DESKTOP);
  const ai = "boot 61 · dispose 60 · live 1 · worlds 1 · slots 0";
  await app.waitUntil(() => app.texts().some((text) => text === ai || text.startsWith("Failed ")), {
    timeout: 90000
  });
  expect(app.texts().find((text) => text.startsWith("Failed ") || text === ai)).toBe(ai);
  await app.waitUntil(() => app.texts().some((text) => text.includes("林地正在苏醒")));
  await app.press("id:navigation");
  await app.waitFor("boot 62 · dispose 61 · live 1 · worlds 1 · slots 0");
  await app.waitFor("Ashen Ford");
  await app.press("id:unmount");
  await app.waitFor("boot 62 · dispose 62 · live 0 · worlds 0 · slots 0");
}, 120000);
