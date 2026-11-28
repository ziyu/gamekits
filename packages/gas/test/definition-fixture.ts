import type { DataRegistry } from "@gamekits/data";

/** An intentionally corruptible provider exercises GAS's own defensive validation. */
export function createMutableDefinitionFixture(source: DataRegistry): DataRegistry {
  const values = new Map<string, unknown>();
  return {
    ...source,
    getValue<T>(type: string, id: string): T {
      const key = JSON.stringify([type, id]);
      if (!values.has(key)) values.set(key, structuredClone(source.getValue(type, id)));
      return values.get(key) as T;
    }
  };
}
