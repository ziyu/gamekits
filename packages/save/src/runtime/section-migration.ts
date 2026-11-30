import { assertSaveEnvelope } from "./codec";
import { createSaveError } from "./errors";
import type { SaveSectionMigration, SaveSectionMigrationRegistry, SaveVersion } from "./types";

/** Section schemas evolve independently of the shared save envelope schema. */
export function createSaveSectionMigrationRegistry(
  migrations: SaveSectionMigration[] = []
): SaveSectionMigrationRegistry {
  const registry = new Map<string, SaveSectionMigration>();
  const result: SaveSectionMigrationRegistry = {
    register(migration) {
      if (
        !migration.id ||
        !migration.sectionId ||
        !migration.from ||
        !migration.to ||
        migration.from === migration.to ||
        typeof migration.migrate !== "function"
      ) {
        throw createSaveError("save.section_migration_invalid", "Invalid section migration");
      }
      const key = JSON.stringify([migration.sectionId, migration.from, migration.to]);
      if (registry.has(key)) {
        throw createSaveError(
          "save.section_migration_duplicate",
          "A section migration path is already registered",
          { sectionId: migration.sectionId, from: migration.from, to: migration.to }
        );
      }
      registry.set(key, { ...migration });
    },
    plan(sectionId, from, to) {
      if (from === to) return [];
      const queue: Array<{ version: SaveVersion; path: SaveSectionMigration[] }> = [
        { version: from, path: [] }
      ];
      const visited = new Set([from]);
      for (let index = 0; index < queue.length; index++) {
        const current = queue[index]!;
        for (const migration of registry.values()) {
          if (
            migration.sectionId !== sectionId ||
            migration.from !== current.version ||
            visited.has(migration.to)
          )
            continue;
          const path = [...current.path, migration];
          if (migration.to === to) return path.map((step) => ({ ...step }));
          visited.add(migration.to);
          queue.push({ version: migration.to, path });
        }
      }
      throw createSaveError("save.section_migration_missing", "Missing section migration path", {
        sectionId,
        from,
        to
      });
    },
    async migrate(envelope, targets) {
      assertSaveEnvelope(envelope);
      const current = structuredClone(envelope);
      for (const target of targets) {
        const section = current.payload.sections[target.id];
        // Required/missing sections remain the contributor validator's responsibility.
        if (!section) continue;
        const plan = result.plan(target.id, section.version, target.version);
        for (const migration of plan) {
          try {
            const next = await migration.migrate(
              structuredClone(current.payload.sections[target.id]!),
              structuredClone(current)
            );
            if (!next || next.id !== target.id || next.version !== migration.to) {
              throw new Error(`Migration must produce ${target.id} version ${migration.to}`);
            }
            current.payload.sections[target.id] = structuredClone(next);
            delete current.checksum;
            assertSaveEnvelope(current);
          } catch (error) {
            throw createSaveError("save.section_migration_failed", "Section migration failed", {
              migrationId: migration.id,
              sectionId: target.id,
              from: migration.from,
              to: migration.to,
              cause: error instanceof Error ? error.message : String(error)
            });
          }
        }
      }
      return current;
    },
    migrations() {
      return [...registry.values()].map((migration) => ({ ...migration }));
    }
  };
  for (const migration of migrations) result.register(migration);
  return result;
}
