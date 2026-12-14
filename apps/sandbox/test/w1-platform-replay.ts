import type { CharacterControllerLabAxes } from "../src/scenes/character-controller-lab/motor";
import type { CharacterControllerLabSnapshot } from "../src/scenes/character-controller-lab/runtime";

export const W1_PLATFORM_RIDES = [
  {
    id: "moving-platform",
    axis: "x",
    approachZTicks: 0,
    approachXTicks: 0,
    boardJumpTick: 4,
    boardMoveTicks: 45,
    boardMoveX: 1,
    rideStartTick: 62,
    exitJumpTick: 140,
    endTick: 234
  },
  {
    id: "elevator-platform",
    axis: "y",
    approachZTicks: 55,
    approachXTicks: 104,
    boardJumpTick: 320,
    boardMoveTicks: 33,
    boardMoveX: -1,
    rideStartTick: 390,
    exitJumpTick: 468,
    endTick: 580
  }
] as const;

const FLOOR = "character-controller-lab.course.proving-ground";

type RideDriver = {
  prepare(): void;
  step(axes: CharacterControllerLabAxes): CharacterControllerLabSnapshot;
};

export function replayW1PlatformRides(driver: RideDriver) {
  return W1_PLATFORM_RIDES.map((ride) => {
    driver.prepare();
    const platformId = `character-controller-lab.course.${ride.id}`;
    const samples = [];
    let boardTick = 0;
    let landTick = 0;
    let supportedTicks = 0;
    let maxRelativeDrift = 0;
    let initialOffset: number | undefined;
    for (let tick = 1; tick <= ride.endTick; tick += 1) {
      const approachingOnZ = tick <= ride.approachZTicks;
      const approachingOnX = !approachingOnZ && tick <= ride.approachZTicks + ride.approachXTicks;
      const boarding =
        tick >= ride.boardJumpTick && tick < ride.boardJumpTick + ride.boardMoveTicks;
      const exiting = tick >= ride.exitJumpTick && tick < ride.exitJumpTick + 60;
      const snapshot = driver.step({
        sequence: tick,
        moveX: approachingOnX ? 1 : boarding ? ride.boardMoveX : 0,
        moveZ: approachingOnZ ? 1 : exiting ? -1 : 0,
        jumpPressed: tick === ride.boardJumpTick || tick === ride.exitJumpTick,
        jumpHeld:
          (tick >= ride.boardJumpTick && tick < ride.boardJumpTick + 10) ||
          tick === ride.exitJumpTick,
        divePressed: false
      });
      const onPlatform = snapshot.motor.grounded && snapshot.motor.groundBodyId === platformId;
      if (onPlatform && boardTick === 0) boardTick = tick;
      if (
        tick > ride.exitJumpTick &&
        snapshot.motor.grounded &&
        snapshot.motor.groundBodyId === FLOOR &&
        landTick === 0
      ) {
        landTick = tick;
      }
      const platform = snapshot.course.find((object) => object.id === ride.id);
      if (!platform) throw new Error(`Missing ride platform ${ride.id}`);
      const offset = snapshot.body.position[ride.axis] - platform.position[ride.axis];
      if (tick >= ride.rideStartTick && tick < ride.exitJumpTick) {
        if (onPlatform) supportedTicks += 1;
        initialOffset ??= offset;
        maxRelativeDrift = Math.max(maxRelativeDrift, Math.abs(offset - initialOffset));
      }
      if (
        tick === 1 ||
        tick === ride.boardJumpTick ||
        tick === boardTick ||
        tick === ride.rideStartTick ||
        tick === ride.exitJumpTick - 1 ||
        tick === ride.exitJumpTick ||
        tick === landTick ||
        tick === ride.endTick ||
        (tick >= ride.rideStartTick && tick < ride.exitJumpTick && tick % 15 === 0)
      ) {
        samples.push({
          tick,
          grounded: snapshot.motor.grounded,
          ground: snapshot.motor.groundBodyId ?? null,
          position: [
            snapshot.body.position.x,
            snapshot.body.position.y,
            snapshot.body.position.z ?? 0
          ].map(mm),
          platform: [platform.position.x, platform.position.y, platform.position.z ?? 0].map(mm),
          velocity: mm(snapshot.body.linearVelocity[ride.axis]),
          inherited: mm(snapshot.motor.inheritedPlatformVelocity[ride.axis]),
          jumpSequence: snapshot.motor.lastConsumedJumpSequence
        });
      }
    }
    return {
      id: ride.id,
      boardTick,
      landTick,
      supportedTicks,
      maxRelativeDrift: mm(maxRelativeDrift),
      samples
    };
  });
}

function mm(value: number): number {
  return Math.round(value * 1_000) / 1_000;
}
