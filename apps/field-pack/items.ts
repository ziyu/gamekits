export type ItemKind = "flask" | "gem" | "compass" | "herb" | "key" | "scroll";
export type Item = {
  id: string;
  name: string;
  kind: ItemKind;
  grade: "Common" | "Rare" | "Relic";
  quantity: number;
  cooldown: number;
  note: string;
};
const supplies: readonly Item[] = [
  {
    id: "tonic",
    name: "Ember tonic",
    kind: "flask",
    grade: "Rare",
    quantity: 3,
    cooldown: 0,
    note: "Brewed from the last red berries above the snow line."
  },
  {
    id: "north",
    name: "North finder",
    kind: "compass",
    grade: "Relic",
    quantity: 1,
    cooldown: 0,
    note: "Its brass needle points toward the old survey camp."
  },
  {
    id: "mint",
    name: "River mint",
    kind: "herb",
    grade: "Common",
    quantity: 8,
    cooldown: 0,
    note: "Fold a leaf into hot water for a clear head."
  },
  {
    id: "shoal",
    name: "Shoal crystal",
    kind: "gem",
    grade: "Rare",
    quantity: 2,
    cooldown: 2,
    note: "Blue light gathers inside its fractured faces."
  },
  {
    id: "pass",
    name: "Pass chart",
    kind: "scroll",
    grade: "Common",
    quantity: 2,
    cooldown: 0,
    note: "A pencil sketch of the lower switchbacks."
  },
  {
    id: "gate",
    name: "Gate key",
    kind: "key",
    grade: "Relic",
    quantity: 1,
    cooldown: 0,
    note: "Cut for a lock the expedition has yet to find."
  },
  {
    id: "amber",
    name: "Sun amber",
    kind: "gem",
    grade: "Relic",
    quantity: 4,
    cooldown: 0,
    note: "Warm even after a night in the frost."
  },
  {
    id: "salve",
    name: "Pine salve",
    kind: "flask",
    grade: "Common",
    quantity: 5,
    cooldown: 1,
    note: "A resinous balm sealed with beeswax."
  },
  {
    id: "fern",
    name: "Silver fern",
    kind: "herb",
    grade: "Rare",
    quantity: 3,
    cooldown: 0,
    note: "The undersides of the fronds catch the moonlight."
  }
];
export function stockPack(): Item[] {
  return supplies.map((item) => ({ ...item }));
}
export type PackCommand =
  | { type: "move"; source: string; target: string }
  | { type: "use"; id: string }
  | { type: "rest" }
  | { type: "sort" };
export function applyCommand(items: readonly Item[], command: PackCommand): readonly Item[] {
  switch (command.type) {
    case "sort":
      return [...items].sort((a, b) => a.name.localeCompare(b.name));
    case "rest":
      return items.map((item) => (item.cooldown ? { ...item, cooldown: item.cooldown - 1 } : item));
    case "use": {
      const item = items.find((row) => row.id === command.id);
      if (!item || item.cooldown || !item.quantity) return items;
      return items.flatMap((row) =>
        row !== item
          ? [row]
          : row.quantity === 1
            ? []
            : [{ ...row, quantity: row.quantity - 1, cooldown: 2 }]
      );
    }
    case "move": {
      const from = items.findIndex((item) => item.id === command.source),
        to = items.findIndex((item) => item.id === command.target);
      if (from < 0 || to < 0 || from === to) return items;
      const next = [...items];
      [next[from], next[to]] = [items[to]!, items[from]!];
      return next;
    }
  }
}
