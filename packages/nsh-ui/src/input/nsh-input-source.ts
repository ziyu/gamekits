import type {
  InputModifiers,
  InputScopeId,
  InputSourceAdapter,
  NormalizedInputEvent
} from "@gamekits/input-core";

export type NshModifiersLike = {
  control?: boolean;
  alt?: boolean;
  shift?: boolean;
  platform?: boolean;
};

export type NshKeyEventLike = {
  key: string;
  code?: string;
  modifiers?: NshModifiersLike;
  repeat?: boolean;
  timestamp?: number;
  cancelled?: boolean;
};

export type NshPointLike = {
  x: number;
  y: number;
};

export type NshPressEventLike = {
  position: NshPointLike;
  modifiers?: NshModifiersLike;
  clickCount?: number;
};

export type NshMouseEventLike = {
  position: NshPointLike;
  modifiers?: NshModifiersLike;
  pressedButton?: "left" | "right" | "middle" | "back" | "forward" | null;
  button?: "left" | "right" | "middle" | "back" | "forward" | null;
  pointerType?: "mouse" | "pen" | "touch";
};

export type NshWheelEventLike = {
  position: NshPointLike;
  delta: NshPointLike;
  deltaMode?: "points" | "lines";
  modifiers?: NshModifiersLike;
};

export type NshTouchEventLike = {
  identifier?: number | string;
  locationX?: number;
  locationY?: number;
  pageX?: number;
  pageY?: number;
  timestamp?: number;
};

export type NshViewportTransform = {
  viewWidth: number;
  viewHeight: number;
  logicalWidth?: number | undefined;
  logicalHeight?: number | undefined;
};

export type NshProjectedPoint = {
  x: number;
  y: number;
  inside: boolean;
};

/**
 * Projects layout-point coordinates inside a `GameViewport` into optional letterboxed
 * logical coordinates without double-multiplying DPR.
 */
export function projectViewportPoint(
  point: NshPointLike,
  transform?: NshViewportTransform
): NshProjectedPoint {
  if (!transform || transform.viewWidth <= 0 || transform.viewHeight <= 0) {
    return { x: point.x, y: point.y, inside: true };
  }
  const lw = transform.logicalWidth;
  const lh = transform.logicalHeight;
  if (!lw || !lh || lw <= 0 || lh <= 0) {
    const inside =
      point.x >= 0 &&
      point.y >= 0 &&
      point.x <= transform.viewWidth &&
      point.y <= transform.viewHeight;
    return { x: point.x, y: point.y, inside };
  }
  const scale = Math.min(transform.viewWidth / lw, transform.viewHeight / lh);
  const fittedW = lw * scale;
  const fittedH = lh * scale;
  const offsetX = (transform.viewWidth - fittedW) * 0.5;
  const offsetY = (transform.viewHeight - fittedH) * 0.5;
  const localX = (point.x - offsetX) / scale;
  const localY = (point.y - offsetY) / scale;
  const inside = localX >= 0 && localY >= 0 && localX <= lw && localY <= lh;
  return { x: localX, y: localY, inside };
}

export type NshInputSink = {
  setScope(scope: InputScopeId | undefined): void;
  setViewportTransform(transform: NshViewportTransform | undefined): void;
  keyDown(event: NshKeyEventLike): void;
  keyUp(event: NshKeyEventLike): void;
  pressDown(event: NshPressEventLike, button?: string): void;
  pressUp(event: NshPressEventLike, button?: string): void;
  mouseMove(event: NshMouseEventLike): void;
  mouseUp(event: NshMouseEventLike): void;
  wheel(event: NshWheelEventLike): void;
  touchStart(event: NshTouchEventLike): void;
  touchMove(event: NshTouchEventLike): void;
  touchEnd(event: NshTouchEventLike): void;
  touchCancel(event: NshTouchEventLike): void;
  cancelAll(): void;
};

export type CreateNshInputSourceOptions = {
  onInput: (event: NormalizedInputEvent) => void;
  scope?: InputScopeId | undefined;
  source?: string | undefined;
  clock?: (() => number) | undefined;
  viewportTransform?: NshViewportTransform | undefined;
};

export type NshInputSource = InputSourceAdapter & {
  readonly id: string;
  readonly sink: NshInputSink;
};

export function createNshInputSource(options: CreateNshInputSourceOptions): NshInputSource {
  const source = options.source ?? "input.nsh";
  const clock = options.clock ?? defaultClock;
  let started = false;
  let sequence = 0;
  let activeScope: InputScopeId | undefined = options.scope ?? "game";
  let transform: NshViewportTransform | undefined = options.viewportTransform;

  const heldKeys = new Set<string>();
  const heldButtons = new Set<string>();
  const activeTouches = new Map<string, NshPointLike>();
  let lastMouse: NshPointLike | undefined;

  const nextId = (prefix: string): string => {
    sequence += 1;
    return `${source}:${prefix}:${sequence}`;
  };

  const emit = (event: NormalizedInputEvent): void => {
    if (!started) return;
    options.onInput(event);
  };

  const normalizeModifiers = (raw?: NshModifiersLike): InputModifiers | undefined => {
    if (!raw) return undefined;
    const result: InputModifiers = {};
    if (raw.shift) result.shift = true;
    if (raw.control) result.ctrl = true;
    if (raw.alt) result.alt = true;
    if (raw.platform) result.meta = true;
    return Object.keys(result).length > 0 ? result : undefined;
  };

  const resolveKeyCode = (event: NshKeyEventLike): string =>
    event.code && event.code.length > 0 ? event.code : event.key;

  const mapButton = (raw?: string | null): string => {
    switch (raw) {
      case "right":
        return "MouseRight";
      case "middle":
        return "MouseMiddle";
      case "back":
        return "MouseBack";
      case "forward":
        return "MouseForward";
      default:
        return "MouseLeft";
    }
  };

  const cancelAll = (): void => {
    const timestamp = clock();
    for (const code of heldKeys) {
      emit({
        id: nextId("key-cancel"),
        device: "keyboard",
        phase: "cancelled",
        code,
        value: 0,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp,
        source
      });
    }
    heldKeys.clear();

    for (const button of heldButtons) {
      emit({
        id: nextId("mouse-cancel"),
        device: "mouse",
        phase: "cancelled",
        button,
        value: 0,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp,
        source
      });
    }
    heldButtons.clear();

    for (const [pointerId, point] of activeTouches) {
      emit({
        id: nextId("touch-cancel"),
        device: "touch",
        phase: "cancelled",
        pointerId,
        x: point.x,
        y: point.y,
        value: 0,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp,
        source
      });
    }
    activeTouches.clear();
  };

  const sink: NshInputSink = {
    setScope(scope) {
      if (scope !== activeScope && (scope === undefined || scope === "none")) {
        cancelAll();
      }
      activeScope = scope;
    },
    setViewportTransform(nextTransform) {
      transform = nextTransform;
    },
    keyDown(event) {
      if (event.repeat) return;
      const code = resolveKeyCode(event);
      if (heldKeys.has(code)) return;
      heldKeys.add(code);
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("key-down"),
        device: "keyboard",
        phase: "pressed",
        code,
        value: 1,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    keyUp(event) {
      const code = resolveKeyCode(event);
      heldKeys.delete(code);
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("key-up"),
        device: "keyboard",
        phase: event.cancelled ? "cancelled" : "released",
        code,
        value: 0,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    pressDown(event, rawButton) {
      const projected = projectViewportPoint(event.position, transform);
      const button = mapButton(rawButton);
      heldButtons.add(button);
      lastMouse = { x: projected.x, y: projected.y };
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("mouse-down"),
        device: "mouse",
        phase: "pressed",
        button,
        x: projected.x,
        y: projected.y,
        value: 1,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: clock(),
        source,
        originalEvent: event
      });
    },
    pressUp(event, rawButton) {
      const projected = projectViewportPoint(event.position, transform);
      const button = mapButton(rawButton);
      heldButtons.delete(button);
      lastMouse = { x: projected.x, y: projected.y };
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("mouse-up"),
        device: "mouse",
        phase: "released",
        button,
        x: projected.x,
        y: projected.y,
        value: 0,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: clock(),
        source,
        originalEvent: event
      });
    },
    mouseMove(event) {
      const projected = projectViewportPoint(event.position, transform);
      const dx = lastMouse ? projected.x - lastMouse.x : 0;
      const dy = lastMouse ? projected.y - lastMouse.y : 0;
      lastMouse = { x: projected.x, y: projected.y };
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("mouse-move"),
        device: event.pointerType === "pen" ? "pen" : "mouse",
        phase: "moved",
        x: projected.x,
        y: projected.y,
        dx,
        dy,
        ...(event.pressedButton ? { button: mapButton(event.pressedButton) } : {}),
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: clock(),
        source,
        originalEvent: event
      });
    },
    mouseUp(event) {
      const projected = projectViewportPoint(event.position, transform);
      const button = mapButton(event.button);
      heldButtons.delete(button);
      lastMouse = { x: projected.x, y: projected.y };
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("mouse-up"),
        device: event.pointerType === "pen" ? "pen" : "mouse",
        phase: "released",
        button,
        x: projected.x,
        y: projected.y,
        value: 0,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: clock(),
        source,
        originalEvent: event
      });
    },
    wheel(event) {
      const projected = projectViewportPoint(event.position, transform);
      const scale = event.deltaMode === "lines" ? 16 : 1;
      const modifiers = normalizeModifiers(event.modifiers);
      emit({
        id: nextId("wheel"),
        device: "mouse",
        phase: "scrolled",
        x: projected.x,
        y: projected.y,
        dx: event.delta.x * scale,
        dy: event.delta.y * scale,
        wheelDelta: event.delta.y * scale,
        ...(modifiers ? { modifiers } : {}),
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: clock(),
        source,
        originalEvent: event
      });
    },
    touchStart(event) {
      const pointerId = String(event.identifier ?? "0");
      const rawPoint = {
        x: event.locationX ?? event.pageX ?? 0,
        y: event.locationY ?? event.pageY ?? 0
      };
      const projected = projectViewportPoint(rawPoint, transform);
      activeTouches.set(pointerId, { x: projected.x, y: projected.y });
      emit({
        id: nextId("touch-start"),
        device: "touch",
        phase: "pressed",
        pointerId,
        x: projected.x,
        y: projected.y,
        value: 1,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    touchMove(event) {
      const pointerId = String(event.identifier ?? "0");
      const rawPoint = {
        x: event.locationX ?? event.pageX ?? 0,
        y: event.locationY ?? event.pageY ?? 0
      };
      const projected = projectViewportPoint(rawPoint, transform);
      const prev = activeTouches.get(pointerId);
      const dx = prev ? projected.x - prev.x : 0;
      const dy = prev ? projected.y - prev.y : 0;
      activeTouches.set(pointerId, { x: projected.x, y: projected.y });
      emit({
        id: nextId("touch-move"),
        device: "touch",
        phase: "moved",
        pointerId,
        x: projected.x,
        y: projected.y,
        dx,
        dy,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    touchEnd(event) {
      const pointerId = String(event.identifier ?? "0");
      const rawPoint = {
        x: event.locationX ?? event.pageX ?? 0,
        y: event.locationY ?? event.pageY ?? 0
      };
      const projected = projectViewportPoint(rawPoint, transform);
      activeTouches.delete(pointerId);
      emit({
        id: nextId("touch-end"),
        device: "touch",
        phase: "released",
        pointerId,
        x: projected.x,
        y: projected.y,
        value: 0,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    touchCancel(event) {
      const pointerId = String(event.identifier ?? "0");
      const rawPoint = {
        x: event.locationX ?? event.pageX ?? 0,
        y: event.locationY ?? event.pageY ?? 0
      };
      const projected = projectViewportPoint(rawPoint, transform);
      activeTouches.delete(pointerId);
      emit({
        id: nextId("touch-cancel"),
        device: "touch",
        phase: "cancelled",
        pointerId,
        x: projected.x,
        y: projected.y,
        value: 0,
        ...(activeScope ? { scope: activeScope } : {}),
        timestamp: event.timestamp ?? clock(),
        source,
        originalEvent: event
      });
    },
    cancelAll
  };

  return {
    id: source,
    sink,
    start() {
      started = true;
    },
    stop() {
      if (started) cancelAll();
      started = false;
    },
    destroy() {
      if (started) cancelAll();
      started = false;
      lastMouse = undefined;
    }
  };
}

function defaultClock(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}
