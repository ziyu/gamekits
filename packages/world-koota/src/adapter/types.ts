import type { CheckpointGameWorld } from "@gamekits/world";

/** The app or session that creates this world also owns its native resources. */
export type KootaGameWorld = CheckpointGameWorld & {
  /** Releases native world capacity and all adapter indexes exactly once. */
  dispose(): void;
  isDisposed(): boolean;
};
