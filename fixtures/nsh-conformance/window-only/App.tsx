import { Text, View, signal } from "@gamekits/ui-kit";

export default function App() {
  const count = signal(0);
  return (
    <View testID="count" role="button" onPress={() => count.update((value) => value + 1)}>
      <Text testID="result">{`Count ${count()}`}</Text>
    </View>
  );
}
