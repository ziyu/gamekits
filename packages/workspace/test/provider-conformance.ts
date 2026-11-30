import { expect } from "vitest";
import type { WorkspaceProvider } from "../src/contract.js";

/** Shared adapter conformance: the fixture must supply an empty assets/conformance.json path. */
export async function verifyProviderConformance(provider: WorkspaceProvider): Promise<void> {
  const path = "assets/conformance.json";
  const created = await provider.writeText(path, "original", { expectedRevision: null });
  try {
    expect((await provider.readText(path)).text).toBe("original");
    expect((await provider.list("assets")).some((entry) => entry.path === path)).toBe(true);
    await expect(
      provider.writeText(path, "overwrite", { expectedRevision: null })
    ).rejects.toMatchObject({ code: "workspace.conflict" });
    const next = await provider.writeText(path, "updated", { expectedRevision: created.revision });
    expect(next.revision).not.toBe(created.revision);
    await expect(
      provider.writeText(path, "stale", { expectedRevision: created.revision })
    ).rejects.toMatchObject({ code: "workspace.conflict" });
    expect((await provider.readText(path)).text).toBe("updated");
    await expect(
      provider.remove(path, { expectedRevision: created.revision })
    ).rejects.toMatchObject({ code: "workspace.conflict" });
  } finally {
    const latest = await provider.readText(path);
    await provider.remove(path, { expectedRevision: latest.revision });
  }
  await expect(provider.read(path)).rejects.toMatchObject({ code: "workspace.not_found" });
}
