<script setup lang="ts">
import { computed, ref } from 'vue';
import { NTag } from 'naive-ui';
import { ATTR_ID, ELEMENT_TO_DMG_ATTR, type ElementName, type StagePanelSnapshot } from '@/engine';

const props = defineProps<{
  snapshot: StagePanelSnapshot | null;
  heroName?: string;
  heroElements?: string[];
}>();

const viewMode = ref<'ui' | 'stages'>('ui');

function fmtFloat(val: number | undefined, isPct = false): string {
  const v = val ?? 0;
  if (isPct) return `${(v * 100).toFixed(2)}%`;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function fmtInt(val: number | undefined): string {
  return Math.round(val ?? 0).toLocaleString('en-US');
}

const coreRows = computed(() => {
  if (!props.snapshot) return [];
  const s = props.snapshot;
  const defs: Array<{ id: '1' | '3' | '5'; label: string }> = [
    { id: '1', label: '攻击力' },
    { id: '3', label: '防御力' },
    { id: '5', label: '生命上限' },
  ];
  return defs.map((d) => ({
    ...d,
    ui: s.uiDisplay[d.id],
    s1: s.stage1[d.id] ?? 0,
    s2: s.stage2[d.id] ?? 0,
    s3: s.stage3Preview[d.id] ?? 0,
    feedback: s.bondFeedback[d.id] ?? 0,
  }));
});

const secondaryRows = computed(() => {
  if (!props.snapshot) return [];
  const s = props.snapshot;
  const list: Array<{ id: string; label: string; isPct: boolean }> = [
    { id: ATTR_ID.CRIT_RATE, label: '暴击率', isPct: true },
    { id: ATTR_ID.CRIT_DMG, label: '暴击伤害', isPct: true },
    { id: ATTR_ID.OVERDRIVE, label: '超限强度', isPct: false },
    { id: ATTR_ID.OVERDRIVE_CRIT_RATE, label: '超限会心率', isPct: true },
    { id: ATTR_ID.GEN_DMG_BONUS, label: '伤害增幅', isPct: true },
    { id: ATTR_ID.DEF_PEN_PCT, label: '防御穿透%', isPct: true },
    { id: ATTR_ID.BREAK_VALUE, label: '破韧值', isPct: false },
    { id: ATTR_ID.ENERGY_REGEN, label: '能量回复%', isPct: true },
  ];

  // Include active hero elements
  for (const el of props.heroElements ?? []) {
    if (el && el !== '无') {
      const attrId = ELEMENT_TO_DMG_ATTR[el as ElementName];
      if (attrId && !list.some((x) => x.id === attrId)) {
        list.push({ id: attrId, label: `${el}属性增伤`, isPct: true });
      }
    }
  }

  return list.map((item) => ({
    ...item,
    uiVal: s.uiDisplay.merged[item.id] ?? s.stage2[item.id] ?? 0,
    s1: s.stage1[item.id] ?? 0,
    s2: s.stage2[item.id] ?? 0,
    s3: s.stage3Preview[item.id] ?? 0,
  }));
});
</script>

<template>
  <div v-if="snapshot" class="space-y-2">
    <!-- Toggle Bar -->
    <div class="flex items-center justify-between gap-2">
      <div class="inline-flex rounded-md border border-slate-200 dark:border-slate-700 p-0.5 text-[11px]">
        <button
          type="button"
          class="px-2 py-0.5 rounded transition-colors"
          :class="
            viewMode === 'ui'
              ? 'bg-cyan-500 text-white font-medium'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          "
          @click="viewMode = 'ui'"
        >
          游戏 UI 白绿字
        </button>
        <button
          type="button"
          class="px-2 py-0.5 rounded transition-colors"
          :class="
            viewMode === 'stages'
              ? 'bg-cyan-500 text-white font-medium'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          "
          @click="viewMode = 'stages'"
        >
          三阶浮点明细
        </button>
      </div>
      <n-tag size="tiny" :bordered="false" class="tabular-nums">
        奇波反哺 +{{ snapshot.bondFeedback['1'] ?? 0 }}攻/+{{ snapshot.bondFeedback['5'] ?? 0 }}血
      </n-tag>
    </div>

    <!-- Mode 1: Game UI White / Green View -->
    <div v-if="viewMode === 'ui'" class="space-y-1.5">
      <div class="grid grid-cols-3 gap-1.5">
        <div
          v-for="row in coreRows"
          :key="row.id"
          class="calc-inset p-2"
        >
          <div class="text-[10px] text-slate-500 dark:text-slate-400">{{ row.label }}</div>
          <div class="text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {{ fmtInt(row.ui.total) }}
          </div>
          <div class="text-[10px] tabular-nums leading-tight">
            <span class="text-slate-500 dark:text-slate-300">{{ fmtInt(row.ui.white) }}</span>
            <span class="text-emerald-600 dark:text-emerald-400"> +{{ fmtInt(row.ui.green) }}</span>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-1.5">
        <div
          v-for="row in secondaryRows"
          :key="row.id"
          class="calc-inset px-2 py-1 flex items-center justify-between text-xs"
        >
          <span class="text-slate-500 dark:text-slate-400">{{ row.label }}</span>
          <span class="font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {{ fmtFloat(row.uiVal, row.isPct) }}
          </span>
        </div>
      </div>
    </div>

    <!-- Mode 2: Stage 1 / Stage 2 / Stage 3 Float32 Breakdown -->
    <div v-else class="overflow-x-auto calc-inset p-1.5">
      <table class="w-full text-[11px] tabular-nums border-collapse">
        <thead>
          <tr class="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/70">
            <th scope="col" class="text-left py-1 px-1 font-medium">属性</th>
            <th scope="col" class="text-right py-1 px-1 font-medium">一阶基础</th>
            <th scope="col" class="text-right py-1 px-1 font-medium">二阶局外</th>
            <th scope="col" class="text-right py-1 px-1 font-medium text-cyan-600 dark:text-cyan-400">三阶战内</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in coreRows"
            :key="row.id"
            class="border-b border-slate-100 dark:border-slate-800/60"
          >
            <td class="py-1 px-1 text-slate-700 dark:text-slate-200 font-medium">{{ row.label }}</td>
            <td class="py-1 px-1 text-right text-slate-500 dark:text-slate-400">{{ fmtFloat(row.s1) }}</td>
            <td class="py-1 px-1 text-right text-slate-700 dark:text-slate-200">{{ fmtFloat(row.s2) }}</td>
            <td class="py-1 px-1 text-right font-semibold text-cyan-600 dark:text-cyan-400">{{ fmtFloat(row.s3) }}</td>
          </tr>
          <tr
            v-for="row in secondaryRows"
            :key="row.id"
            class="border-b border-slate-100 dark:border-slate-800/60 last:border-b-0"
          >
            <td class="py-1 px-1 text-slate-600 dark:text-slate-300">{{ row.label }}</td>
            <td class="py-1 px-1 text-right text-slate-500 dark:text-slate-400">{{ fmtFloat(row.s1, row.isPct) }}</td>
            <td class="py-1 px-1 text-right text-slate-700 dark:text-slate-200">{{ fmtFloat(row.s2, row.isPct) }}</td>
            <td class="py-1 px-1 text-right font-semibold text-cyan-600 dark:text-cyan-400">{{ fmtFloat(row.s3, row.isPct) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
