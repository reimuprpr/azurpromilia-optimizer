<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NTag } from 'naive-ui';
import { getAttribute } from '@/data/loader';
import type {
  DamageGroupResult,
  DamageTrack,
  ElementName,
  MultiplierBreakdown,
  SkillSegmentOverdriveEval,
} from '@/engine';

const props = defineProps<{
  skillName: string;
  track: DamageTrack;
  breakdown: MultiplierBreakdown;
  perGroupResults?: DamageGroupResult[];
  selectedGroupIndex?: number | null;
  segmentLabel?: string;
  segmentTotalMultiplier?: number;
  segmentHitCount?: number;
  segmentOverdriveResults?: SkillSegmentOverdriveEval[];
}>();

const emit = defineEmits<{
  'update:selectedGroupIndex': [val: number | null];
}>();

const selectedInspectionKey = ref<string>('direct');
const internalGroupIndex = ref<number | null>(props.selectedGroupIndex ?? null);

watch(
  () => props.selectedGroupIndex,
  (val) => {
    internalGroupIndex.value = val ?? null;
    if (val !== null && val !== undefined) {
      selectedInspectionKey.value = 'direct';
    }
  },
);

watch(
  () => [props.skillName, props.segmentLabel],
  () => {
    selectedInspectionKey.value = 'direct';
    if (props.selectedGroupIndex === undefined) {
      internalGroupIndex.value = null;
    }
  },
);

const activeDirectGroup = computed<DamageGroupResult | null>(() => {
  const groups = props.perGroupResults;
  if (!groups || groups.length === 0) return null;
  if (internalGroupIndex.value !== null) {
    const matched = groups.find((g) => g.groupIndex === internalGroupIndex.value);
    if (matched) return matched;
  }
  return groups[0];
});

function selectDirectGroup(groupIndex: number) {
  internalGroupIndex.value = groupIndex;
  selectedInspectionKey.value = 'direct';
  emit('update:selectedGroupIndex', groupIndex);
}

const hasMixedHitZones = computed(() => {
  const groups = props.perGroupResults;
  if (!groups || groups.length <= 1) return false;
  const first = groups[0];
  return groups.some(
    (g) =>
      g.element !== first.element ||
      Math.abs(g.breakdown.counterZone - first.breakdown.counterZone) > 0.001 ||
      Math.abs(g.breakdown.elemZone - first.breakdown.elemZone) > 0.001,
  );
});

interface InspectionTarget {
  key: string;
  label: string;
  track: DamageTrack;
  breakdown: MultiplierBreakdown;
  element?: ElementName;
  group?: DamageGroupResult | null;
}

const inspectionTargets = computed<InspectionTarget[]>(() => {
  const grp = activeDirectGroup.value;
  const list: InspectionTarget[] = [
    {
      key: 'direct',
      label: '直伤乘区',
      track: grp?.track ?? props.track,
      breakdown: grp?.breakdown ?? props.breakdown,
      element: grp?.element,
      group: grp,
    },
  ];
  for (let idx = 0; idx < (props.segmentOverdriveResults ?? []).length; idx++) {
    const od = props.segmentOverdriveResults![idx];
    list.push({
      key: `od-burst-${idx}-${od.element}`,
      label: `${od.element}超限爆发`,
      track: od.burstResult.track,
      breakdown: od.burstResult.breakdown,
      element: od.element,
    });
    if (od.followupResult) {
      list.push({
        key: `od-followup-${idx}-${od.element}`,
        label: od.followupKind === 'fireOverdriveBurn' ? '火灼烧 6 跳' : '光 30% 真伤',
        track: od.followupResult.track,
        breakdown: od.followupResult.breakdown,
        element: od.followupKind === 'fireOverdriveBurn' ? '火' : '无',
      });
    }
  }
  return list;
});

const activeTarget = computed<InspectionTarget>(() => {
  return (
    inspectionTargets.value.find((t) => t.key === selectedInspectionKey.value) ??
    inspectionTargets.value[0]
  );
});

const displayTargetName = computed(() =>
  props.segmentLabel ? `${props.skillName} · ${props.segmentLabel}` : props.skillName,
);

interface ZoneRow {
  key: string;
  label: string;
  detail: string;
  coeff: number;
  displayValue: string;
  tone: 'base' | 'boost' | 'mitigation' | 'neutral';
  barWidthPct: number;
}

const zones = computed<ZoneRow[]>(() => {
  const target = activeTarget.value;
  const b = target.breakdown;
  const track = target.track;
  const elemPrefix = target.element ? `[${target.element}] ` : '';
  const baseAttrName = getAttribute(b.baseAttrId)?.name ?? '攻击';
  const hitCount = target.group?.hitCount ?? 1;
  const isMultiGroupDirect =
    target.key === 'direct' && (props.perGroupResults?.length ?? 0) > 1;
  const baseHitPrefix = isMultiGroupDirect || hitCount > 1 ? '单 hit：' : '';
  const baseHitSuffix =
    hitCount > 1
      ? `（本组 ×${hitCount} hit，合 ${(b.skillMult * hitCount * 100).toFixed(1)}%）`
      : '';

  const rawRows: Array<Omit<ZoneRow, 'tone' | 'barWidthPct'>> = [
    {
      key: 'base',
      label: '① 基础伤害',
      detail: `${baseHitPrefix}${baseAttrName} ${Math.round(b.baseAttrValue).toLocaleString('zh-CN')} × ${(b.skillMult * 100).toFixed(1)}%${b.flatDmg ? ` + ${Math.round(b.flatDmg)}` : ''}${baseHitSuffix}`,
      coeff: b.baseDmg,
      displayValue: Math.round(b.baseDmg).toLocaleString('zh-CN'),
    },
    {
      key: 'conflict',
      label: '② 大世界冲突',
      detail: b.worldConflictMult < 1 ? '大世界事件冲突降伤' : '无冲突',
      coeff: b.worldConflictMult,
      displayValue: `×${b.worldConflictMult.toFixed(3)}`,
    },
    {
      key: 'def',
      label: '③ 防御区',
      detail:
        track === 'true'
          ? '真实伤害无视防御'
          : `有效防 ${Math.round(b.effectiveDef)} (敌防 ${Math.round(b.targetDef3)}, 基数 ${Math.round(b.atkLevelBase)})`,
      coeff: b.defZone,
      displayValue: `×${b.defZone.toFixed(4)}`,
    },
    {
      key: 'elem',
      label: '④ 属性增抗区',
      detail:
        track === 'true'
          ? '真实伤害不吃属伤与属抗'
          : `${elemPrefix}属伤 ${(b.attackerElemDmg3 * 100).toFixed(1)}% − 敌抗 ${(b.targetElemRes3 * 100).toFixed(1)}%`,
      coeff: b.elemZone,
      displayValue: `×${b.elemZone.toFixed(4)}`,
    },
    {
      key: 'gen',
      label: '⑤ 通用增伤区',
      detail:
        track === 'true'
          ? '真实伤害不吃通用增伤'
          : `增伤 ${(b.attackerGenDmg3 * 100).toFixed(1)}% − 敌减 ${(b.targetGenDmgRed3 * 100).toFixed(1)}%`,
      coeff: b.genZone,
      displayValue: `×${b.genZone.toFixed(4)}`,
    },
    {
      key: 'mastery',
      label: track === 'overdrive' ? '⑥ 超限精通区' : '⑥ 常规精通区',
      detail: track === 'overdrive' ? 'max(1, 1 + 超限/100)' : '1 + 超限/4000',
      coeff: b.masteryZone,
      displayValue: `×${b.masteryZone.toFixed(4)}`,
    },
    {
      key: 'part',
      label: '⑦ 部位倍率',
      detail: b.partMult === 1 ? '常规部位' : b.partMult > 1 ? '弱点部位' : '减伤部位',
      coeff: b.partMult,
      displayValue: `×${b.partMult.toFixed(3)}`,
    },
    {
      key: 'crit',
      label: track === 'overdrive' ? '⑧ 超限会心期望' : '⑧ 暴击期望区',
      detail:
        track === 'true'
          ? '真实伤害不可暴击'
          : `有效暴率 ${(b.effectiveCritRate * 100).toFixed(1)}% · 暴伤 ${(b.effectiveCritDmg * 100).toFixed(1)}% (暴击 ×${b.critZoneCrit.toFixed(2)})`,
      coeff: b.critZoneExpected,
      displayValue: `×${b.critZoneExpected.toFixed(4)}`,
    },
    {
      key: 'lv',
      label: '⑨ 等级压制',
      detail: b.lvSuppress < 1 ? '0.96^ΔLv 压制生效' : '无等级压制',
      coeff: b.lvSuppress,
      displayValue: `×${b.lvSuppress.toFixed(4)}`,
    },
    {
      key: 'counter',
      label: '⑩ 属性克制',
      detail: b.counterCoeff > 0
        ? `${elemPrefix}顺克 (+${(b.counterCoeff * 100).toFixed(0)}%)`
        : b.counterCoeff < 0
          ? `${elemPrefix}逆克 (${(b.counterCoeff * 100).toFixed(0)}%)`
          : `${elemPrefix}中性无克制`,
      coeff: b.counterZone,
      displayValue: `×${b.counterZone.toFixed(4)}`,
    },
    {
      key: 'indep',
      label: '⑪ 特殊独立乘区',
      detail: '独立乘算系数',
      coeff: b.specialIndepMult,
      displayValue: `×${b.specialIndepMult.toFixed(4)}`,
    },
    {
      key: 'break',
      label: '⑫ 破韧易伤区',
      detail: `基础破韧 ×${b.baseBreakZone.toFixed(2)} · 非超限破韧 ×${b.nonOdBreakZone.toFixed(2)}`,
      coeff: b.baseBreakZone * b.nonOdBreakZone,
      displayValue: `×${(b.baseBreakZone * b.nonOdBreakZone).toFixed(4)}`,
    },
  ];

  const maxMult = Math.max(
    1.5,
    ...rawRows.slice(1).map((r) => r.coeff),
  );

  return rawRows.map((r, idx) => {
    if (idx === 0) {
      return { ...r, tone: 'base' as const, barWidthPct: 100 };
    }
    const tone =
      r.coeff > 1.0001
        ? 'boost'
        : r.coeff < 0.9999
          ? 'mitigation'
          : 'neutral';
    const barWidthPct = Math.min(100, Math.max(4, (r.coeff / maxMult) * 100));
    return { ...r, tone, barWidthPct };
  });
});
</script>

<template>
  <div class="space-y-2">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div class="flex flex-wrap items-center gap-1.5 min-w-0">
        <span class="text-slate-600 dark:text-slate-400">
          当前选中：<strong class="text-slate-900 dark:text-slate-100">{{ displayTargetName }}</strong>
        </span>
        <n-tag
          v-if="segmentTotalMultiplier !== undefined && segmentHitCount !== undefined"
          size="tiny"
          type="info"
          :bordered="false"
          class="tabular-nums"
        >
          段总倍率 {{ (segmentTotalMultiplier * 100).toFixed(1) }}% · {{ segmentHitCount }} hit
        </n-tag>
        <n-tag
          v-if="activeTarget.key === 'direct' && activeDirectGroup && (perGroupResults?.length ?? 0) > 1"
          size="tiny"
          type="warning"
          :bordered="false"
          class="tabular-nums"
        >
          下方拆解：#{{ activeDirectGroup.groupIndex }} {{ activeDirectGroup.label }} [{{ activeDirectGroup.element }}]
        </n-tag>
      </div>
      <n-tag v-if="activeTarget.breakdown.preClampFloorApplied" size="tiny" type="warning">
        触发前置 max(1.0) 保底
      </n-tag>
    </div>

    <div
      v-if="inspectionTargets.length > 1"
      class="flex flex-wrap items-center gap-1"
      role="tablist"
      aria-label="分段乘区轨道切换"
    >
      <button
        v-for="t in inspectionTargets"
        :key="t.key"
        type="button"
        role="tab"
        :aria-selected="activeTarget.key === t.key"
        class="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer"
        :class="
          activeTarget.key === t.key
            ? 'border-sky-500 bg-sky-100 text-sky-900 dark:border-sky-400 dark:bg-sky-950/70 dark:text-sky-200'
            : 'border-slate-200 bg-white/70 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-300'
        "
        @click="selectedInspectionKey = t.key"
      >
        {{ t.label }}
      </button>
    </div>

    <!-- Per-Hit Selector Bar for Multi-Group Skills/Segments -->
    <div
      v-if="activeTarget.key === 'direct' && perGroupResults && perGroupResults.length > 1"
      class="rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2 py-1.5 space-y-1.5"
    >
      <div class="flex flex-wrap items-center justify-between gap-1 text-[11px]">
        <span class="font-medium text-slate-700 dark:text-slate-300">
          逐 hit 乘区切换（点击查看单 hit 完整乘区）：
        </span>
        <span
          v-if="hasMixedHitZones"
          class="text-[10px] text-amber-700 dark:text-amber-300"
        >
          含多属性命中（各 hit 独立结算属伤/敌抗/克制）
        </span>
      </div>
      <div
        class="flex flex-wrap items-center gap-1"
        role="tablist"
        aria-label="逐 hit 乘区切换"
      >
        <button
          v-for="g in perGroupResults"
          :key="g.groupIndex"
          type="button"
          role="tab"
          :aria-selected="activeDirectGroup?.groupIndex === g.groupIndex"
          class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] tabular-nums transition-colors cursor-pointer"
          :class="
            activeDirectGroup?.groupIndex === g.groupIndex
              ? 'border-cyan-500 bg-cyan-100 text-cyan-900 dark:border-cyan-400 dark:bg-cyan-950/70 dark:text-cyan-200 font-semibold'
              : 'border-slate-200 bg-white/80 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-300'
          "
          @click="selectDirectGroup(g.groupIndex)"
        >
          <span class="opacity-70">#{{ g.groupIndex }}</span>
          <span class="max-w-[120px] truncate">{{ g.label }}</span>
          <span class="rounded bg-slate-200/70 dark:bg-slate-700/80 px-1 text-[10px]">{{ g.element }}</span>
          <span v-if="(g.hitCount ?? 1) > 1" class="text-[10px] opacity-80">×{{ g.hitCount }}</span>
          <span
            v-if="g.breakdown.counterCoeff !== 0"
            class="text-[10px] font-semibold"
            :class="
              g.breakdown.counterCoeff > 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400'
            "
          >
            {{ g.breakdown.counterCoeff > 0 ? `+${Math.round(g.breakdown.counterCoeff * 100)}%` : `${Math.round(g.breakdown.counterCoeff * 100)}%` }}
          </span>
        </button>
      </div>
    </div>

    <div class="space-y-1.5">
      <div
        v-for="z in zones"
        :key="z.key"
        class="rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-1.5 text-xs"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <span class="font-medium text-slate-900 dark:text-slate-100">{{ z.label }}</span>
            <span class="ml-2 text-[11px] text-slate-500 dark:text-slate-400">{{ z.detail }}</span>
          </div>
          <span
            class="font-mono font-semibold tabular-nums shrink-0"
            :class="
              z.tone === 'boost'
                ? 'text-emerald-600 dark:text-emerald-400'
                : z.tone === 'mitigation'
                  ? 'text-rose-600 dark:text-rose-400'
                  : z.tone === 'base'
                    ? 'text-sky-700 dark:text-sky-300'
                    : 'text-slate-600 dark:text-slate-400'
            "
          >
            {{ z.displayValue }}
          </span>
        </div>
        <div class="mt-1 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
          <div
            class="h-full rounded-full transition-all"
            :class="
              z.tone === 'boost'
                ? 'bg-emerald-500 dark:bg-emerald-400'
                : z.tone === 'mitigation'
                  ? 'bg-rose-500 dark:bg-rose-400'
                  : z.tone === 'base'
                    ? 'bg-sky-500 dark:bg-sky-400'
                    : 'bg-slate-400 dark:bg-slate-600'
            "
            :style="{ width: `${z.barWidthPct}%` }"
          />
        </div>
      </div>
    </div>
  </div>
</template>
