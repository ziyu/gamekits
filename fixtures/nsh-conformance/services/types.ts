import type { AudioBackend } from "@gamekits/audio-core/backend";
import type { SaveStore } from "@gamekits/save";
export interface ServicePorts {
  backend: AudioBackend;
  store: SaveStore;
  prepare(id: string, bytes: Uint8Array): Promise<void>;
  release(id: string): void;
  poll(): void;
  meter(reset?: boolean): Record<string, unknown>;
  closeStore(): Promise<void>;
}
export type ServicesProfile = (id: string) => ServicePorts;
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
