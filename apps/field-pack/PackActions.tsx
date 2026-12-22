import { Button } from "@gamekits/ui-kit/controls";
import type { PackCommand } from "./items";

export function PackActions(props: { dispatch(command: PackCommand): void }) {
  return (
    <>
      <Button
        label="Rest one turn"
        testID="rest"
        onPress={() => props.dispatch({ type: "rest" })}
      />
      <Button label="Sort by name" testID="sort" onPress={() => props.dispatch({ type: "sort" })} />
    </>
  );
}
