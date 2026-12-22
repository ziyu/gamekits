import { If, Each, Canvas, Image, signal, Text, View } from "@gamekits/ui-kit";
import { useAppSession } from "@gamekits/ui-kit/sessions";
import {
  Badge,
  Button,
  Collapsible,
  Metric,
  Panel,
  ScrollList,
  Stack
} from "@gamekits/ui-kit/controls";
import { DevToolsOverlay } from "@gamekits/ui-kit/devtools";
import type { UiRuntime } from "@gamekits/ui-core";
import { exportTextFile, createAiLabAppSession } from "@app/domain";
import { AI_LAB_STRESS_MAX_OPTIONS } from "./stress-test";
import {
  behaviorPhaseLabel,
  behaviorStatusLabel,
  decisionExplanation,
  formatClock,
  formatEventTime,
  formatFact,
  friendlyFact,
  speciesLabel,
  stressStatusLabel
} from "./presentation";
import type { AiLabController } from "./runtime";
import type { AiLabSnapshot } from "./types";
import { animalArt, drawHabitat, pickHabitat } from "./ai-habitat";

const text = { color: "#e1e6c7", fontSize: 12 };
const percent = (value: number) => `${Math.round(value * 100)}%`;

export function AiLabView(props: { uiRuntime: UiRuntime }) {
  const snapshot = signal<AiLabSnapshot | undefined>(undefined);
  const exportStatus = signal("");
  const session = useAppSession(
    () => createAiLabAppSession({ uiRuntime: props.uiRuntime }),
    ({ scene }) => snapshot.set(scene.snapshot())
  );
  const selected = () => snapshot()?.selected;
  const stress = () => snapshot()?.stress;
  const stressRunning = () => stress()?.status === "warming" || stress()?.status === "sampling";
  const invoke = (action: (scene: AiLabController) => void) => {
    const scene = session.current()?.scene;
    if (!scene) return;
    action(scene);
    snapshot.set(scene.snapshot());
  };
  let size = { width: 0, height: 0 };

  async function saveBehaviorLog() {
    const log = session.current()?.scene.exportSelectedBehaviorLog();
    if (!log) return;
    const name = `ai-lab-${log.animal.id}-${Math.round(log.window.end)}ms.json`;
    try {
      exportStatus.set(await exportTextFile(name, `${JSON.stringify(log, null, 2)}\n`));
    } catch (error) {
      exportStatus.set(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <View testID="ai-lab" style={{ flex: 1, minWidth: 0, padding: 12, gap: 8 }}>
      <Stack direction="row" justify="space-between" align="center">
        <Text style={{ ...text, fontSize: 25, fontWeight: "700" }}>林间一日</Text>
        <Badge
          testID="ai-clock"
          label={() =>
            `第 ${snapshot()?.day ?? 1} 天 · ${snapshot()?.periodLabel ?? "清晨"} · ${formatClock(snapshot()?.dayProgress ?? 0)}`
          }
        />
        <Metric label="居民" value={() => `${snapshot()?.population ?? 0} 只`} />
        <Metric label="食物" value={() => `${Math.round(snapshot()?.foodRemaining ?? 0)} 份`} />
        <Metric label="整体状态" value={() => percent(snapshot()?.wellbeing ?? 0)} />
      </Stack>
      <Stack direction="row" wrap gap={5}>
        <Button
          label="撒些食物"
          testID="ai-food"
          size="sm"
          onPress={() => invoke((scene) => scene.scatterFood())}
        />
        <Button
          label="下一场雨"
          testID="ai-rain"
          size="sm"
          onPress={() => invoke((scene) => scene.makeRain())}
        />
        <Button
          label={snapshot()?.paused ? "继续" : "暂停"}
          testID="ai-pause"
          size="sm"
          onPress={() => invoke((scene) => scene.togglePaused())}
        />
        <If when={snapshot()?.paused}>
          <Button
            label="单步"
            testID="ai-step"
            size="sm"
            onPress={() => invoke((scene) => scene.step())}
          />
        </If>
        {[0.5, 1, 2].map((speed) => (
          <Button
            label={`${speed}×`}
            size="sm"
            active={() => snapshot()?.timeScale === speed}
            onPress={() => invoke((scene) => scene.setTimeScale(speed))}
          />
        ))}
      </Stack>
      <Stack direction="row" gap={8} style={{ flex: 1, minHeight: 0 }}>
        <Stack style={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" wrap gap={4}>
            <Button
              label={snapshot()?.forestAlert ? "解除警戒" : "敲响警铃"}
              testID="ai-alarm"
              size="sm"
              onPress={() => invoke((scene) => scene.toggleForestAlert())}
            />
            <Button
              label="惊起鸟群"
              testID="ai-flock"
              size="sm"
              onPress={() => invoke((scene) => scene.stressBudgets())}
            />
            <Button
              label="留下叶印"
              testID="ai-save"
              size="sm"
              disabled={stressRunning}
              onPress={() => invoke((scene) => scene.saveCheckpoint())}
            />
            <Button
              label="回到叶印"
              testID="ai-restore"
              size="sm"
              disabled={() =>
                stressRunning() || snapshot()?.capabilities.checkpoint.capturedAt === undefined
              }
              onPress={() => invoke((scene) => scene.restoreCheckpoint())}
            />
          </Stack>
          <Canvas
            testID="ai-habitat"
            accessibilityLabel="小动物生存地图"
            focusable
            onFocus={() =>
              props.uiRuntime.setFocus({ scope: "game", target: "ai-habitat", reason: "focus" })
            }
            onBlur={() => props.uiRuntime.setFocus({ scope: "none", reason: "blur" })}
            onPress={({ position, clickCount }) => {
              const value = snapshot();
              if (!value || !clickCount) return;
              const target = pickHabitat(value, size.width, size.height, position.x, position.y);
              if (target?.kind === "animal") invoke((scene) => scene.selectAnimal(target.id));
              if (target?.kind === "obstacle")
                invoke((scene) => scene.toggleProbeBarrier(target.id));
            }}
            style={{ flex: 1, minHeight: 220, backgroundColor: "#93a96f" }}
            draw={(context, bounds) => {
              size = bounds;
              const value = snapshot();
              if (value) drawHabitat(context, bounds, value);
            }}
          />
          <Text testID="ai-notice" style={text}>
            {session.error() || snapshot()?.notice || "正在等待林地苏醒……"}
          </Text>
          <Text
            style={text}
          >{`苔湾林地 · 食物 ${Math.round(snapshot()?.foodRemaining ?? 0)} · 水量 ${Math.round(snapshot()?.waterRemaining ?? 0)}`}</Text>
        </Stack>
        <View style={{ width: 247, minHeight: 0 }}>
          <ScrollList>
            <Panel title="个体观察">
              <If when={selected()}>
                <Stack direction="row" align="center">
                  <Image src={animalArt[selected()!.species]} style={{ width: 38, height: 38 }} />
                  <Text
                    testID="ai-selected"
                    style={{ ...text, fontWeight: "700" }}
                  >{`${selected()!.name} · ${speciesLabel(selected()!.species)}`}</Text>
                </Stack>
                <Text style={text}>
                  {behaviorStatusLabel(selected()!.activity, selected()!.behaviorPhase)}
                </Text>
                <Text
                  style={text}
                >{`${behaviorPhaseLabel(selected()!.behaviorPhase)} ${percent(selected()!.behaviorProgress)}`}</Text>
                <Text style={text}>{decisionExplanation(selected()!, snapshot())}</Text>
                <Stack direction="row" wrap>
                  <Metric label="饥饿" value={() => percent(selected()?.hunger ?? 0)} />
                  <Metric label="口渴" value={() => percent(selected()?.thirst ?? 0)} />
                  <Metric label="体力" value={() => percent(selected()?.energy ?? 0)} />
                  <Metric label="健康" value={() => percent(selected()?.health ?? 0)} />
                </Stack>
                <Button
                  label="导出近 10 秒行为日志"
                  testID="ai-export"
                  size="sm"
                  onPress={() => {
                    void saveBehaviorLog();
                  }}
                />
                <Text testID="ai-export-result" style={text}>
                  {exportStatus()}
                </Text>
              </If>
              <Collapsible title="查看 AI 判断细节">
                <Text
                  style={text}
                >{`Goal ${selected()?.goalId ?? "尚未选择"} · Task ${selected()?.taskId ?? "尚未启动"}`}</Text>
                <Text
                  style={text}
                >{`Scheduler ${selected()?.schedulerClassId ?? "—"} · ${snapshot()?.capabilities.scheduler.delayedDecisions ?? 0} 次延后`}</Text>
                <Text
                  style={text}
                >{`Route ${selected()?.routeMode ?? "—"} · rev ${snapshot()?.capabilities.navigation.revision ?? 0}`}</Text>
                <Each of={snapshot()?.goals ?? []} key={(goal) => goal.goalId}>
                  {(goal) => (
                    <Text style={text}>{`${goal().label} · ${percent(goal().score)}`}</Text>
                  )}
                </Each>
                <Each
                  of={(snapshot()?.memory ?? []).slice(0, 7)}
                  key={(fact) => `${fact.key}/${fact.subjectId ?? "self"}`}
                >
                  {(fact) => (
                    <Text
                      style={text}
                    >{`${friendlyFact(fact().key)} · ${formatFact(fact().value)}`}</Text>
                  )}
                </Each>
              </Collapsible>
            </Panel>
            <Panel title="规模压力测试">
              <Stack direction="row" wrap gap={3}>
                {AI_LAB_STRESS_MAX_OPTIONS.map((value) => (
                  <Button
                    label={`${value}`}
                    size="sm"
                    active={() => stress()?.configuredMaxAnimals === value}
                    disabled={stressRunning}
                    onPress={() => invoke((scene) => scene.setStressMaxAnimals(value))}
                  />
                ))}
              </Stack>
              <Button
                label="开始压力测试"
                testID="ai-stress"
                size="sm"
                disabled={stressRunning}
                onPress={() => invoke((scene) => scene.startStressTest())}
              />
              <Button
                label="停止测试"
                testID="ai-stress-stop"
                size="sm"
                disabled={() => !stressRunning()}
                onPress={() => invoke((scene) => scene.stopStressTest())}
              />
              <Text testID="ai-stress-status" style={text}>
                {stress() ? stressStatusLabel(stress()!) : "选择上限后自动逐级测试"}
              </Text>
            </Panel>
            <Panel title="林地小记">
              <Each of={snapshot()?.events ?? []} key={(event) => event.sequence}>
                {(event) => (
                  <Text
                    style={text}
                  >{`${formatEventTime(event().timestamp)} · ${event().message}`}</Text>
                )}
              </Each>
            </Panel>
          </ScrollList>
        </View>
      </Stack>
      <If when={session.ready() && session.current()?.devtools}>
        <DevToolsOverlay runtime={session.current()!.devtools!} uiRuntime={props.uiRuntime} />
      </If>
    </View>
  );
}
