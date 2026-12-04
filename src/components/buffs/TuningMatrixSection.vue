<script setup lang="ts">
import { computed } from 'vue';
import { getActivePinia } from 'pinia';
import { NButton, NSwitch, NTag } from 'naive-ui';
import { getHero, getSkillConditionalBranches, type SkillConditionalBranch } from '@/data/loader';
import {
  NINE_ELEMENTS,
  OVERDRIVE_SECONDARY_BUFFS,
  TUNING_MARKS,
  type ElementName,
  type TuningConfig,
} from '@/engine';
import { useCalculatorStore } from '@/stores/calculatorStore';

const props = defineProps<{
  tuning: TuningConfig;
  mainDpsHeroId?: string;
}>();

const emit = defineEmits<{
  'update:tuning': [val: TuningConfig];
}>();

const calcStore = getActivePinia() ? useCalculatorStore() : null;
const activeHeroId = computed(
  () => props.mainDpsHeroId ?? calcStore?.teamConfig.mainDps.heroId ?? null,
);
const activeHeroName = computed(() =>
  activeHeroId.value ? (getHero(activeHeroId.value)?.name ?? '') : '',
);

interface MarkTriggerHint {
  branchId: string;
  label: string;
  min: number;
  satisfied: boolean;
}

const markTriggerHintsByElement = computed<Record<string, MarkTriggerHint[]>>(() => {
  const heroId = activeHeroId.value;
  if (!heroId) return {};
  const branches: SkillConditionalBranch[] = getSkillConditionalBranches().filter(
    (b) => b.heroId === heroId,
  );
  const byElem: Record<string, MarkTriggerHint[]> = {};
  const addHint = (el: ElementName, hint: MarkTriggerHint) => {
    if (el === '无') return;
    const list = byElem[el] ?? [];
    if (!list.some((x) => x.branchId === hint.branchId)) {
      list.push(hint);
      byElem[el] = list;
    }
  };

  for (const b of branches) {
    const conds = [
      ...(b.autoCondition ? [b.autoCondition] : []),
      ...(b.choices ?? []).flatMap((c) => (c.autoCondition ? [c.autoCondition] : [])),
    ];
    for (const cond of conds) {
      const anyOf = cond.anyOfMarks ?? [];
      const allOf = cond.allOfMarks ?? [];
      const anySat =
        anyOf.length > 0 &&
        anyOf.some((req) => (props.tuning.marks[req.element] ?? 0) >= req.min);
      const allSat =
        allOf.length > 0 &&
        allOf.every((req) => (props.tuning.marks[req.element] ?? 0) >= req.min);
      for (const req of anyOf) {
        addHint(req.element, {
          branchId: b.id,
          label: b.label,
          min: req.min,
          satisfied: anySat,
        });
      }
      for (const req of allOf) {
        addHint(req.element, {
          branchId: b.id,
          label: b.label,
          min: req.min,
          satisfied: allSat,
        });
      }
    }
  }
  return byElem;
});

const ELEM_BADGE_CLASSES: Record<Exclude<ElementName, '无'>, string> = {
  火: 'bg-rose-100 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800/70',
  水: 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800/70',
  冰: 'bg-cyan-100 text-cyan-800 border-cyan-300 dark:bg-cyan-950/60 dark:text-cyan-300 dark:border-cyan-800/70',
  风: 'bg-emerald-100 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/70',
  木: 'bg-lime-100 text-lime-800 border-lime-300 dark:bg-lime-950/60 dark:text-lime-300 dark:border-lime-800/70',
  地: 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800/70',
  雷: 'bg-violet-100 text-violet-800 border-violet-300 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800/70',
  光: 'bg-yellow-100 text-yellow-800 border-yellow-300 dark:bg-yellow-950/60 dark:text-yellow-300 dark:border-yellow-800/70',
  暗: 'bg-purple-100 text-purple-800 border-purple-300 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800/70',
};

const OVERDRIVE_DESCRIPTIONS: Record<Exclude<ElementName, '无'>, (stacks: number) => string> = {
  火: (s) => `火超限·烈焰：6跳灼烧 (每跳${s * 10}%，无超限标签)`,
  水: (s) => `水超限·淹没：敌防御 -${(s * 0.5).toFixed(1)}%`,
  冰: () => `冰超限·易碎：冻结/易碎控制机制`,
  风: () => `风超限·风涡：聚怪/牵引机制`,
  木: (s) => `木超限·盛放：全队超限强度 +${(s * 0.6).toFixed(1)}%`,
  地: (s) => `地超限·超重：敌受破韧效率 +${(s * 0.2).toFixed(1)}%`,
  雷: (s) => `雷超限·雷暴：主控防御穿透 +${(s * 0.3).toFixed(1)}%`,
  光: (s) => `光超限·暴晒：额外真伤 ${s * 30}% (无光/超限标签)`,
  暗: (s) => `暗超限·崩解：敌全属抗 -${(s * 0.4).toFixed(1)}%`,
};

function getMarkSummary(el: Exclude<ElementName, '无'>, stacks: number): string {
  if (stacks <= 0) return '未激活';
  switch (el) {
    case '火': return `全队攻 +${(stacks * 0.5).toFixed(1)}%`;
    case '水': return `全队全伤 +${(stacks * 0.4).toFixed(1)}%`;
    case '冰': return `全队穿防 +${(stacks * 0.3).toFixed(1)}%`;
    case '风': return `全队蓄能 +${(stacks * 0.4).toFixed(1)}%`;
    case '木': return `全队超会 +${(stacks * 0.2).toFixed(1)}%`;
    case '地': return `全队破韧 +${(stacks * 0.6).toFixed(1)}%`;
    case '雷': return `暴率+${(stacks * 0.2).toFixed(1)}% / 暴伤+${(stacks * 0.4).toFixed(1)}%`;
    case '光': return `5s周期光伤 ${stacks}% (无超限标签)`;
    case '暗': return `全队全属伤 +${(stacks * 0.4).toFixed(1)}%`;
  }
}

const activeSummaryCount = computed(() => {
  let marks = 0;
  let od = 0;
  for (const el of NINE_ELEMENTS) {
    if ((props.tuning.marks[el] ?? 0) > 0) marks++;
    if (props.tuning.overdriveActive[el]?.active) od++;
  }
  return { marks, od };
});

function setMarkStacks(el: Exclude<ElementName, '无'>, stacks: number) {
  emit('update:tuning', {
    marks: {
      ...props.tuning.marks,
      [el]: stacks,
    },
    overdriveActive: { ...props.tuning.overdriveActive },
  });
}

function setOverdriveActive(el: Exclude<ElementName, '无'>, active: boolean) {
  const prev = props.tuning.overdriveActive[el];
  const stacks = prev && prev.stacks > 0 ? prev.stacks : 5;
  emit('update:tuning', {
    marks: { ...props.tuning.marks },
    overdriveActive: {
      ...props.tuning.overdriveActive,
      [el]: { active, stacks },
    },
  });
}

function setOverdriveStacks(el: Exclude<ElementName, '无'>, stacks: number) {
  const prev = props.tuning.overdriveActive[el];
  emit('update:tuning', {
    marks: { ...props.tuning.marks },
    overdriveActive: {
      ...props.tuning.overdriveActive,
      [el]: { active: prev?.active ?? true, stacks },
    },
  });
}

function clearAllTuning() {
  emit('update:tuning', {
    marks: {},
    overdriveActive: {},
  });
}
</script>

<template>
  <div class="space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
      <span>
        已激活 <strong class="tabular-nums text-slate-900 dark:text-slate-100">{{ activeSummaryCount.marks }}</strong> 系印记 /
        <strong class="tabular-nums text-slate-900 dark:text-slate-100">{{ activeSummaryCount.od }}</strong> 系 15s 超限效果
      </span>
      <n-button size="tiny" quaternary @click="clearAllTuning">全部清零</n-button>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <div
        v-for="el in (NINE_ELEMENTS as readonly Exclude<ElementName, '无'>[])"
        :key="el"
        class="rounded-lg border p-2 transition-colors"
        :class="
          (tuning.marks[el] ?? 0) > 0 || tuning.overdriveActive[el]?.active
            ? 'border-sky-400/70 bg-sky-50/40 dark:border-sky-700/70 dark:bg-sky-950/25'
            : (markTriggerHintsByElement[el]?.length ?? 0) > 0
              ? 'border-amber-400/80 bg-amber-50/35 dark:border-amber-700/70 dark:bg-amber-950/20'
              : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5 min-w-0">
            <span
              class="inline-flex items-center justify-center rounded border px-1.5 py-0.5 text-[11px] font-semibold"
              :class="ELEM_BADGE_CLASSES[el]"
            >
              {{ el }}
            </span>
            <span class="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
              {{ TUNING_MARKS[el].name }}
            </span>
            <n-tag
              v-if="(markTriggerHintsByElement[el]?.length ?? 0) > 0"
              size="tiny"
              :type="markTriggerHintsByElement[el].some((h) => h.satisfied) ? 'success' : 'warning'"
              :bordered="false"
            >
              {{ activeHeroName || '主C' }}技能联动
            </n-tag>
          </div>
          <label class="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400 shrink-0 cursor-pointer">
            <span>超限15s</span>
            <n-switch
              size="small"
              :value="Boolean(tuning.overdriveActive[el]?.active)"
              @update:value="(v) => setOverdriveActive(el, v)"
            />
          </label>
        </div>

        <!-- 0..5 Mark Stack Buttons -->
        <div class="mt-1.5 flex items-center justify-between gap-1">
          <span class="text-[11px] text-slate-600 dark:text-slate-400 shrink-0">印记层数</span>
          <div class="inline-flex shrink-0 rounded border border-slate-200 dark:border-slate-700 overflow-hidden">
            <button
              v-for="s in [0, 1, 2, 3, 4, 5]"
              :key="s"
              type="button"
              class="px-1.5 py-0.5 text-[11px] tabular-nums transition-colors cursor-pointer"
              :class="
                (tuning.marks[el] ?? 0) === s
                  ? 'bg-sky-600 text-white dark:bg-sky-500'
                  : 'bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              "
              :aria-label="`${el}印记 ${s} 层`"
              :aria-pressed="(tuning.marks[el] ?? 0) === s"
              @click="setMarkStacks(el, s)"
            >
              {{ s }}
            </button>
          </div>
        </div>

        <!-- Overdrive Stacks when active -->
        <div
          v-if="tuning.overdriveActive[el]?.active"
          class="mt-1.5 flex items-center justify-between gap-1"
        >
          <span class="text-[11px] text-amber-700 dark:text-amber-300 shrink-0 truncate">
            {{ OVERDRIVE_SECONDARY_BUFFS[el].name }}层数
          </span>
          <div class="inline-flex shrink-0 rounded border border-amber-300 dark:border-amber-700 overflow-hidden">
            <button
              v-for="s in [1, 2, 3, 4, 5]"
              :key="s"
              type="button"
              class="px-1.5 py-0.5 text-[11px] tabular-nums transition-colors cursor-pointer"
              :class="
                (tuning.overdriveActive[el]?.stacks ?? 5) === s
                  ? 'bg-amber-600 text-white dark:bg-amber-500'
                  : 'bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
              "
              :aria-label="`${el}超限 ${s} 层`"
              :aria-pressed="(tuning.overdriveActive[el]?.stacks ?? 5) === s"
              @click="setOverdriveStacks(el, s)"
            >
              {{ s }}
            </button>
          </div>
        </div>

        <!-- Effect summary -->
        <div class="mt-1.5 text-[11px] leading-snug space-y-0.5">
          <div class="text-slate-700 dark:text-slate-300 tabular-nums">
            {{ getMarkSummary(el, tuning.marks[el] ?? 0) }}
          </div>
          <div
            v-for="hint in markTriggerHintsByElement[el] ?? []"
            :key="hint.branchId"
            class="text-[10px] leading-snug"
            :class="
              hint.satisfied
                ? 'text-emerald-700 dark:text-emerald-300 font-medium'
                : 'text-amber-700 dark:text-amber-300'
            "
          >
            {{ hint.satisfied ? '✓ 已触发' : `≥${hint.min}枚触发` }}：{{ hint.label }}
          </div>
          <div
            v-if="tuning.overdriveActive[el]?.active"
            class="text-amber-700 dark:text-amber-300 tabular-nums"
          >
            {{ OVERDRIVE_DESCRIPTIONS[el](tuning.overdriveActive[el]?.stacks ?? 5) }}
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
