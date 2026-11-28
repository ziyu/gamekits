import { dataKeyIdentity } from "./data-key";
import type { DataKey, DataReference } from "./types";

export function dataKeyString(key: DataKey): string {
  return `${key.type}:${key.id}`;
}

export class DataReferenceGraph {
  private readonly edges: DataReference[] = [];

  add(reference: DataReference): void {
    const edge: DataReference = {
      from: Object.freeze({ type: reference.from.type, id: reference.from.id }),
      to: Object.freeze({ type: reference.to.type, id: reference.to.id }),
      path: reference.path,
      optional: reference.optional
    };
    if (reference.sourcePackId !== undefined) {
      edge.sourcePackId = reference.sourcePackId;
    }
    this.edges.push(Object.freeze(edge));
  }

  addMany(references: DataReference[]): void {
    for (const reference of references) {
      this.add(reference);
    }
  }

  references(): DataReference[] {
    return [...this.edges];
  }

  referencesFrom(key: DataKey): DataReference[] {
    const from = dataKeyIdentity(key);
    return this.edges.filter((reference) => dataKeyIdentity(reference.from) === from);
  }

  referencesTo(key: DataKey): DataReference[] {
    const to = dataKeyIdentity(key);
    return this.edges.filter((reference) => dataKeyIdentity(reference.to) === to);
  }

  clear(): void {
    this.edges.length = 0;
  }
}
