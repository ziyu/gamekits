import { signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import { AppSessions, GameViewport, SessionView } from "@gamekits/nsh-ui";
import { Frames, Surface } from "@gamekits/nsh-profile/shader";
import { createSurvey, createTargetPlatform, loadPhysics, type SurveyPhysics } from "survey-domain";
import { FieldPanel } from "../services/FieldPanel";

function Control(props: { id: string; label: string; run: () => void }) {
  return (
    <View
      testID={props.id}
      role="button"
      accessibilityLabel={props.label}
      focusable
      onPress={props.run}
      style={{
        paddingHorizontal: 14,
        paddingVertical: 10,
        backgroundColor: "#26454ce6",
        borderRadius: 6
      }}
    >
      <Text style={{ color: "#f7eee0", fontWeight: "600", fontSize: 14 }}>{props.label}</Text>
    </View>
  );
}
export function Survey(props: { name: string; id: string }) {
  const mounted = signal(true);
  const platform = createTargetPlatform();
  const ready = signal<SurveyPhysics | undefined>(undefined),
    error = signal("");
  void loadPhysics().then(
    (p) => ready.set(p),
    (e) => error.set(String(e))
  );
  return (
    <AppSessions platform={platform}>
      <If
        when={mounted()}
        else={
          <View style={{ flex: 1, justifyContent: "center", alignItems: "center" }}>
            <Control id="connect" label="重新接入" run={() => mounted.set(true)} />
          </View>
        }
      >
        <If when={ready()} else={<Text>{error() || "正在初始化物理场景…"}</Text>}>
          {(loaded) => (
            <Instrument
              name={props.name}
              id={props.id}
              physics={loaded()}
              disconnect={() => mounted.set(false)}
            />
          )}
        </If>
      </If>
    </AppSessions>
  );
}

function Instrument(props: {
  name: string;
  id: string;
  physics: SurveyPhysics;
  disconnect: () => void;
}) {
  const revision = signal(0),
    note = signal(""),
    modal = signal(false);
  return (
    <SessionView
      open={() =>
        createSurvey(props.id, Frames, props.physics, () => revision.update((n) => n + 1))
      }
      render={(session) => {
        const state = () => {
          revision();
          return session.state;
        };
        return (
          <View
            style={{
              flex: 1,
              paddingHorizontal: 18,
              paddingTop: "calc(env(safe-area-inset-top) + 18px)",
              paddingBottom: "calc(env(safe-area-inset-bottom) + 16px)",
              gap: 12,
              backgroundColor: "#f4f0e5"
            }}
          >
            <Text style={{ color: "#426669", fontSize: 12, fontWeight: "700" }}>
              GAMEKITS / FIELD INSTRUMENT 01
            </Text>
            <Text testID="title" style={{ fontSize: 26, fontWeight: "700", color: "#193538" }}>
              {state().selected ? "已选中 · 航标" : props.name}
            </Text>
            <View
              style={{
                flex: 1,
                minHeight: 120,
                borderRadius: 12,
                overflow: "hidden",
                backgroundColor: "#10252d"
              }}
            >
              <GameViewport
                session={session}
                surface={Surface}
                label="选择航标"
                captureKeys={["right"]}
              />
              <View
                style={{ position: "absolute", top: 12, left: 12, flexDirection: "row", gap: 8 }}
              >
                <Control
                  id="pause"
                  label={state().paused ? "继续" : "暂停"}
                  run={() => session.action("pause")}
                />
                <Control
                  id="color"
                  label={state().coral ? "珊瑚" : "青瓷"}
                  run={() => session.action("color")}
                />
                <Control id="drop" label="投放探针" run={() => session.action("drop")} />
              </View>
            </View>
            <Text testID="physics" style={{ fontSize: 13, color: "#193538" }}>
              {(revision(), session.readPhysics())}
            </Text>
            <Text
              testID="status"
              style={{ fontSize: 13, color: "#456567" }}
            >{`操作 ${state().picks}   /   ${state().held ? "转向" : "待命"}`}</Text>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <Input
                testID="note"
                accessibilityLabel="航行笔记"
                placeholder="输入中文笔记…"
                value={note()}
                onFocus={() => session.focus("text-input")}
                onBlur={() => session.focus("none")}
                onChange={({ value }) => note.set(value)}
                style={{
                  flex: 1,
                  height: 42,
                  paddingHorizontal: 10,
                  borderWidth: 1,
                  borderColor: "#668080",
                  borderRadius: 6,
                  color: "#193538"
                }}
              />
              <Control
                id="inspect"
                label="记录"
                run={() => {
                  session.focus("modal");
                  modal.set(true);
                }}
              />
              <If when={session.field}>
                {(field) => (
                  <FieldPanel
                    field={field()}
                    revision={revision}
                    focus={(open) => session.focus(open ? "modal" : "ui")}
                  />
                )}
              </If>
              <Control id="disconnect" label="断开会话" run={props.disconnect} />
            </View>
            <Dialog
              open={modal()}
              onOpenChange={({ open }) => {
                modal.set(open);
                session.focus(open ? "modal" : "ui");
              }}
              accessibilityLabel="航行记录"
              style={{ alignItems: "center", justifyContent: "center" }}
              backdropStyle={{ backgroundColor: "#10242da8" }}
            >
              <View
                style={{
                  padding: 24,
                  gap: 18,
                  borderRadius: 12,
                  backgroundColor: "#f4f0e5",
                  minWidth: 220
                }}
              >
                <Text style={{ fontSize: 20, color: "#193538" }}>航行记录</Text>
                <Text style={{ color: "#193538" }}>{note() || "尚无笔记"}</Text>
                <Control
                  id="close"
                  label="返回舞台"
                  run={() => {
                    modal.set(false);
                    session.focus("ui");
                  }}
                />
              </View>
            </Dialog>
          </View>
        );
      }}
    />
  );
}
