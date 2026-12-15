import { Text, View, signal } from "@gamekits/ui-kit";
import { drop } from "@app/domain";

export default function App() {
  const height = signal("Release");
  return (
    <View testID="drop" role="button" onPress={async () => height.set((await drop()).toFixed(2))}>
      <Text testID="result">{height()}</Text>
    </View>
  );
}
