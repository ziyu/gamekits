import type {
  AiLabActivity,
  AiLabAnimalView,
  AiLabBehaviorPhase,
  AiLabResourceVariant,
  AiLabSnapshot,
  AiLabSpecies
} from "./types";

function decisionExplanation(animal: AiLabAnimalView, snapshot: AiLabSnapshot | undefined): string {
  const phase = animal.behaviorPhase;
  const target = animal.targetId
    ? snapshot?.resources.find((resource) => resource.id === animal.targetId)
    : undefined;
  const destination = target ? resourceLabel(target.variant) : "附近的空地";
  if (animal.activity === "hide") {
    if (phase === "interact") {
      return `${animal.name}已经藏进${destination}。只要共享警戒仍然存在，它就会留在这里等待，不会立刻结束行为。`;
    }
    if (phase === "settle") {
      return `警戒已经解除，${animal.name}正在确认周围安全。完成收尾后，它才会重新评估饥饿、口渴和体力。`;
    }
    return `${animal.name}收到了林地共享警戒，安全目标现在压过其他需求。它正在分阶段赶往${destination}。`;
  }
  if (phase === "orient") {
    return `${animal.name}没有立刻出发。它正在确认需求、目标位置和行进方向，然后才会开始行动。`;
  }
  if (phase === "route") {
    return `${animal.name}正在通过 Navigation request / poll / sample 生命周期规划路线，拿到 route 后才会继续移动。`;
  }
  if (phase === "prepare") {
    return `${animal.name}已经抵达${destination}，正在停稳并确认周围安全，准备进入真正的执行阶段。`;
  }
  if (phase === "interact") {
    if (animal.activity === "forage") {
      return `${animal.name}正在${destination}慢慢进食。饥饿值会随进食过程逐步下降，不会一次恢复。`;
    }
    if (animal.activity === "drink") {
      return `${animal.name}正在${destination}连续饮水。它会喝够一段时间，再判断口渴是否已经缓解。`;
    }
    return `${animal.name}已经在${destination}安顿下来，体力会随着休息过程逐步恢复。`;
  }
  if (phase === "settle") {
    return `${animal.name}已经满足了这次需求，但会先停下来收尾，之后才结束任务并重新做决定。`;
  }
  if (phase === "observe") {
    return `${animal.name}走完了这段探索路线，正在原地观察刚到达的区域，随后才会完成这次游荡。`;
  }
  if (animal.activity === "forage") {
    return `${animal.name}的饱腹度只剩 ${Math.round((1 - animal.hunger) * 100)}%，所以它把找食物排在最前面，正朝${destination}赶去。`;
  }
  if (animal.activity === "drink") {
    return `${animal.name}现在最缺水。它记得${destination}的位置，正在沿最直接的方向过去。`;
  }
  if (animal.activity === "rest") {
    return `${animal.name}的体力降到了 ${Math.round(animal.energy * 100)}%，它会先抵达${destination}，再安全地停下来休息。`;
  }
  if (animal.activity === "wander") {
    return `${animal.name}目前不太饿，也不太渴，体力还够，于是选择在林地里随便逛逛。`;
  }
  return `${animal.name}正在观察环境，下一次感知采样后就会选定新的行动。`;
}

function activityLabel(activity: AiLabActivity): string {
  if (activity === "hide") return "正在寻找藏身处";
  if (activity === "forage") return "正在找食物";
  if (activity === "drink") return "正在找水";
  if (activity === "rest") return "正在找地方休息";
  if (activity === "wander") return "正在四处探索";
  return "正在观察四周";
}

function behaviorPhaseLabel(phase: AiLabBehaviorPhase): string {
  if (phase === "orient") return "确认方向";
  if (phase === "route") return "规划路线";
  if (phase === "travel" || phase === "explore") return "移动途中";
  if (phase === "prepare") return "到达准备";
  if (phase === "interact") return "持续执行";
  if (phase === "settle") return "行动收尾";
  if (phase === "observe") return "停留观察";
  return "等待决策";
}

function behaviorStatusLabel(activity: AiLabActivity, phase: AiLabBehaviorPhase): string {
  if (phase === "orient") return "正在确认方向";
  if (phase === "route") return "正在规划路线";
  if (phase === "prepare") return "已经抵达，正在准备";
  if (phase === "interact") {
    if (activity === "forage") return "正在慢慢进食";
    if (activity === "drink") return "正在持续饮水";
    if (activity === "rest") return "正在安静休息";
    if (activity === "hide") return "已经藏好，等待安全";
  }
  if (phase === "settle") return "正在结束这次行动";
  if (phase === "observe") return "正在观察新地点";
  return activityLabel(activity);
}

function activityBubbleLabel(activity: AiLabActivity, phase: AiLabBehaviorPhase): string {
  if (phase === "orient") return "想想";
  if (phase === "route") return "寻路";
  if (phase === "prepare") return "确认";
  if (phase === "settle") return "收尾";
  if (phase === "observe" || phase === "waiting") return "观察";
  if (phase === "interact") {
    if (activity === "forage") return "进食";
    if (activity === "drink") return "喝水";
    if (activity === "rest") return "休息";
    if (activity === "hide") return "躲好";
  }
  if (activity === "hide") return "躲藏";
  if (activity === "forage") return "觅食";
  if (activity === "drink") return "找水";
  if (activity === "rest") return "找窝";
  return "探索";
}
function speciesLabel(species: AiLabSpecies): string {
  if (species === "rabbit") return "野兔";
  if (species === "squirrel") return "松鼠";
  if (species === "hedgehog") return "刺猬";
  return "田鼠";
}

function resourceLabel(variant: AiLabResourceVariant): string {
  if (variant === "berries") return "莓果丛";
  if (variant === "clover") return "三叶草地";
  if (variant === "seeds") return "种子坡";
  if (variant === "mushrooms") return "蘑菇圈";
  if (variant === "pond") return "浅水塘";
  if (variant === "spring") return "林间泉";
  if (variant === "burrow") return "旧地洞";
  return "空心木";
}

function friendlyFact(key: string): string {
  if (key === "need.hunger") return "饥饿";
  if (key === "need.thirst") return "口渴";
  if (key === "need.fatigue") return "疲劳";
  if (key === "survival.health") return "健康";
  if (key.includes("food")) return "附近食物";
  if (key.includes("water")) return "附近水源";
  if (key.includes("shelter")) return "附近休息处";
  if (key === "shared.forest-alert") return "共享警戒";
  if (key === "physics.route-clear") return "物理视线";
  return key;
}

function formatFact(value: unknown): string {
  return typeof value === "number" ? `${Math.round(value * 100)}%` : String(value ?? "—");
}

function formatClock(progress: number): string {
  const totalMinutes = Math.floor(progress * 24 * 60);
  const hours = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, "0");
  const minutes = (totalMinutes % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

function formatEventTime(timestamp: number): string {
  const progress = (timestamp % 60_000) / 60_000;
  return formatClock(progress);
}
function stressStatusLabel(stress: AiLabSnapshot["stress"]): string {
  if (stress.status === "warming") {
    return `${stress.testingAnimals.toLocaleString()} 只预热中 · Navigation pending ${stress.pendingNavigationRequests}`;
  }
  if (stress.status === "sampling") {
    return `${stress.testingAnimals.toLocaleString()} 只稳态采样 · 冷启动 ${stress.coldStartMs.toFixed(0)}ms · ${stress.sampleFrames} 帧`;
  }
  if (stress.status === "complete") {
    if (stress.reachedConfiguredLimit) {
      return `已稳定达到所选上限 ${stress.stableAnimals.toLocaleString()} 只`;
    }
    return `${stress.lastTestedAnimals.toLocaleString()} 只未通过 · ${stress.failureReason ?? "实时预算不足"}`;
  }
  if (stress.status === "stopped") {
    return `已停止 · 保留结果 ${stress.stableAnimals.toLocaleString()} 只`;
  }
  return "选择上限后自动逐级测试";
}

function periodKey(progress: number): "dawn" | "day" | "dusk" | "night" {
  if (progress < 0.2) return "dawn";
  if (progress < 0.72) return "day";
  if (progress < 0.9) return "dusk";
  return "night";
}

export {
  activityBubbleLabel,
  behaviorPhaseLabel,
  behaviorStatusLabel,
  decisionExplanation,
  formatClock,
  formatEventTime,
  formatFact,
  friendlyFact,
  periodKey,
  resourceLabel,
  speciesLabel,
  stressStatusLabel
};
