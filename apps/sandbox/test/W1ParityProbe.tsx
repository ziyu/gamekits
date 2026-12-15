import { mount, signal, Text, View, type JSX } from "nsh";
import { subscribeViewportStatus, ViewportApi } from "@gamekits/nsh-profile/wgpu";
import type { SessionObserver } from "@gamekits/nsh-ui";
import {
  createSandboxShellController,
  replayW1NshPlatformRides,
  startSession
} from "sandbox-domain";

function W1ParityProbe(): JSX.Element {
  const status = signal("running");
  const payload = signal("");
  const controller = createSandboxShellController({
    viewportApi: ViewportApi,
    subscribeStatus: subscribeViewportStatus,
    onChange: () => {}
  });
  const hosts = new Set<object>();
  let bootCount = 0;
  let disposeCount = 0;
  const observe: SessionObserver = (event, host) => {
    if (event === "started") {
      bootCount++;
      hosts.add(host);
    } else {
      disposeCount++;
      hosts.delete(host);
    }
  };

  let started = false;
  const replay = async () => {
    try {
      // 1. Tiny Camp deterministic fixed-tick + save/load + 2D/3D parity
      const tc = await startSession(controller.openTinyCamp(), observe);
      tc.setPaused(true);

      const tcSteps: Record<string, unknown> = {};
      const baseSnap = tc.inspect();
      tcSteps.initial = {
        tick: baseSnap.tick,
        entities: baseSnap.entities,
        actors: baseSnap.actors,
        nodes: baseSnap.nodes,
        preview: baseSnap.preview,
        workerBodyTints: baseSnap.workerBodyTints
      };

      tc.advanceFixedTicks(20, 1000 / 60);
      const worker = tc.state().snapshot.entities.find((e) => e.role === "worker");
      if (!worker) throw new Error("Worker entity missing");
      tc.selectEntity(worker.id, worker.actorId);
      tcSteps.afterSelect = {
        tick: tc.inspect().tick,
        selection: tc.inspect().selection,
        camera: tc.inspect().camera
      };

      tc.followEntity(worker.id);
      tc.advanceFixedTicks(10, 1000 / 60);
      tcSteps.afterFollow = {
        tick: tc.inspect().tick,
        camera: tc.inspect().camera,
        cameraX: tc.inspect().cameraX,
        cameraY: tc.inspect().cameraY
      };

      tc.freeCamera();
      tc.triggerConfirm();
      tc.advanceFixedTicks(10, 1000 / 60);
      tcSteps.afterConfirm = {
        tick: tc.inspect().tick,
        camera: tc.inspect().camera,
        tcaTraceCount: tc.inspect().tcaTraceCount,
        gasTraceCount: tc.inspect().gasTraceCount,
        objectiveProgress: tc.inspect().objectiveProgress
      };

      tc.setInspectorTab("rules");
      tc.setTimelineFilter("gas");
      tcSteps.tabAndFilter = {
        tab: tc.inspect().tab,
        filter: tc.inspect().filter,
        filteredTimelineCount: tc.inspect().filteredTimelineCount
      };

      const savedTickBefore = tc.inspect().tick;
      await tc.save();
      const afterSave = tc.inspect();
      tc.advanceFixedTicks(15, 1000 / 60);
      const afterAdvance = tc.inspect();
      await tc.load();
      const afterLoad = tc.inspect();
      const slotsAfterSave = await tc.listSaves();
      tcSteps.saveLoad = {
        savedTickBefore,
        saveStatus: afterSave.saveStatus,
        saveStoreKind: afterSave.saveStoreKind,
        tickAfterAdvance: afterAdvance.tick,
        tickAfterLoad: afterLoad.tick,
        loadStatus: afterLoad.saveStatus,
        selectionAfterLoad: afterLoad.selection,
        slotsCount: slotsAfterSave.length
      };

      const liveSlotsDuringTinyCamp = ViewportApi.liveCount();
      await tc.dispose();
      const liveSlotsAfterTinyCampDispose = ViewportApi.liveCount();

      // Cold-start reload into a fresh Tiny Camp session
      const tcCold = await startSession(controller.openTinyCamp(), observe);
      tcCold.setPaused(true);
      await tcCold.load();
      const coldLoaded = tcCold.inspect();
      tcSteps.coldStartReload = {
        tickAfterColdLoad: coldLoaded.tick,
        loadStatus: coldLoaded.saveStatus,
        matchesSavedTick: coldLoaded.tick === savedTickBefore
      };
      await tcCold.dispose();

      // 2. Character Controller Lab deterministic fixed-tick + Rapier3D + 3D camera occlusion parity
      const cc = await startSession(controller.openCharacterLab(), observe);
      cc.setPaused(true);
      cc.reset();

      const ccSteps: Record<string, unknown> = {};
      ccSteps.reset = cc.advanceFixedTicks(4);

      cc.setKeys({ forward: true, right: true });
      ccSteps.freeRun = cc.advanceFixedTicks(30);
      cc.setKeys({ forward: true, jump: true });
      ccSteps.jumpStart = cc.advanceFixedTicks(8);
      cc.setKeys({ forward: true, dive: true });
      ccSteps.dive = cc.advanceFixedTicks(12);
      cc.setKeys({});
      ccSteps.afterLand = cc.advanceFixedTicks(40);

      cc.moveToStation("slope-step");
      cc.setKeys({ left: true });
      ccSteps.slopeClimb = cc.advanceFixedTicks(45);
      cc.setKeys({});

      cc.moveToStation("coyote-gap");
      ccSteps.coyoteGap = cc.advanceFixedTicks(10);

      cc.moveToStation("platform");
      ccSteps.platformStation = cc.advanceFixedTicks(20);

      cc.moveToStation("impact");
      cc.queueStagger(620);
      ccSteps.staggered = cc.advanceFixedTicks(5);
      cc.applyExternalImpulse();
      ccSteps.afterImpulse = cc.advanceFixedTicks(10);

      cc.moveToStation("impact");
      cc.applyCameraInput({ lookDeltaX: 120, lookDeltaY: 30, zoomDelta: 220 });
      const camOrbit = cc.advanceFixedTicks(2);
      ccSteps.cameraOrbit = camOrbit.camera;

      const liveSlotsDuringCC = ViewportApi.liveCount();
      await cc.dispose();
      const liveSlotsAfterCCDispose = ViewportApi.liveCount();

      // 3. Repeated scene switch leak check (10 cycles Tiny Camp <-> Character Controller Lab)
      for (let i = 0; i < 5; i += 1) {
        const s1 = await startSession(controller.openTinyCamp(), observe);
        await s1.dispose();
        const s2 = await startSession(controller.openCharacterLab(), observe);
        await s2.dispose();
      }

      const report = {
        w1Parity: 1,
        backend: ViewportApi.backendName,
        jsEngine: ViewportApi.jsEngine,
        slots: {
          duringTinyCamp: liveSlotsDuringTinyCamp,
          afterTinyCampDispose: liveSlotsAfterTinyCampDispose,
          duringCC: liveSlotsDuringCC,
          afterCCDispose: liveSlotsAfterCCDispose,
          afterLeakCycles: ViewportApi.liveCount()
        },
        lifecycle: {
          bootCount,
          disposeCount,
          activeSessions: hosts.size
        },
        platformRides: await replayW1NshPlatformRides(),
        tinyCamp: tcSteps,
        characterLab: ccSteps
      };

      payload.set(JSON.stringify(report));
      status.set("complete");
    } catch (err) {
      payload.set(
        JSON.stringify({
          w1Parity: 0,
          error: err instanceof Error ? (err.stack ?? err.message) : String(err)
        })
      );
      status.set("error");
    }
  };

  return (
    <View
      style={{ padding: 12 }}
      onLayout={() => {
        if (started) return;
        started = true;
        void replay();
      }}
    >
      <Text testID="w1-probe-status">{status()}</Text>
      <Text testID="w1-probe-payload">{payload()}</Text>
    </View>
  );
}

mount(W1ParityProbe);
