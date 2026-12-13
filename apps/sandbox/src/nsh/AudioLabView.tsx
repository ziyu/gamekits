import { Canvas, cleanup, signal, Text, View } from "nsh";
import { Badge, Button, Metric, Panel, ScrollList, Slider, Stack } from "@gamekits/nsh-ui";
import { DevToolsOverlayNsh } from "@gamekits/devtools-ui/nsh";
import type { UiRuntime } from "@gamekits/ui-core";
import {
  AUDIO_LAB_MUSIC_PROGRAMS,
  createAudioLabUiStore,
  diagnosticDetail,
  openAudioLab,
  shortTrackName,
  speakerName,
  subtitleFor
} from "sandbox-domain";
import type { AudioLabActions } from "../scenes/audio-lab/console-state";
import { AudioSpatialView } from "./AudioSpatialView";
import { useLabSession, type LabLifecycle } from "./use-lab-session";

const TEXT = { color: "#d8eee6", fontSize: 12 };
const BUSES = ["master", "music", "sfx", "dialogue"] as const;
const FADES = [250, 900, 2400] as const;

export function AudioLabView(props: { uiRuntime: UiRuntime; onLifecycle: LabLifecycle }) {
  const store = createAudioLabUiStore();
  const state = signal(store.getSnapshot());
  const meter = signal<Record<string, unknown>>({});
  const fade = signal<number>(900);
  let meterTime = -Infinity;
  cleanup(store.subscribe(() => state.set(store.getSnapshot())));
  const session = useLabSession(
    () =>
      openAudioLab({
        update: store.patch,
        pushEvent: store.pushEvent,
        setNotice: (notice) => store.patch({ notice }),
        setAutoPan: (autoPan) => store.patch({ autoPan }),
        setMixMode: (mixMode) => store.patch({ mixMode })
      }),
    (running) => {
      const time = state().snapshot?.elapsed ?? 0;
      if (time - meterTime < 100) return;
      meterTime = time;
      meter.set(running.meter(true));
    },
    props.onLifecycle
  );
  const invoke = (action: (actions: AudioLabActions) => void) => {
    const running = session.current();
    if (!running) return;
    props.uiRuntime.setFocus({
      scope: "ui",
      target: "audio-lab-controls",
      reason: "sandbox.audio_control"
    });
    action(running.actions);
  };
  const disabled = () => !session.ready();
  const snapshot = () => state().snapshot;

  return (
    <View testID="audio-lab" style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
      <Stack direction="row" align="center" justify="space-between" wrap>
        <Text style={{ ...TEXT, fontSize: 24, fontWeight: "700" }}>Audio Lab</Text>
        <Badge label={() => `Host ${state().hostPhase}`} />
        <Badge
          testID="audio-assets"
          label={() => `${state().assetLoaded}/${state().assetTotal} assets`}
        />
        <Badge
          testID="audio-unlock-status"
          label={() => `Device ${snapshot()?.unlock ?? "booting"}`}
        />
        <Badge
          testID="audio-output-status"
          label={() => `Output ${snapshot()?.output ?? "waiting"}`}
        />
        <Button
          size="sm"
          variant="primary"
          label="Unlock device"
          testID="audio-unlock"
          disabled={disabled}
          onPress={() => invoke((actions) => actions.unlock())}
        />
        <If
          when={snapshot()?.output === "suspended"}
          else={
            <Button
              size="sm"
              label="Suspend output"
              testID="audio-suspend"
              disabled={disabled}
              onPress={() => invoke((actions) => actions.toggleOutput())}
            />
          }
        >
          <Button
            size="sm"
            label="Resume output"
            testID="audio-resume"
            onPress={() => invoke((actions) => actions.toggleOutput())}
          />
        </If>
      </Stack>
      <Panel title="Output oscilloscope" testID="audio-meter">
        <Canvas
          style={{ height: 45 }}
          accessibilityLabel="Stereo output peak meter"
          draw={(context, size) => {
            const peaks = meter().peak;
            context.fillStyle = "#090d0e";
            context.fillRect(0, 0, size.width, size.height);
            context.fillStyle = "#74d7c2";
            if (Array.isArray(peaks)) {
              for (let channel = 0; channel < 2; channel += 1) {
                context.fillRect(
                  0,
                  channel * 24,
                  size.width * Math.min(1, Number(peaks[channel] ?? 0)),
                  18
                );
              }
            }
          }}
        />
        <Text
          testID="audio-playback-counts"
          style={TEXT}
        >{`Logical instances ${snapshot()?.activePlaybackInstances ?? 0} · Native playback ${snapshot()?.nativePlaybackCount ?? 0} · ${snapshot()?.backend.id ?? "Awaiting backend"}`}</Text>
        <Text
          testID="audio-device-meter"
          style={TEXT}
        >{`${meter().device || "Device pending"} · ${meter().sampleRate || 0} Hz · ${meter().frames || 0} PCM frames${meter().error ? ` · ${meter().error}` : ""}`}</Text>
        <Text testID="audio-notice" style={TEXT}>
          {session.error() || state().notice}
        </Text>
      </Panel>
      <ScrollList testID="audio-controls">
        <Stack gap={10}>
          <Stack direction="row" align="stretch">
            <Panel title="Music transport" style={{ flex: 1 }}>
              <Text
                testID="audio-music-state"
                style={TEXT}
              >{`${shortTrackName(snapshot()?.music.trackId)} · ${snapshot()?.music.status ?? "stopped"} · ${((snapshot()?.music.positionMs ?? 0) / 1000).toFixed(2)}s`}</Text>
              <Stack direction="row" wrap>
                {AUDIO_LAB_MUSIC_PROGRAMS.map((program, index) => (
                  <Button
                    size="sm"
                    testID={`audio-music-${index + 1}`}
                    label={program.label}
                    accessibilityLabel={`${program.label} · ${program.detail}`}
                    active={() => snapshot()?.music.trackId === program.id}
                    disabled={() => disabled() || snapshot()?.music.trackId === program.id}
                    onPress={() => invoke((actions) => actions.selectMusic(program.id, fade()))}
                  />
                ))}
              </Stack>
              <Stack direction="row" wrap>
                {FADES.map((duration) => (
                  <Button
                    size="sm"
                    label={`${duration} ms`}
                    testID={`audio-fade-${duration}`}
                    active={() => fade() === duration}
                    onPress={() => fade.set(duration)}
                  />
                ))}
              </Stack>
              <Stack direction="row" wrap>
                <Button
                  size="sm"
                  label="Pause music"
                  testID="audio-music-pause"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.pauseMusic())}
                />
                <Button
                  size="sm"
                  label="Resume music"
                  testID="audio-music-resume"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.resumeMusic())}
                />
                <Button
                  size="sm"
                  label="Stop music"
                  testID="audio-music-stop"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.stopMusic())}
                />
              </Stack>
              <Slider
                label="Frontier adaptive stem"
                testID="audio-intensity"
                min={0}
                max={1}
                step={0.01}
                value={() => snapshot()?.music.intensity ?? 0}
                onChange={(value) => invoke((actions) => actions.setMusicIntensity(value))}
              />
            </Panel>
            <Panel title="SFX trigger matrix" style={{ flex: 1 }}>
              <Stack direction="row" wrap>
                <Button
                  size="sm"
                  label="Weapon"
                  testID="audio-weapon"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playWeapon())}
                />
                <Button
                  size="sm"
                  label="Burst"
                  testID="audio-burst"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playWeaponBurst())}
                />
                <Button
                  size="sm"
                  label="Impact"
                  testID="audio-impact"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playLayeredImpact())}
                />
                <Button
                  size="sm"
                  label="Interface"
                  testID="audio-interface"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playUiClick())}
                />
                <Button
                  size="sm"
                  label="Scheduled"
                  testID="audio-scheduled"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playUiClick(500))}
                />
                <Button
                  size="sm"
                  label="Dedupe pair"
                  testID="audio-dedupe"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playDedupePair())}
                />
              </Stack>
              <Text
                testID="audio-sfx-stats"
                style={TEXT}
              >{`${snapshot()?.sfx.active ?? 0} active · ${snapshot()?.sfx.rejected ?? 0} rejected · ${snapshot()?.sfx.deduplicated ?? 0} deduped · ${snapshot()?.sfx.distanceCulled ?? 0} culled · ${snapshot()?.sfx.stoppedForConcurrency ?? 0} stolen`}</Text>
            </Panel>
            <Panel title="Dialogue channel" style={{ flex: 1 }}>
              <Text
                testID="audio-dialogue-state"
                style={TEXT}
              >{`${speakerName(snapshot()?.dialogue?.current?.speakerId)} · Queue ${snapshot()?.dialogue?.queue.length ?? 0}`}</Text>
              <Text style={TEXT}>
                {snapshot()?.dialogue?.current
                  ? subtitleFor(snapshot()?.dialogue?.current?.subtitleKey)
                  : "Queue standing by"}
              </Text>
              <Stack direction="row" wrap>
                <Button
                  size="sm"
                  label="Play scout"
                  testID="audio-scout"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playDialogue("scout"))}
                />
                <Button
                  size="sm"
                  label="Queue operator"
                  testID="audio-operator-queue"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.enqueueDialogue("operator"))}
                />
                <Button
                  size="sm"
                  label="Priority replace"
                  testID="audio-operator-replace"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.playDialogue("operator"))}
                />
                <Button
                  size="sm"
                  label="Skip current"
                  testID="audio-dialogue-skip"
                  disabled={disabled}
                  onPress={() => invoke((actions) => actions.skipDialogue())}
                />
              </Stack>
            </Panel>
          </Stack>
          <AudioSpatialView state={state} invoke={invoke} disabled={disabled} />
          <Panel title="Mix desk">
            <Stack direction="row" wrap>
              {(["flat", "music", "sfx"] as const).map((mode) => (
                <Button
                  size="sm"
                  label={mode === "flat" ? "Flat" : `${mode.toUpperCase()} focus`}
                  testID={`audio-mix-${mode}`}
                  disabled={disabled}
                  active={() => state().mixMode === mode}
                  onPress={() => invoke((actions) => actions.setMixMode(mode))}
                />
              ))}
            </Stack>
            <Stack direction="row" wrap>
              {BUSES.map((busId) => {
                const bus = () => snapshot()?.mix.buses.find((candidate) => candidate.id === busId);
                return (
                  <Stack style={{ flex: 1, minWidth: 170 }}>
                    <Slider
                      label={`${busId} bus volume`}
                      testID={`audio-volume-${busId}`}
                      min={0}
                      max={1}
                      step={0.01}
                      value={() => bus()?.volume ?? 1}
                      onChange={(value) => invoke((actions) => actions.setBusVolume(busId, value))}
                    />
                    <Stack direction="row" wrap>
                      <Metric
                        label="Effective"
                        value={() => `${Math.round((bus()?.effectiveVolume ?? 1) * 100)}%`}
                      />
                      <Button
                        size="sm"
                        label={`Mute ${busId}`}
                        testID={`audio-mute-${busId}`}
                        active={() => Boolean(bus()?.muted)}
                        disabled={disabled}
                        onPress={() => invoke((actions) => actions.toggleBusMute(busId))}
                      />
                    </Stack>
                  </Stack>
                );
              })}
            </Stack>
          </Panel>
          <Panel title="Signal ledger">
            <Stack direction="row">
              <Stack style={{ flex: 1 }}>
                <Badge label="Playback events" />
                <Each of={state().events.slice(0, 7)} key={(event) => event.sequence}>
                  {(event) => (
                    <Text
                      style={TEXT}
                    >{`${(event().timestamp / 1000).toFixed(2)}s · ${event().type} · ${event().sourceId ?? event().instanceId ?? ""}`}</Text>
                  )}
                </Each>
              </Stack>
              <Stack style={{ flex: 1 }}>
                <Badge label={() => `Core diagnostics · ${state().diagnostics.length}`} />
                <Each of={state().diagnostics.slice(-7).reverse()} key={(entry) => entry.sequence}>
                  {(entry) => (
                    <Text
                      style={TEXT}
                    >{`${entry().type.replace("audio.", "")} · ${diagnosticDetail(entry())}`}</Text>
                  )}
                </Each>
              </Stack>
            </Stack>
          </Panel>
        </Stack>
      </ScrollList>
      <If when={session.ready() && session.current()?.devtools !== undefined}>
        <DevToolsOverlayNsh runtime={session.current()!.devtools!} uiRuntime={props.uiRuntime} />
      </If>
    </View>
  );
}
