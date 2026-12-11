import type { PhysicsBackendAdapter } from "@gamekits/physics-core";
import { createCharacterControllerLab } from "../../../apps/sandbox/src/scenes/character-controller-lab/runtime";
import { characterControllerLabIntent } from "../../../apps/sandbox/src/scenes/character-controller-lab/motor";
import type { CharacterControllerLabStationId } from "../../../apps/sandbox/src/scenes/character-controller-lab/course";

export function traverseCourse(backend: PhysicsBackendAdapter<never>) {
  const lab = createCharacterControllerLab(backend);
  const samples: object[] = [],
    contacts: object[] = [],
    transitions: Array<[number, string, string, string | null]> = [],
    visited = new Set<string>();
  let previous = "",
    riding = 0;
  const drive = (name: string, n: number, x: number, z: number, jump = 0, dive = 0) => {
    let out = lab.snapshot();
    for (let i = 1; i <= n; i++) {
      const seq = out.tick + 1;
      lab.setIntent(
        characterControllerLabIntent({
          sequence: seq,
          moveX: x,
          moveZ: z,
          jumpPressed: i === jump,
          jumpHeld: jump > 0 && i >= jump && i < jump + 9,
          divePressed: i === dive
        })
      );
      out = lab.singleStep();
      const g = out.motor.groundBodyId ?? null;
      if (g) visited.add(g);
      const state = `${name}|${out.motor.mode}|${g}`;
      if (previous !== state) {
        previous = state;
        transitions.push([seq, name, out.motor.mode, g]);
      }
      if (out.contacts.length)
        contacts.push({
          name,
          tick: seq,
          events: out.contacts.map((c) => [c.phase, c.colliderA, c.colliderB])
        });
      const carry = out.motor.inheritedPlatformVelocity;
      if (name === "platform-ride" && g?.endsWith(".moving-platform") && Math.abs(carry.x) > 0.01)
        riding++;
      if (i === 1 || i === n || i % 12 === 0)
        samples.push({
          name,
          tick: seq,
          position: out.body.position,
          velocity: out.body.linearVelocity,
          carry,
          ground: g,
          mode: out.motor.mode,
          queries: out.diagnostics?.queryCount
        });
    }
    return out;
  };
  const station = (id: CharacterControllerLabStationId) => lab.moveToStation(id);
  try {
    const course = lab.snapshot().course.map((c) => ({ id: c.id, role: c.role }));
    station("platform");
    drive("platform-approach", 14, 1, 0);
    drive("platform-jump", 45, 1, 0, 1);
    drive("platform-ride", 50, 0, 0);
    lab.reset();
    drive("flat", 90, 1, 0);
    station("slope-step");
    drive("slope", 90, -1, 0);
    station("slope-step");
    drive("align-stairs", 49, 1, 0);
    drive("stairs", 145, 0, -1);
    station("impact");
    drive("wall", 144, -1, 0);
    drive("wall-jump", 11, -1, 0, 1);
    drive("low-ceiling-dive", 8, 1, 0, 0, 1);
    station("acceleration");
    drive("settle-before-dive", 50, 0, 0);
    drive("open-jump", 8, 1, 0, 1);
    const dive = drive("open-dive", 1, 1, 0, 0, 1);
    if (dive.motor.mode !== "diving" || dive.motor.lastConsumedDiveSequence !== dive.tick)
      throw Error("Open-air dive did not consume the command");
    lab.queueStagger(360);
    drive("stagger-recover", 50, 0, 0);
    lab.applyExternalImpulse();
    drive("external-impulse", 3, 0, 0);
    station("coyote-gap");
    drive("coyote-settle", 18, 0, 0);
    drive("coyote", 86, 1, 0, 46);
    lab.reset();
    drive("reset-ground", 45, 0, 0);
    const t = lab.snapshot().tick;
    for (let i = 0; i < 3; i++) {
      lab.setIntent(
        characterControllerLabIntent({
          sequence: 46 + i,
          moveX: 0,
          moveZ: 0,
          jumpPressed: i === 0,
          jumpHeld: i === 0,
          divePressed: false
        })
      );
      const s = lab.advance(1000 / 144);
      samples.push({
        name: "buffer144",
        tick: s.tick,
        mode: s.motor.mode,
        position: s.body.position,
        velocity: s.body.linearVelocity
      });
    }
    if (lab.snapshot().tick !== t + 1 || lab.snapshot().body.linearVelocity.y <= 0)
      throw Error("144 Hz jump was lost");
    return { course, samples, transitions, contacts, riding, visited: [...visited] };
  } finally {
    lab.dispose();
  }
}
