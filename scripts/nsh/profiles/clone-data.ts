// The Sandbox runtime clones data transfer objects and typed byte checkpoints. NSH release
// has no structuredClone global. Inject this binding only in that profile, not into the VM.
export function structuredClone<T>(value: T): T {
  const seen = new Map<object, unknown>();
  function copy(x: unknown): unknown {
    if (typeof x === "symbol" || typeof x === "function") throw Error("Uncloneable gameplay data");
    if (x === null || typeof x !== "object") return x;
    if (seen.has(x)) return seen.get(x);
    if (x instanceof ArrayBuffer) {
      const b = x.slice(0);
      seen.set(x, b);
      return b;
    }
    if (x instanceof Uint8Array) {
      const b = new Uint8Array(copy(x.buffer) as ArrayBuffer, x.byteOffset, x.length);
      seen.set(x, b);
      return b;
    }
    if (x instanceof Map) {
      const m = new Map();
      seen.set(x, m);
      for (const [k, v] of x) m.set(copy(k), copy(v));
      return m;
    }
    if (x instanceof Set) {
      const s = new Set();
      seen.set(x, s);
      for (const v of x) s.add(copy(v));
      return s;
    }
    const array = Array.isArray(x);
    if (
      !array &&
      Object.getPrototypeOf(x) !== Object.prototype &&
      Object.getPrototypeOf(x) !== null
    )
      throw Error("Unsupported gameplay data prototype");
    const y = array ? new Array(x.length) : {};
    seen.set(x, y);
    for (const [k, v] of Object.entries(x))
      Object.defineProperty(y, k, {
        value: copy(v),
        enumerable: true,
        writable: true,
        configurable: true
      });
    return y;
  }
  return copy(value) as T;
}
