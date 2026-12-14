import { Text, View, signal } from "nsh";
import { drop } from "drop-domain";

export default function App() {
  const height = signal("Release");
  return (
    <View testID="drop" role="button" onPress={async () => height.set((await drop()).toFixed(2))}>
      <Text testID="result">{height()}</Text>
    </View>
  );
}
