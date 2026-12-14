import { mount, signal, Text, View } from "nsh";
import { loadPhysics, recordReplay, type Transfer } from "physics-replay";
import portable from "replay-data";
function App() {
  const message = signal("running"),
    report = signal("");
  void loadPhysics()
    .then(async (physics) => {
      report.set(JSON.stringify(await recordReplay(physics, portable as Transfer)));
      message.set("complete");
    })
    .catch((e) => {
      message.set(String(e));
      console.error("F3_RAPIER_FAILURE", String(e), e.stack);
    });
  return (
    <View>
      <Text>{message()}</Text>
      <Text>{report()}</Text>
    </View>
  );
}
mount(App);
