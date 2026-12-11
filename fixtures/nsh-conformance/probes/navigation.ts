import {
  initializeRecastNavigation,
  prepareRecastNavigationArtifact,
  createRecastNavigationBackend
} from "@gamekits/navigation-recast";
const source = {
  id: "turn",
  vertices: [
    { x: 0, y: 0 },
    { x: 4, y: 0 },
    { x: 4, y: 1 },
    { x: 1, y: 1 },
    { x: 1, y: 4 },
    { x: 4, y: 4 }
  ],
  triangles: [
    { a: 0, b: 1, c: 2, area: "ground" },
    { a: 0, b: 2, c: 3, area: "ground" },
    { a: 0, b: 3, c: 4, area: "ground" },
    { a: 3, b: 5, c: 4, area: "ground" }
  ],
  build: {
    cellSize: 0.1,
    cellHeight: 0.1,
    walkableRadius: 0.1,
    walkableHeight: 1.8,
    walkableClimb: 0.3,
    walkableSlopeAngle: 45,
    minRegionArea: 0.01,
    mergeRegionArea: 0.01
  }
};
export async function recast() {
  await initializeRecastNavigation();
  const artifact = await prepareRecastNavigationArtifact(source);
  const backend = createRecastNavigationBackend({ source, artifact });
  try {
    const request = {
      requestId: "open",
      start: { x: 0.5, y: 0.5 },
      goal: { x: 3.5, y: 3.5 },
      profile: { id: "walker", radius: 0.1, height: 1.8, maxSlope: 0.5 },
      routeKind: "path" as const
    };
    backend.submitPath(request);
    const open = backend.pollPath("open");
    backend.updateObstacle!({
      id: "closed",
      target: { kind: "area", id: "ground" },
      blocked: true
    });
    backend.submitPath({ ...request, requestId: "closed" });
    const closed = backend.pollPath("closed");
    if (
      open.status !== "complete" ||
      open.route.kind !== "path" ||
      open.route.points.length < 3 ||
      closed.status !== "failed"
    )
      throw Error("route or obstacle mismatch: " + JSON.stringify({ open, closed }));
    return { points: open.route.points, closed: closed.reason, polygons: artifact.polygonCount };
  } finally {
    backend.dispose();
  }
}
