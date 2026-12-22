import { Animated, cleanup, createAnimatedValue, Easing, View } from "nsh";
import { Progress } from "nsh/base";
import { useNshTheme } from "./theme";
import type { UiValue } from "@gamekits/ui-kit/contract";
import { readValue } from "./values";

export type SpinnerProps = { size?: number; color?: string; label?: string };
export function Spinner(props: SpinnerProps) {
  const t = useNshTheme();
  const angle = createAnimatedValue(0);
  const animation = Animated.keyframes(angle, {
    keyframes: [0, 360],
    duration: 900,
    easing: Easing.linear,
    iterations: "infinite"
  });
  animation.start();
  cleanup(() => animation.stop());
  return (
    <View
      role="progressbar"
      accessibilityLabel={props.label ?? "Loading"}
      accessibilityState={{ busy: true }}
      style={{
        width: props.size ?? 18,
        height: props.size ?? 18,
        borderRadius: t.radius.pill,
        borderWidth: 2,
        borderColor: props.color ?? t.colors.accent,
        borderTopColor: "transparent",
        rotate: angle
      }}
    />
  );
}
export type ProgressBarProps = { label: string; value?: UiValue<number>; indeterminate?: boolean };
export function ProgressBar(props: ProgressBarProps) {
  const t = useNshTheme();
  const unknown = () => props.indeterminate || props.value === undefined;
  return (
    <Progress
      accessibilityLabel={props.label}
      value={Math.max(0, Math.min(100, readValue(props.value ?? 0)))}
      indeterminate={unknown()}
      trackStyle={{
        height: 6,
        borderRadius: t.radius.pill,
        backgroundColor: t.colors.borderSubtle,
        overflow: "hidden"
      }}
      indicatorStyle={{ height: 6, backgroundColor: t.colors.accent }}
    >
      <If when={unknown()}>
        <Skeleton height={6} />
      </If>
    </Progress>
  );
}
export type SkeletonProps = { height?: number; width?: number };
export function Skeleton(props: SkeletonProps) {
  const t = useNshTheme();
  const pulse = createAnimatedValue(0.35);
  const animation = Animated.keyframes(pulse, {
    keyframes: [0.35, 1, 0.35],
    duration: 1400,
    iterations: "infinite"
  });
  animation.start();
  cleanup(() => animation.stop());
  return (
    <View
      accessibilityState={{ busy: true }}
      style={{
        width: props.width ?? "100%",
        height: props.height ?? 16,
        borderRadius: t.radius.sm,
        opacity: pulse,
        backgroundColor: t.colors.borderStrong
      }}
    />
  );
}
