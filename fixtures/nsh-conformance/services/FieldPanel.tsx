import { signal, Text, View } from "nsh";
import { Dialog, Input } from "nsh/base";
import type { FieldControls } from "./types";
function Key(p: { id: string; label: string; act: () => void }) {
  return (
    <View
      role="button"
      focusable
      testID={p.id}
      accessibilityLabel={p.label}
      onPress={p.act}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 5,
        backgroundColor: "#245451"
      }}
    >
      <Text style={{ color: "#fff5df", fontSize: 13, fontWeight: "600" }}>{p.label}</Text>
    </View>
  );
}
export function FieldPanel(p: {
  field: FieldControls;
  revision: () => number;
  focus: (open: boolean) => void;
}) {
  const opened = signal(false),
    tab = signal<"audio" | "save">("audio"),
    slot = signal("A"),
    exchange = signal("");
  const f = p.field;
  const set = (v: boolean) => {
    opened.set(v);
    p.focus(v);
  };
  const sounds = [
    ["unlock", "解锁音频"],
    ["calibrate", "校准回放"],
    ["music", "音乐 / 暂停"],
    ["stop", "淡出"],
    ["sfx", "脉冲音效"],
    ["talk", "对话序列"],
    ["interrupt", "跳过当前"],
    ["beacon", "信标声源"],
    ["side", "左右移动"],
    ["volume", "总线音量"],
    ["mute", "静音切换"]
  ] as const;
  const ops = [
    ["save", "写档"],
    ["load", "读档"],
    ["list", "档位列表"],
    ["delete", "删档"],
    ["export", "导出"],
    ["import", "导入"]
  ] as const;
  return (
    <>
      <Key id="field" label="工作台" act={() => set(true)} />
      <Dialog
        open={opened()}
        onOpenChange={({ open }) => set(open)}
        accessibilityLabel="观测工作台"
        style={{ alignItems: "center", justifyContent: "center" }}
        backdropStyle={{ backgroundColor: "#10242dc9" }}
      >
        <View
          style={{
            width: "92%",
            maxWidth: 600,
            padding: 16,
            gap: 10,
            borderRadius: 10,
            backgroundColor: "#f4f0e5"
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "700", color: "#557771" }}>
            FIELD INSTRUMENT / 02
          </Text>
          <Text style={{ fontSize: 21, fontWeight: "700", color: "#193538" }}>观测工作台</Text>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Key label="调音台" id="audio-tab" act={() => tab.set("audio")} />
            <Key label="航行档案" id="save-tab" act={() => tab.set("save")} />
            <Key label="返回观测" id="field-close" act={() => set(false)} />
          </View>
          <If
            when={tab() === "audio"}
            else={
              <View style={{ gap: 8 }}>
                <Input
                  testID="slot-id"
                  accessibilityLabel="档位名"
                  value={slot()}
                  onChange={({ value }) => slot.set(value)}
                  style={{ height: 32, borderWidth: 1, paddingHorizontal: 8 }}
                />
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                  {ops.map(([a, l]) => (
                    <Key
                      id={"slot-" + a}
                      label={l}
                      act={() => {
                        void f
                          .slots(a, slot(), exchange())
                          .then((s) => {
                            if (a === "export") exchange.set(s);
                          })
                          .catch(f.error);
                      }}
                    />
                  ))}
                </View>
                <Input
                  testID="envelope"
                  accessibilityLabel="交换信封"
                  placeholder="跨端交换 · 粘贴或复制信封"
                  value={exchange()}
                  onChange={({ value }) => exchange.set(value)}
                  style={{ height: 32, borderWidth: 1, paddingHorizontal: 8 }}
                />
              </View>
            }
          >
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {sounds.map(([a, l]) => (
                <Key
                  id={"sound-" + a}
                  label={l}
                  act={() => {
                    void f.sound(a).catch(f.error);
                  }}
                />
              ))}
            </View>
          </If>
          <Text testID="field-status" style={{ fontSize: 13, color: "#254943" }}>
            {(p.revision(), f.status())}
          </Text>
          <Key label="采样" id="field-sample" act={f.sample} />
        </View>
      </Dialog>
    </>
  );
}
