import { mount, signal, Text, View } from "nsh";
import { run } from "./probe.js";
function Probe() {
  const report = signal("pending");
  void run().then(
    (r) => report.set(JSON.stringify(r)),
    (e) => report.set(JSON.stringify({ fatal: String(e) }))
  );
  return (
    <View style={{ flex: 1, padding: 12 }}>
      <Text>{report() === "pending" ? "running" : "finished"}</Text>
      <Text testID="result">{report()}</Text>
    </View>
  );
}
mount(Probe);
