import { Canvas, computed, signal, Text, type ViewRef } from "nsh";
import { Button, Metric, Panel, Slider, Stack } from "@gamekits/nsh-ui";
import {
  AUDIO_LAB_DISTANCE_CALIBRATION_POINTS,
  AUDIO_LAB_DISTANCE_OWNER_ID,
  AUDIO_LAB_DISTANCE_SPATIAL,
  AUDIO_LAB_FIELD_EXTENT_METERS,
  AUDIO_LAB_FIELD_OWNER_ID,
  AUDIO_LAB_PAN_OWNER_ID,
  audioGainToDecibels,
  audioLabDistanceGain,
  audioLabSpatialMetrics,
  clampAudioLabSpatialPoint
} from "sandbox-domain";
import type { AudioLabActions, AudioLabUiState } from "../scenes/audio-lab/console-state";
import type { AudioLabSpatialPoint } from "../scenes/audio-lab/spatial-calibration";

const SPATIAL_LAYOUT = 0.42 / AUDIO_LAB_FIELD_EXTENT_METERS;
const DIRECTIONS = [
  ["Front", 0, 6],
  ["Right", 6, 0],
  ["Rear", 0, -6],
  ["Left", -6, 0]
] as const;
const KEYS: Record<string, readonly [number, number]> = {
  left: [-1, 0],
  right: [1, 0],
  up: [0, 1],
  down: [0, -1]
};
const TEXT = { color: "#d8eee6", fontSize: 12 };
const formatGain = (gain: number) => `${(gain * 100).toFixed(1)}%`;
const formatDb = (db: number) => (Number.isFinite(db) ? `${db.toFixed(1)} dB` : "−∞ dB");

export function AudioSpatialView(props: {
  state(): AudioLabUiState;
  invoke(action: (actions: AudioLabActions) => void): void;
  disabled(): boolean;
}) {
  const { state, invoke } = props;
  const active = (id: string) =>
    state().snapshot?.playback.some((instance) => instance.ownerId === id) ?? false;
  const metrics = computed(() =>
    audioLabSpatialMetrics(state().fieldListener, state().fieldEmitter)
  );
  const keyboardTarget = signal<"listener" | "emitter">("emitter");
  let field: ViewRef | undefined;
  let drag: { pointer: number; kind: "listener" | "emitter" } | undefined;
  let width = 1;
  let height = 1;

  function move(kind: "listener" | "emitter", point: AudioLabSpatialPoint) {
    const target = clampAudioLabSpatialPoint(point);
    invoke((actions) => {
      if (kind === "listener") actions.setSpatialFieldListener(target);
      else actions.setSpatialFieldEmitter(target);
    });
  }

  function dragPosition(kind: "listener" | "emitter", x: number, y: number) {
    move(kind, { x: (x / width - 0.5) / SPATIAL_LAYOUT, y: (0.5 - y / height) / SPATIAL_LAYOUT });
  }

  return (
    <Panel title="Spatial calibration">
      <Stack direction="row" wrap>
        <Panel title="Stereo pan" subtitle="Constant gain 100%" style={{ flex: 1, minWidth: 240 }}>
          <Slider
            label="Stereo pan position"
            testID="audio-pan"
            min={-1}
            max={1}
            step={0.01}
            value={() => state().stereoPan}
            onChange={(value) => invoke((actions) => actions.setStereoPan(value))}
          />
          <Stack direction="row" wrap>
            <Button
              size="sm"
              label="Pan tone"
              testID="audio-pan-tone"
              disabled={props.disabled}
              active={() => active(AUDIO_LAB_PAN_OWNER_ID)}
              onPress={() => invoke((actions) => actions.toggleStereoPanLoop())}
            />
            <Button
              size="sm"
              label="Auto sweep"
              testID="audio-pan-sweep"
              disabled={props.disabled}
              active={() => state().autoPan}
              onPress={() => invoke((actions) => actions.toggleAutoPan())}
            />
          </Stack>
        </Panel>
        <Panel
          title="Distance attenuation"
          subtitle="Front axis · linear rolloff"
          style={{ flex: 1, minWidth: 280 }}
        >
          <Slider
            label="Emitter distance"
            testID="audio-distance"
            min={0}
            max={AUDIO_LAB_DISTANCE_SPATIAL.maxDistance}
            step={0.1}
            value={() => state().distanceMeters}
            formatValue={(value) => `${value.toFixed(1)} m`}
            onChange={(value) => invoke((actions) => actions.setDistance(value))}
          />
          <Text
            testID="audio-distance-readout"
            style={TEXT}
          >{`${formatGain(audioLabDistanceGain(state().distanceMeters))} · ${formatDb(audioGainToDecibels(audioLabDistanceGain(state().distanceMeters)))}`}</Text>
          <Stack direction="row" wrap>
            {AUDIO_LAB_DISTANCE_CALIBRATION_POINTS.map((distance) => (
              <Button
                size="sm"
                label={`${distance} m · ${formatGain(audioLabDistanceGain(distance))}`}
                testID={`audio-distance-${distance}`}
                active={() => Math.abs(state().distanceMeters - distance) < 0.05}
                onPress={() => invoke((actions) => actions.setDistance(distance))}
              />
            ))}
          </Stack>
          <Button
            size="sm"
            label="Distance tone"
            testID="audio-distance-tone"
            disabled={props.disabled}
            active={() => active(AUDIO_LAB_DISTANCE_OWNER_ID)}
            onPress={() => invoke((actions) => actions.toggleDistanceLoop())}
          />
        </Panel>
      </Stack>
      <Stack direction="row" wrap>
        <Panel
          title="2D listener / emitter field"
          subtitle="Drag L or E. Click the field to move E."
          style={{ flex: 1, minWidth: 270 }}
        >
          <Canvas
            ref={(node) => {
              field = node;
            }}
            testID="audio-spatial-field"
            focusable
            accessibilityLabel="Two-dimensional spatial audio field"
            style={{ height: 230, borderRadius: 6 }}
            onLayout={({ bounds }) => {
              width = Math.max(1, bounds.size.width);
              height = Math.max(1, bounds.size.height);
            }}
            onTouchStart={(event) => {
              if (drag || props.disabled()) return;
              const { identifier, locationX: x, locationY: y } = event;
              const listener = state().fieldListener;
              const lx = width * (0.5 + listener.x * SPATIAL_LAYOUT);
              const ly = height * (0.5 - listener.y * SPATIAL_LAYOUT);
              const kind = Math.hypot(lx - x, ly - y) <= 14 ? "listener" : "emitter";
              drag = { pointer: identifier, kind };
              keyboardTarget.set(kind);
              field?.focus();
              dragPosition(kind, x, y);
            }}
            onTouchMove={(event) => {
              if (drag && drag.pointer === event.identifier)
                dragPosition(drag.kind, event.locationX, event.locationY);
            }}
            onTouchEnd={(event) => {
              if (drag?.pointer === event.identifier) drag = undefined;
            }}
            onTouchCancel={() => {
              drag = undefined;
            }}
            onBlur={() => {
              drag = undefined;
            }}
            captureKeys={["left", "right", "up", "down"]}
            onKeyDown={(event) => {
              const direction = KEYS[event.key.toLowerCase()];
              if (!direction) return;
              const kind = keyboardTarget();
              const point = kind === "listener" ? state().fieldListener : state().fieldEmitter;
              const step = event.modifiers?.shift ? 1 : 0.5;
              move(kind, { x: point.x + direction[0] * step, y: point.y + direction[1] * step });
            }}
            draw={(context, size) => {
              const { fieldListener: listener, fieldEmitter: emitter } = state();
              const w = size.width;
              const h = size.height;
              const lx = w * (0.5 + listener.x * SPATIAL_LAYOUT);
              const ly = h * (0.5 - listener.y * SPATIAL_LAYOUT);
              const ex = w * (0.5 + emitter.x * SPATIAL_LAYOUT);
              const ey = h * (0.5 - emitter.y * SPATIAL_LAYOUT);
              context.fillStyle = "#0a1717";
              context.fillRect(0, 0, w, h);
              context.strokeStyle = "#2d6866";
              context.lineWidth = 1;
              context.beginPath();
              context.moveTo(w / 2, 0);
              context.lineTo(w / 2, h);
              context.moveTo(0, h / 2);
              context.lineTo(w, h / 2);
              context.stroke();
              for (const range of [
                AUDIO_LAB_DISTANCE_SPATIAL.minDistance,
                AUDIO_LAB_DISTANCE_SPATIAL.maxDistance
              ]) {
                context.beginPath();
                context.ellipse(
                  lx,
                  ly,
                  range * SPATIAL_LAYOUT * w,
                  range * SPATIAL_LAYOUT * h,
                  0,
                  0,
                  2 * Math.PI
                );
                context.stroke();
              }
              context.strokeStyle = "#71d8c1";
              context.beginPath();
              context.moveTo(lx, ly);
              context.lineTo(ex, ey);
              context.stroke();
              context.font = "700 11px sans-serif";
              context.textAlign = "center";
              context.fillStyle = "#bfeee1";
              context.fillText("FRONT / +Y", w / 2, 12);
              context.fillText("REAR / −Y", w / 2, h - 6);
              context.fillText("L / −X", 25, h / 2 - 5);
              context.fillText("+X / R", w - 25, h / 2 - 5);
              for (const [label, x, y, color] of [
                ["L", lx, ly, "#71d8c1"],
                ["E", ex, ey, "#f8bd5c"]
              ] as const) {
                context.fillStyle = color;
                context.beginPath();
                context.arc(x, y, 12, 0, 2 * Math.PI);
                context.fill();
                context.fillStyle = "#102422";
                context.fillText(label, x, y + 4);
              }
            }}
          />
        </Panel>
        <Panel
          title="Field measurements"
          subtitle="Min 1 m · Max 12 m"
          style={{ flex: 1, minWidth: 270 }}
        >
          <Stack direction="row" wrap>
            <Metric
              label="Listener x / y"
              value={() =>
                `${state().fieldListener.x.toFixed(1)} / ${state().fieldListener.y.toFixed(1)} m`
              }
            />
            <Metric
              label="Emitter x / y"
              value={() =>
                `${state().fieldEmitter.x.toFixed(1)} / ${state().fieldEmitter.y.toFixed(1)} m`
              }
            />
            <Metric label="Distance" value={() => `${metrics().distanceMeters.toFixed(2)} m`} />
            <Metric label="Bearing" value={() => `${metrics().bearingDegrees.toFixed(0)}°`} />
            <Metric label="Pan" testID="audio-field-pan" value={() => metrics().pan.toFixed(2)} />
            <Metric label="Gain" value={() => formatGain(metrics().gain)} />
            <Metric label="Level" value={() => formatDb(metrics().decibels)} />
            <Metric
              label="Delta x / y"
              value={() => `${metrics().deltaX.toFixed(1)} / ${metrics().deltaY.toFixed(1)} m`}
            />
          </Stack>
          <Stack direction="row" wrap>
            {DIRECTIONS.map(([label, dx, dy]) => (
              <Button
                size="sm"
                label={label}
                testID={`audio-field-${label.toLowerCase()}`}
                onPress={() =>
                  move("emitter", {
                    x: state().fieldListener.x + dx,
                    y: state().fieldListener.y + dy
                  })
                }
              />
            ))}
          </Stack>
          <Stack direction="row" wrap>
            {(["listener", "emitter"] as const).map((kind) => (
              <Button
                size="sm"
                label={`Move ${kind} with arrows`}
                active={() => keyboardTarget() === kind}
                onPress={() => {
                  keyboardTarget.set(kind);
                  field?.focus();
                }}
              />
            ))}
          </Stack>
          <Stack direction="row" wrap>
            <Button
              size="sm"
              label="2D field tone"
              testID="audio-field-tone"
              disabled={props.disabled}
              active={() => active(AUDIO_LAB_FIELD_OWNER_ID)}
              onPress={() => invoke((actions) => actions.toggleSpatialFieldLoop())}
            />
            <Button
              size="sm"
              label="Reset positions"
              testID="audio-field-reset"
              onPress={() => invoke((actions) => actions.resetSpatialField())}
            />
          </Stack>
        </Panel>
      </Stack>
    </Panel>
  );
}
