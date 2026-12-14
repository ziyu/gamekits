// Absolute world-space tolerances fixed before collecting either target. Identifiers,
// modes, query counts, damage, tick numbers and event order are never tolerance-matched.
const tolerances = { character: 0.002, combat: 0.0001, projectile: 0.01, contract: 0.0001 };
export function compareSandbox(web, native) {
  const sections = {};
  if (
    web.implementation !== "WebAssembly" ||
    native.implementation !== "Rust" ||
    !web.seed ||
    web.seed !== native.seed
  )
    throw Error("not a like-for-like WebAssembly / Rust replay");
  for (const section of [
    "commands-2d",
    "commands-3d",
    "spatial-2d",
    "spatial-3d",
    "island-2d",
    "island-3d",
    "character",
    "combat",
    "projectile"
  ]) {
    const tol = tolerances[section] ?? tolerances.contract,
      row = {
        passed: true,
        absoluteTolerance: tol,
        maxAbs: 0,
        numeric: 0,
        exact: 0,
        mismatches: 0,
        examples: []
      };
    sections[section] = row;
    function fail(path, a, b) {
      row.passed = false;
      row.mismatches++;
      if (row.examples.length < 12) row.examples.push({ path, web: a, native: b });
    }
    function compare(a, b, path) {
      if (typeof a === "number" && typeof b === "number") {
        const diff = Math.abs(a - b);
        row.maxAbs = Math.max(row.maxAbs, diff);
        row.numeric++;
        const discrete =
          /\.(tick|queries|contacts|steps|resimulated|corrected|stale|generation|damage|health|peers|remoteRecords|projectileTicks)$/.test(
            path
          );
        if (!Number.isFinite(diff) || diff > (discrete ? 0 : tol)) fail(path, a, b);
        return;
      }
      if (a && b && typeof a === "object" && typeof b === "object") {
        if (Array.isArray(a) !== Array.isArray(b) || (Array.isArray(a) && a.length !== b.length)) {
          fail(path + ".length", a.length, b.length);
          return;
        }
        for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
          compare(a[k], b[k], path + "." + k);
        return;
      }
      row.exact++;
      if (a !== b) fail(path, a, b);
    }
    const a = web.results[section],
      b = native.results[section];
    if (!a || !b || a.error || b.error) {
      fail("execution", a?.error ?? !!a, b?.error ?? !!b);
      continue;
    }
    if (section === "character" && !(a.riding >= 3 && b.riding >= 3))
      fail("moving platform carry ticks", a.riding, b.riding);
    if (section.startsWith("island")) {
      compare(a.first, b.first, "coupled-stack");
      compare(a.active, b.active, "active");
      if (
        !a.identicalContinuation ||
        !b.identicalContinuation ||
        a.rejected.length !== 6 ||
        b.rejected.length !== 6
      )
        fail("atomic", a.rejected, b.rejected);
    } else compare(a, b, section);
  }
  for (const r of [web, native]) {
    for (const m of Object.values(r.measurements))
      if (m.opened !== m.closed || !m.opened) throw Error("scene ownership leak or empty run");
    if (
      r.cycles.length !== 40 ||
      r.cycles.some(
        (c) =>
          c.bodyCount ||
          c.colliderCount ||
          (r === native && (c.live?.join(",") !== "1,1,1" || c.after?.join(",") !== "0,0,0"))
      )
    )
      throw Error(`resource retention: ${r.implementation}`);
  }
  return { passed: Object.values(sections).every((r) => r.passed), sections };
}
