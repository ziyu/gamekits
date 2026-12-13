declare module "sandbox-ai-art" {
  type TextureName =
    | "berries"
    | "clover"
    | "fallen-log"
    | "hedgehog"
    | "mouse"
    | "mushrooms"
    | "rabbit"
    | "rock"
    | "seeds"
    | "shelter"
    | "squirrel"
    | "water"
    | "terrain-alert"
    | "terrain-dawn"
    | "terrain-day"
    | "terrain-dusk"
    | "terrain-night";
  export const textures: Record<TextureName, import("nsh").ImageAsset>;
}
