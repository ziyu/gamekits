import type { PhysicsBackendAdapter, PhysicsSceneCheckpoint } from "@gamekits/physics-core";

type RapierPayload = { bytes: Uint8Array; integrity?: number; [field: string]: unknown };

// The compat adapters replace the live world before mapping all restored handles. Reject
// accidental corruption of their solver bytes or ID tables before invoking that method.
// Not authentication. No extra copy of the WASM snapshot; `byteLength` retains its solver-byte meaning.
function digest(checkpoint: PhysicsSceneCheckpoint, dimension: string): number {
  const { bytes, integrity: _integrity, ...table } = checkpoint.payload as RapierPayload;
  if (!(bytes instanceof Uint8Array) || bytes.length !== checkpoint.byteLength)
    throw Error("Invalid Rapier checkpoint byte length");
  const metadata = JSON.stringify([dimension, checkpoint.backend, checkpoint.sceneId, table]);
  let hash = 2166136261;
  for (let i = 0; i < metadata.length; i++)
    hash = Math.imul(hash ^ metadata.charCodeAt(i), 16777619);
  for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i]!, 16777619);
  return hash >>> 0;
}

export function checkedWebCheckpoints(backend: PhysicsBackendAdapter): PhysicsBackendAdapter {
  return {
    ...backend,
    createScene(config) {
      const scene = backend.createScene(config);
      return {
        ...scene,
        captureCheckpoint() {
          const cp = scene.captureCheckpoint!();
          (cp.payload as RapierPayload).integrity = digest(cp, backend.dimension);
          return cp;
        },
        restoreCheckpoint(cp) {
          if (
            cp.backend !== backend.id ||
            cp.sceneId !== scene.id ||
            digest(cp, backend.dimension) !== (cp.payload as RapierPayload).integrity
          )
            throw Error("Incompatible or damaged Rapier checkpoint");
          scene.restoreCheckpoint!(cp);
        }
      };
    }
  };
}
