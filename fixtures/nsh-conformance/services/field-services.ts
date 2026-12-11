import { createAssetManager } from "@gamekits/asset";
import { createGameAudio } from "@gamekits/audio-core";
import {
  createSaveManager,
  createJsonSaveCodec,
  createSaveSectionMigrationRegistry,
  createSaveSlotSummary
} from "@gamekits/save";
import type { ClockSnapshot, ClockRestoreInput } from "@gamekits/core";
import { createHash } from "crypto";
import { content } from "survey-content";
import {
  AUDIO_LAB_AUDIO_CONFIG as config,
  AUDIO_LAB_IDS as ids
} from "../../../apps/sandbox/src/scenes/audio-lab/audio-catalog";
import type { ServicePorts } from "./types";
import { calibrate } from "./calibration";
import type { SoundAction, SlotAction } from "./types";
type FieldState = { steps: number; selected: boolean; coral: boolean; paused: boolean };
type Saved = FieldState & { volume: number; muted: boolean };
function validate(value: unknown): value is Saved {
  if (!value || typeof value !== "object") return false;
  const v = value as Saved;
  return (
    Number.isSafeInteger(v.steps) &&
    v.steps >= 0 &&
    typeof v.selected === "boolean" &&
    typeof v.coral === "boolean" &&
    typeof v.paused === "boolean" &&
    typeof v.muted === "boolean" &&
    Number.isFinite(v.volume) &&
    v.volume >= 0 &&
    v.volume <= 1
  );
}
export function createFieldServices(
  id: string,
  ports: ServicePorts,
  state: FieldState,
  clock: () => ClockSnapshot,
  restoreClock: (s: ClockRestoreInput) => void,
  changed: () => void
) {
  const history: Array<Record<string, unknown>> = [];
  function log(type: string, data: unknown) {
    const entry = { at: Math.round(performance.now()), type, data };
    history.push(entry);
    if (history.length > 96) history.shift();
    console.info("FIELD", JSON.stringify(entry));
  }
  const audio = createGameAudio({
    ...config,
    backend: ports.backend,
    random: () => 0.25,
    music: config.music.filter((t) => t.id === ids.music.quietRuins),
    sfx: config.sfx.filter((t) => t.id === ids.sfx.weapon || t.id === ids.sfx.beacon),
    onEvent: (e) => {
      log("voice", e);
    }
  });
  const manifest = new Map(content.map((a) => [a.id, a]));
  let dead = false,
    ready = false,
    loading: Promise<void> | undefined;
  const assets = createAssetManager({
    maxConcurrentLoads: 2,
    adapter: {
      id: "field.pcm",
      supports: (a) => a.type === "audio",
      async load(a) {
        const source = manifest.get(a.id);
        if (!source) throw Error(`Missing PCM ${a.id}`);
        const res = await fetch(source.url);
        if (!res.ok) throw Error(`Missing PCM ${a.id}: ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const hash = createHash("sha256").update(bytes).digest("hex");
        if (bytes.length !== source.bytes || hash !== source.sha256)
          throw Error(`PCM integrity ${a.id}: ${hash}`);
        if (dead) throw Error("Session disposed");
        await ports.prepare(a.id, bytes);
        log("asset", { id: a.id, bytes: bytes.length, sha256: hash });
      },
      unload: (a) => ports.release(a.id)
    },
    onDiagnostic: (e) => {
      if (e.type === "asset.failed") log("asset-error", e);
    }
  });
  assets.registerMany(
    content.map((a) => ({
      id: a.id,
      type: "audio",
      group: "field",
      estimatedBytes: a.bytes,
      source: { type: "resource", path: a.url }
    }))
  );
  const scope = assets.createScope("instrument");
  const codec = createJsonSaveCodec();
  const sectionId = "field.instrument";
  const migrations = createSaveSectionMigrationRegistry([
    {
      id: "field-v1-v2",
      sectionId,
      from: "1",
      to: "2",
      migrate(s) {
        return {
          ...s,
          version: "2",
          data: { ...(s.data as FieldState), volume: 0.4, muted: false }
        };
      }
    }
  ]);
  const save = createSaveManager({
    appId: id,
    gameId: "field-instrument",
    gameVersion: "1",
    formatVersion: "1",
    store: ports.store,
    codec,
    sectionMigrations: migrations
  });
  function saved(): Saved {
    const bus = audio.mix.getBus("master")!;
    return {
      steps: state.steps,
      selected: state.selected,
      coral: state.coral,
      paused: state.paused,
      volume: bus.targetVolume,
      muted: bus.muted
    };
  }
  save.registerContributor({
    id: sectionId,
    version: "2",
    required: true,
    capture: () => ({ id: sectionId, version: "2", data: saved() }),
    validate: (s) => ({
      issues: validate(s.data)
        ? []
        : [{ code: "field.invalid", message: "Invalid field state", severity: "error" }]
    }),
    restore(_, s) {
      if (!validate(s.data)) throw Error("Invalid field state");
      const { volume, muted, ...game } = s.data;
      Object.assign(state, game);
      audio.mix.setBus("master", { volume, muted });
    }
  });
  audio.spatial.setListener({
    id: "station",
    transform: { position: { x: 0, y: 0 }, forward: { x: 0, y: 0, z: -1 } }
  });
  audio.mix.setBus("master", { volume: 0.4 });
  let side = -1;
  function move() {
    audio.spatial.setEmitter({ id: "buoy", transform: { position: { x: 4 * side, y: 0, z: 0 } } });
  }
  move();
  let message = "待解锁",
    serial = 0,
    beacon = false;
  const note = (s: string) => {
    message = s;
    changed();
  };
  async function unlock() {
    if (ready) return;
    if (loading) return loading;
    loading = (async () => {
      note("正在连接输出");
      log("unlock-request", {});
      if (!(await audio.unlock())) throw Error("Audio output refused");
      note("正在校验音源");
      log("unlocked", ports.meter());
      const failed = (await scope.loadGroup("field")).find((s) => s.status !== "loaded");
      if (failed) throw Error(`${failed.id}: ${failed.error}`);
      if (dead) throw Error("Session disposed");
      ready = true;
      note("音频就绪");
    })().finally(() => {
      loading = undefined;
    });
    return loading;
  }
  function report(label: string) {
    const s = audio.snapshot();
    const result = {
      label,
      elapsed: s.elapsed,
      transport: s.music,
      dialogue: s.dialogue,
      sfx: s.sfx,
      buses: s.mix.buses,
      playback: s.playback.map((p) => ({
        id: p.id,
        source: p.sourceId,
        tracks: p.tracks.map((t) => [t.id, t.asset.assetId]),
        volume: p.effectiveVolume
      })),
      device: ports.meter(),
      assets: assets.lifecycleSnapshot(),
      state: saved()
    };
    log("sample", result);
    return result;
  }
  let calibrating = false;
  async function sound(action: SoundAction) {
    await unlock();
    if (dead) return;
    if (calibrating) throw Error("校准进行中");
    if (action === "calibrate") {
      calibrating = true;
      try {
        await calibrate(
          audio,
          report,
          () => ports.meter(true),
          note,
          () => !dead
        );
      } finally {
        calibrating = false;
      }
      return;
    }
    switch (action) {
      case "music": {
        const st = audio.music.getState().status;
        if (st === "playing") audio.music.pause();
        else if (st === "paused") audio.music.resume();
        else audio.music.play(ids.music.quietRuins, { fadeInMs: 120 });
        break;
      }
      case "sfx": {
        const key = `shot-${++serial}`;
        log("sfx-admission", [
          audio.sfx.play(ids.sfx.weapon, { dedupeKey: key }).status,
          audio.sfx.play(ids.sfx.weapon, { dedupeKey: key }).status
        ]);
        break;
      }
      case "talk":
        audio.dialogue!.play(ids.dialogue.scout);
        audio.dialogue!.enqueue(ids.dialogue.operator);
        break;
      case "interrupt":
        audio.dialogue!.skipCurrent({ fadeMs: 80 });
        break;
      case "beacon":
        if (beacon) audio.sfx.stopEmitter("buoy", { fadeMs: 80 });
        else audio.sfx.play(ids.sfx.beacon, { emitterId: "buoy", fadeInMs: 120 });
        beacon = !beacon;
        break;
      case "side":
        side *= -1;
        move();
        ports.meter(true);
        break;
      case "volume":
        audio.mix.setBus(
          "master",
          { volume: audio.mix.getBus("master")!.targetVolume >= 0.5 ? 0.25 : 0.65 },
          120
        );
        break;
      case "mute":
        audio.mix.setBus("master", { muted: !audio.mix.getBus("master")!.muted });
        break;
      case "stop":
        audio.music.stop({ fadeMs: 120 });
        break;
    }
    const s = report(action);
    note(
      `${s.transport.status} · ${s.playback.length} 声部 · ${side < 0 ? "左" : "右"} · ${s.state.muted ? "静音" : Math.round(s.state.volume * 100) + "%"}`
    );
  }
  async function slots(action: SlotAction, slot: string, text = "") {
    if (!/^(?!\.{1,2}$)[\w.-]{1,64}$/.test(slot)) throw Error("无效档位");
    let value = "";
    if (action === "save") {
      const r = await save.save(slot, {
        runtime: { seed: id, clock: clock() },
        metadata: { label: slot }
      });
      value = `已保存 ${slot} · ${r.envelope.payload.runtime.clock.ticks} tick`;
    } else if (action === "load") {
      const r = await save.load(slot);
      restoreClock(r.envelope.payload.runtime.clock);
      value = `已读取 ${slot} · ${r.envelope.payload.runtime.clock.ticks} tick${r.migrated ? " · 已迁移" : ""}`;
    } else if (action === "list")
      value =
        "档位 " +
        (await save.list())
          .map((s) => s.id)
          .sort()
          .join("、");
    else if (action === "delete") {
      await save.delete(slot);
      value = `已删除 ${slot}`;
    } else if (action === "export") {
      const bytes = await save.export(slot);
      value = new TextDecoder().decode(bytes);
    } else {
      const bytes = new TextEncoder().encode(text);
      const env = await codec.decode(bytes);
      if (
        !env.checksum ||
        env.slot.id !== slot ||
        env.appId !== id ||
        env.gameId !== "field-instrument" ||
        env.formatVersion !== "1"
      )
        throw Error("存档标识或版本不符");
      const candidate = await migrations.migrate(env, [{ id: sectionId, version: "2" }]);
      if (!validate(candidate.payload.sections[sectionId]?.data)) throw Error("无效观测状态");
      if (await ports.store.exists(slot)) {
        await ports.store.read(slot).catch(() => {});
      }
      await ports.store.write(slot, bytes, createSaveSlotSummary(env, bytes.length));
      value = `已导入 ${slot}`;
    }
    log("slot", { action, slot, value: action === "export" ? "exported" : value, state: saved() });
    note(action === "export" ? `已导出 ${slot}` : value);
    return value;
  }
  return {
    audio,
    assets,
    save,
    unlock,
    sound,
    slots,
    report,
    sample() {
      const r = report("manual");
      note(
        JSON.stringify({
          peak: r.device.peak,
          steps: r.state.steps,
          volume: r.state.volume,
          voices: r.playback.length
        })
      );
    },
    history,
    releaseAssets: async () => {
      await scope.dispose();
      await assets.dispose();
      log("released", { assets: assets.lifecycleSnapshot(), output: ports.meter() });
    },
    closeStore: ports.closeStore,
    status: () => message,
    error: (e: unknown) => {
      log("error", String(e));
      note(String(e));
    },
    tick(delta: number) {
      ports.poll();
      audio.update(delta);
    },
    start() {
      if (ready) audio.resume();
    },
    stop() {
      if (ready) audio.suspend();
    },
    dispose() {
      dead = true;
      audio.dispose();
    }
  };
}
