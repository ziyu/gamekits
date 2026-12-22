import type { AudioBackend } from "@gamekits/audio-core/backend";
export interface ServicePorts {
  backend: AudioBackend;
  prepare(id: string, bytes: Uint8Array): Promise<void>;
  release(id: string): void;
  poll(): void;
  meter(reset?: boolean): Record<string, unknown>;
}
export type ServicesProfile = () => ServicePorts;
