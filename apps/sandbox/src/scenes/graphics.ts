import type { profile } from "@app/profile";

type Graphics = typeof profile.adapters.graphics;
export type SceneViewport = ReturnType<Graphics["openViewport"]>;
export type Scene2D = ReturnType<Graphics["createScene2D"]>;
export type SpriteSheet = ReturnType<Graphics["compileSpritesheet"]>;
export type SceneNode = NonNullable<ReturnType<Scene2D["getNode"]>>;
export type DrawCommand = NonNullable<
  NonNullable<Parameters<Scene2D["buildDrawList2D"]>[1]>["beforeCommands"]
>[number];
