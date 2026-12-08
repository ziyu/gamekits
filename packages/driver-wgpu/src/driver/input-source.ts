import type {
  InputModifiers,
  InputSourceAdapter,
  NormalizedInputEvent
} from "@gamekits/input-core";
import type { WgpuNativeHostBridge, WgpuNativeInputEvent } from "./types";

export type WgpuDriverInputSourceOptions = {
  bridge: () => WgpuNativeHostBridge | undefined;
  onInput: (event: NormalizedInputEvent) => void;
  source?: string | undefined;
  clock?: (() => number) | undefined;
};

export function createWgpuInputSource(options: WgpuDriverInputSourceOptions): InputSourceAdapter {
  let started = false;
  let sequence = 0;
  let unsubscribePush: (() => void) | undefined;
  const source = options.source ?? "input.wgpu";
  const clock = options.clock ?? defaultClock;

  const dispatchNativeEvent = (raw: WgpuNativeInputEvent): void => {
    if (!started) {
      return;
    }
    sequence += 1;
    options.onInput(
      normalizeWgpuInputEvent(raw, `${source}:${sequence}`, source, raw.timestamp ?? clock())
    );
  };

  return {
    start() {
      if (started) {
        return;
      }
      started = true;
      const bridge = options.bridge();
      if (bridge?.onInputEvent) {
        unsubscribePush = bridge.onInputEvent(dispatchNativeEvent);
      }
    },
    stop() {
      if (!started) {
        return;
      }
      started = false;
      unsubscribePush?.();
      unsubscribePush = undefined;
    },
    poll() {
      if (!started) {
        return;
      }
      const events = options.bridge()?.pollInputEvents?.();
      if (!events || events.length === 0) {
        return;
      }
      for (const event of events) {
        dispatchNativeEvent(event);
      }
    },
    destroy() {
      this.stop();
    }
  };
}

export function normalizeWgpuInputEvent(
  event: WgpuNativeInputEvent,
  id: string,
  source: string,
  timestamp: number
): NormalizedInputEvent {
  const modifiers = normalizeModifiers(event.modifiers);

  switch (event.kind) {
    case "key_down":
      return {
        id,
        device: "keyboard",
        phase: "pressed",
        ...(event.code === undefined ? {} : { code: event.code }),
        value: 1,
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
    case "key_up":
      return {
        id,
        device: "keyboard",
        phase: "released",
        ...(event.code === undefined ? {} : { code: event.code }),
        value: 0,
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
    case "pointer_down":
      return {
        id,
        device: "mouse",
        phase: "pressed",
        button: mapMouseButton(event.button),
        value: 1,
        ...(event.x === undefined ? {} : { x: event.x }),
        ...(event.y === undefined ? {} : { y: event.y }),
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
    case "pointer_up":
      return {
        id,
        device: "mouse",
        phase: "released",
        button: mapMouseButton(event.button),
        value: 0,
        ...(event.x === undefined ? {} : { x: event.x }),
        ...(event.y === undefined ? {} : { y: event.y }),
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
    case "pointer_move":
      return {
        id,
        device: "mouse",
        phase: "moved",
        ...(event.x === undefined ? {} : { x: event.x }),
        ...(event.y === undefined ? {} : { y: event.y }),
        ...(event.dx === undefined ? {} : { dx: event.dx }),
        ...(event.dy === undefined ? {} : { dy: event.dy }),
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
    case "wheel":
      return {
        id,
        device: "mouse",
        phase: "scrolled",
        ...(event.x === undefined ? {} : { x: event.x }),
        ...(event.y === undefined ? {} : { y: event.y }),
        ...(event.wheelDelta === undefined ? {} : { wheelDelta: event.wheelDelta }),
        ...(modifiers ? { modifiers } : {}),
        timestamp,
        source,
        originalEvent: event
      };
  }
}

function mapMouseButton(button: number | undefined): string {
  switch (button) {
    case 0:
      return "left";
    case 1:
      return "middle";
    case 2:
      return "right";
    default:
      return button === undefined ? "left" : `button${button}`;
  }
}

function normalizeModifiers(raw: WgpuNativeInputEvent["modifiers"]): InputModifiers | undefined {
  if (!raw) {
    return undefined;
  }
  const result: InputModifiers = {};
  if (raw.shift !== undefined) result.shift = raw.shift;
  if (raw.ctrl !== undefined) result.ctrl = raw.ctrl;
  if (raw.alt !== undefined) result.alt = raw.alt;
  if (raw.meta !== undefined) result.meta = raw.meta;
  return result;
}

function defaultClock(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
