/** Byte readers retain private values without exposing mutable backing buffers. */
const byteReaders = new WeakMap<() => unknown, Uint8Array>();

/** Data packs contain plain data and memory-asset bytes, not executable objects. */
export class DataValueError extends Error {
  constructor(
    readonly path: string,
    message: string
  ) {
    super(message);
    this.name = "DataValueError";
  }
}

export function cloneDataValue<T>(value: T): T {
  return copyValue(value, "$", new Map(), new Set()) as T;
}

function copyValue(
  value: unknown,
  path: string,
  copies: Map<object, unknown>,
  ancestors: Set<object>
): unknown {
  if (typeof value === "function" || typeof value === "symbol") {
    throw new DataValueError(path, "Data values cannot contain functions or symbols");
  }
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (ancestors.has(value)) {
    throw new DataValueError(path, "Data values cannot contain cycles");
  }
  if (copies.has(value)) {
    return copies.get(value);
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    if (value instanceof Uint8Array) {
      const bytes = new Uint8Array(value);
      copies.set(value, bytes);
      return bytes;
    }
    throw new DataValueError(path, "Data values must use plain objects and arrays");
  }

  const copy: object = Array.isArray(value) ? [] : prototype === null ? Object.create(null) : {};
  if (Array.isArray(copy) && Array.isArray(value)) {
    copy.length = value.length;
  }
  copies.set(value, copy);
  ancestors.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") {
      continue;
    }
    if (typeof key === "symbol") {
      throw new DataValueError(path, "Data values cannot contain symbol properties");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    let propertyValue: unknown = descriptor.value;
    if (!Object.hasOwn(descriptor, "value")) {
      const bytes =
        descriptor.get && descriptor.set === undefined
          ? byteReaders.get(descriptor.get)
          : undefined;
      if (!bytes) {
        throw new DataValueError(`${path}.${key}`, "Data values cannot contain accessors");
      }
      propertyValue = bytes;
    }
    const copied = copyValue(propertyValue, `${path}.${key}`, copies, ancestors);
    if (key === "__proto__" || !descriptor.enumerable) {
      Object.defineProperty(copy, key, {
        value: copied,
        enumerable: descriptor.enumerable === true,
        configurable: true,
        writable: true
      });
    } else {
      (copy as Record<string, unknown>)[key] = copied;
    }
  }
  ancestors.delete(value);
  return copy;
}

/**
 * Only called on owned copies. Byte leaves are protected by their owning property;
 * unlike a Proxy, each read is a genuine Uint8Array usable by native resource APIs.
 * A byte value at the root must be wrapped in an entry/document before exposure.
 */
export function freezeDataValue<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    if (value instanceof Uint8Array) return value;
    for (const key of Reflect.ownKeys(value)) {
      const propertyValue = (value as Record<string | symbol, unknown>)[key];
      if (propertyValue instanceof Uint8Array) {
        const read = (): Uint8Array => new Uint8Array(propertyValue);
        byteReaders.set(read, propertyValue);
        Object.defineProperty(value, key, {
          get: read,
          enumerable: Object.getOwnPropertyDescriptor(value, key)!.enumerable === true,
          configurable: false
        });
      } else {
        freezeDataValue(propertyValue);
      }
    }
    Object.freeze(value);
  }
  return value;
}
