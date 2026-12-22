import { mount, signal, View } from "nsh";
import { Window } from "nsh/desktop";
import { Button } from "@gamekits/ui-kit/controls";
import FieldPack from "../App";

mount(() => {
  const mounted = signal(true);
  return (
    <Window id="main" defaultSize={{ width: 1000, height: 720 }}>
      <View style={{ flex: 1 }}>
        <If when={mounted()}>
          <FieldPack />
        </If>
        <Button
          testID="toggle-pack"
          label={mounted() ? "Close pack" : "Reopen pack"}
          onPress={() => mounted.set(!mounted())}
        />
      </View>
    </Window>
  );
});
