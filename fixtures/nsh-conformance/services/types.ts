import type { profile } from "@app/profile";
import type { SaveStore } from "@gamekits/save";
export type ServicePorts = ReturnType<typeof profile.adapters.createAudio> & {
  store: SaveStore;
  closeStore(): Promise<void>;
};
export type SoundAction =
  | "unlock"
  | "music"
  | "stop"
  | "sfx"
  | "talk"
  | "interrupt"
  | "beacon"
  | "side"
  | "volume"
  | "mute"
  | "calibrate";
export type SlotAction = "save" | "load" | "delete" | "list" | "export" | "import";
export interface FieldControls {
  sound(action: SoundAction): Promise<void>;
  slots(action: SlotAction, slot: string, text?: string): Promise<string>;
  status(): string;
  error(e: unknown): void;
  sample(): void;
}
