import { mount, signal, Text, View, type JSX } from "nsh";
import { subscribeViewportStatus, ViewportApi } from "@gamekits/nsh-profile/wgpu";
import { createSandboxShellController, replayW1NshPlatformRides } from "sandbox-domain";

function W1ParityProbe(): JSX.Element {
  const status = signal("running");
  const payload = signal("");

  let started = false;
  const replay = async () => {
    try {
      const controller = createSandboxShellController({
        viewportApi: ViewportApi,
        subscribeStatus: subscribeViewportStatus,
        onChange: () => {}
      });

      // 1. Tiny Camp deterministic fixed-tick + save/load + 2D/3D parity
      const tcHandle = controller.createSceneSession("tiny-camp");
      const tc = tcHandle.tinyCamp;
      if (!tc) throw new Error("Tiny Camp session unavailable");
      const tcMainSlot = tc.mainViewport.open();
      const tcPreviewSlot = tc.previewViewport.open();
      await tc.mainViewport.host.boot();
      await tc.previewViewport.host.boot();
      await tc.mainViewport.host.start();
      await tc.previewViewport.host.start();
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
      tc.mainViewport.close(tcMainSlot);
      tc.previewViewport.close(tcPreviewSlot);
      const liveSlotsAfterTinyCampDispose = ViewportApi.liveCount();

      // Cold-start reload into a fresh Tiny Camp session
      const tcColdHandle = controller.createSceneSession("tiny-camp");
      const tcCold = tcColdHandle.tinyCamp!;
      const tcColdMainSlot = tcCold.mainViewport.open();
      await tcCold.mainViewport.host.boot();
      await tcCold.mainViewport.host.start();
      tcCold.setPaused(true);
      await tcCold.load();
      const coldLoaded = tcCold.inspect();
      tcSteps.coldStartReload = {
        tickAfterColdLoad: coldLoaded.tick,
        loadStatus: coldLoaded.saveStatus,
        matchesSavedTick: coldLoaded.tick === savedTickBefore
      };
      await tcCold.dispose();
      tcCold.mainViewport.close(tcColdMainSlot);

      // 2. Character Controller Lab deterministic fixed-tick + Rapier3D + 3D camera occlusion parity
      const ccHandle = controller.createSceneSession("character-controller-lab");
      const cc = ccHandle.characterLab;
      if (!cc) throw new Error("Character Controller Lab session unavailable");
      const ccSlot = cc.viewport.open();
      await cc.viewport.host.boot();
      await cc.viewport.host.start();
      await cc.ready();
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
      cc.viewport.close(ccSlot);
      const liveSlotsAfterCCDispose = ViewportApi.liveCount();

      // 3. Repeated scene switch leak check (10 cycles Tiny Camp <-> Character Controller Lab)
      for (let i = 0; i < 5; i += 1) {
        const s1 = controller.createSceneSession("tiny-camp");
        const slotA = s1.tinyCamp!.mainViewport.open();
        const slotB = s1.tinyCamp!.previewViewport.open();
        await s1.tinyCamp!.mainViewport.host.boot();
        await s1.tinyCamp!.previewViewport.host.boot();
        await s1.tinyCamp!.dispose();
        s1.tinyCamp!.mainViewport.close(slotA);
        s1.tinyCamp!.previewViewport.close(slotB);

        const s2 = controller.createSceneSession("character-controller-lab");
        const slotC = s2.characterLab!.viewport.open();
        await s2.characterLab!.viewport.host.boot();
        await s2.characterLab!.ready();
        await s2.characterLab!.dispose();
        s2.characterLab!.viewport.close(slotC);
      }

      const finalCounters = controller.counters();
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
          bootCount: finalCounters.bootCount,
          disposeCount: finalCounters.disposeCount,
          activeSessions: finalCounters.activeSessions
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
