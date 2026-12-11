import type { GameAudio } from "@gamekits/audio-core";
import { AUDIO_LAB_IDS as ids } from "../../../apps/sandbox/src/scenes/audio-lab/audio-catalog";
// A reproducible set of operator inputs, not a virtual clock. The device and App Host keep running.
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export async function calibrate(
  audio: GameAudio,
  sample: (name: string) => void,
  reset: () => void,
  status: (s: string) => void,
  alive: () => boolean
) {
  if (audio.snapshot().activePlaybackInstances) throw Error("请先停止声部或重新接入");
  const wait = async (ms: number) => {
    await delay(ms);
    if (!alive()) throw Error("Session closed");
  };
  audio.music.play(ids.music.quietRuins, { startOffsetMs: 11_800, fadeInMs: 120 });
  status("01 / 循环与暂停");
  await wait(560);
  sample("loop");
  audio.music.pause();
  await wait(80);
  reset();
  await wait(160);
  sample("pause");
  reset();
  audio.music.resume();
  await wait(200);
  sample("resume");
  status("02 / 脉冲与语音");
  for (let n = 0; n < 4; n++) {
    const k = "cal." + n;
    audio.sfx.play(ids.sfx.weapon, { dedupeKey: k });
    audio.sfx.play(ids.sfx.weapon, { dedupeKey: k });
    await wait(50);
  }
  sample("burst");
  audio.dialogue!.play(ids.dialogue.scout);
  audio.dialogue!.enqueue(ids.dialogue.operator);
  await wait(260);
  sample("duck");
  const end = performance.now() + 8000;
  while (
    audio.snapshot().playback.some((p) => p.category === "dialogue") &&
    performance.now() < end
  )
    await wait(50);
  await wait(160);
  sample("release");
  audio.dialogue!.play(ids.dialogue.scout);
  await wait(180);
  audio.dialogue!.skipCurrent({ fadeMs: 80 });
  audio.music.stop({ fadeMs: 120 });
  await wait(300);
  sample("interrupt");
  status("03 / 左右声道");
  const move = (x: number) =>
    audio.spatial.setEmitter({ id: "cal-buoy", transform: { position: { x, y: 0, z: 0 } } });
  move(-4);
  audio.sfx.play(ids.sfx.beacon, { emitterId: "cal-buoy", fadeInMs: 120 });
  await wait(160);
  reset();
  await wait(900);
  sample("left");
  move(4);
  await wait(160);
  reset();
  await wait(900);
  sample("right");
  audio.mix.setBus("master", { volume: 0.2 }, 120);
  await wait(180);
  reset();
  await wait(900);
  sample("volume");
  audio.mix.setBus("master", { muted: true });
  await wait(160);
  reset();
  await wait(900);
  sample("mute");
  audio.mix.setBus("master", { muted: false, volume: 0.4 }, 120);
  audio.sfx.stopEmitter("cal-buoy", { fadeMs: 120 });
  await wait(220);
  sample("end");
  status("校准结束");
}
