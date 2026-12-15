import { mount, signal, Text, View } from "nsh";
import { ViewportApi } from "@gamekits/nsh-profile/wgpu";
import {
  createSandboxShellController,
  openAnimatorLab,
  openCombatLab,
  startSession
} from "sandbox-domain";

const STEP_MS = 1000 / 60;

function W2ParityProbe() {
  const status = signal("running");
  const payload = signal("");
  const shell = createSandboxShellController({
    viewportApi: ViewportApi,
    subscribeStatus: () => () => {},
    onChange: () => {}
  });
  void (async () => {
    try {
      const combat = await startSession(
        await openCombatLab({ platform: shell.platform, uiRuntime: shell.uiRuntime })
      );
      const deliveries = [];
      const inFlight = [];
      let now = 0;
      try {
        combat.tick(STEP_MS, (now += STEP_MS));
        for (const action of ["melee", "hitscan", "area", "heal", "cover", "projectile"] as const) {
          combat.scene.reset();
          const result = combat.scene.perform(action);
          if (result.status !== "resolved") throw new Error(`${action}: ${result.status}`);
          let snapshot = combat.scene.snapshot();
          let projectileTicks = 0;
          while (snapshot.projectiles.length && projectileTicks < 40) {
            inFlight.push(snapshot.projectiles);
            projectileTicks += 1;
            combat.tick(STEP_MS, (now += STEP_MS));
            snapshot = combat.scene.snapshot();
          }
          deliveries.push({
            action,
            hits: result.hits.map((hit) => hit.targetActorId),
            blockedBy: result.blockedBy,
            health: snapshot.objects
              .filter((object) => object.actorId)
              .map((object) => [object.actorId, object.health]),
            cues: snapshot.cues.map((cue) => [cue.type, cue.targetActorId, cue.selectedActorIds]),
            projectiles: snapshot.projectiles,
            projectileTicks
          });
        }
      } finally {
        await combat.dispose();
      }
      const animator = await startSession(openAnimatorLab(ViewportApi, shell.uiRuntime));
      const animation: Array<{
        label: string;
        frames: Readonly<Record<string, readonly number[] | undefined>>;
        generation: number;
        layers:
          | Array<{ layerId: string; backendClip: string | undefined; kind: string; seek: boolean }>
          | undefined;
        markers: string[][];
      }> = [];
      now = 0;
      try {
        const sample = (label: string, ticks: number) => {
          for (let i = 0; i < ticks; i += 1) animator.tick(STEP_MS, (now += STEP_MS));
          const snapshot = animator.scene.snapshot();
          animation.push({
            label,
            frames: animator.frames(),
            generation: snapshot.generation,
            layers: snapshot.frame?.layers.map(({ layerId, backendClip, kind, seek }) => ({
              layerId,
              backendClip,
              kind,
              seek
            })),
            markers: snapshot.markers.map(({ layerId, markerId }) => [layerId, markerId])
          });
        };
        sample("idle-start", 1);
        sample("idle-cycle", 32);
        animator.scene.setSpeed(0.42);
        sample("run-start", 1);
        sample("run-cycle", 15);
        animator.scene.setSpeed(0.92);
        sample("sprint", 10);
        animator.scene.triggerBurst();
        sample("burst", 5);
        animator.scene.triggerHit();
        sample("hit", 5);
        sample("hit-complete", 15);
        animator.scene.seekGameplayPhase(0.65);
        sample("seek", 1);
        animator.scene.cancelGameplayPhase();
        sample("cancel", 1);
        animator.scene.toggleAuto();
        sample("auto", 70);
        animator.scene.resetGeneration();
        sample("reset", 1);
      } finally {
        await animator.dispose();
      }
      payload.set(
        JSON.stringify({
          w2Parity: 1,
          deliveries,
          inFlight,
          animation,
          liveSlots: ViewportApi.liveCount()
        })
      );
      status.set("complete");
    } catch (error) {
      payload.set(
        JSON.stringify({
          w2Parity: 0,
          error: error instanceof Error ? (error.stack ?? error.message) : String(error)
        })
      );
      status.set("error");
    }
  })();
  return (
    <View style={{ padding: 12 }}>
      <Text>{status()}</Text>
      <Text>{payload()}</Text>
    </View>
  );
}

mount(W2ParityProbe);
