declare module "sandbox-ai-art" {
  import type { ImageAsset } from "@gamekits/ui-kit";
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
  export const textures: Record<TextureName, ImageAsset>;
}
