import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const apps = fileURLToPath(new URL("../../", import.meta.url));
const fixtures = ["survey", "relay", "scene", "services", "window-only", "physics-2d"].map((dir) =>
  join(apps, "../fixtures/nsh-conformance", dir)
);

function violations(roots: string[], forbidden: RegExp) {
  return roots.flatMap((root) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter(
        (path) =>
          /\.[cm]?[jt]sx?$/.test(path) && !(fixtures.includes(root) && path.endsWith(".test.tsx"))
      )
      .map((path) => join(root, path))
      .filter((path) => forbidden.test(readFileSync(path, "utf8")))
  );
}

it("keeps host modules and target profiles in the generated target and platform integration", () => {
  const sources = readdirSync(apps)
    .map((app) => join(apps, app, "src"))
    .filter(existsSync);
  // Check literal specifiers, including re-exports, dynamic imports, type imports and require.
  const forbidden =
    /["'`](?:nsh|gamekits-nsh|@gamekits\/(?:app-kit|driver-wgpu|nsh-profile|nsh-ui|platform-nsh|devtools-ui\/nsh)|(?:\.\.?\/)+(?:scripts\/nsh|packages\/(?:app-kit|driver-wgpu|nsh-ui|platform-nsh|devtools-ui\/src\/nsh)))(?:\/|["'`])/;
  expect(violations([...sources, ...fixtures], forbidden)).toEqual([]);
});

it("leaves NSH window events, AppHost transitions and the frame clock to the framework", () => {
  const source = join(apps, "sandbox/src");
  const forbidden =
    /^(?:mount|unmount)\s*\(|\b(?:lifecycle|lifecycleState|windowState|windowSnapshot|createWindow|closeWindow|createSessionDriver)\s*\(|\b(?:requestAnimationFrame|cancelAnimationFrame|viewportApi|subscribeViewportStatus|WgpuSurface|WgpuHostBridge|bootCount|startCount|stopCount|disposeCount|activeSessions|labLifecycle|useLabSession|onLifecycleEvent|lifecycleLog)\b|\b\w*host\s*\??\.\s*(?:boot|start|stop|dispose|tick)\b/im;
  expect(violations([source, ...fixtures], forbidden)).toEqual([]);
});
