import { Each, If } from "@gamekits/ui-kit";
import { Button } from "@gamekits/ui-kit/controls";
import type { PackCommand } from "./items";

export type PackAction = {
  id: "rest" | "sort";
  label: string;
  disabled?: boolean;
  visible?: boolean;
};
export function PackActions(props: {
  actions: readonly PackAction[];
  dispatch(command: PackCommand): void;
}) {
  return (
    <Each of={props.actions} key={(action) => action.id}>
      {(action) => (
        <If when={action().visible !== false}>
          {() => (
            <Button
              label={action().label}
              disabled={() => !!action().disabled}
              testID={action().id}
              onPress={() => props.dispatch({ type: action().id })}
            />
          )}
        </If>
      )}
    </Each>
  );
}
