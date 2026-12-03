<script setup lang="ts">
import { NButton, NEmpty, NTag } from 'naive-ui';
import { getAffix, getEquip, getSoul } from '@/data/loader';
import { ATTR_ID, type EquipSlot } from '@/engine';
import type { LoadoutBucket, OptimizerCandidate, SortMetric } from '@/optimizer';

defineProps<{
  candidates: OptimizerCandidate[];
  sortMetric: SortMetric;
  emptyHint?: string;
}>();

const emit = defineEmits<{
  apply: [candidate: OptimizerCandidate];
  compare: [payload: { candidate: OptimizerCandidate; slot: 'A' | 'B' }];
}>();

const SLOT_LABELS: Record<EquipSlot, string> = {
  1: '武器',
  2: '上装',
  3: '下装',
  4: '耳环',
  5: '戒指',
};

const BUCKET_META: Record<
  LoadoutBucket,
  { label: string; type: 'success' | 'info' | 'warning' | 'default' }
> = {
  '4pc': { label: '4件套', type: 'success' },
  '2+2': { label: '2+2套装', type: 'info' },
  '2pc': { label: '2件套+强散', type: 'warning' },
  rainbow: { label: '纯强散', type: 'default' },
};

function fmtInt(val: number): string {
  return Math.round(val).toLocaleString('zh-CN');
}

function fmtDeltaPct(pct: number): string {
  const sign = pct > 0.005 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function deltaClass(pct: number): string {
  if (pct > 0.005) return 'text-emerald-600 dark:text-emerald-400';
  if (pct < -0.005) return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

function formatSlotPieces(cand: OptimizerCandidate) {
  return ([1, 2, 3, 4, 5] as const).map((slot) => {
    const cfg = cand.equips[slot];
    if (!cfg) {
      return { slot, slotLabel: SLOT_LABELS[slot], name: '空槽', meta: '' };
    }
    const eq = getEquip(cfg.equipId);
    return {
      slot,
      slotLabel: SLOT_LABELS[slot],
      name: eq?.name ?? cfg.equipId,
      meta: `${cfg.quality}★+${cfg.enhanceLevel}`,
    };
  });
}

function formatSoul(cand: OptimizerCandidate): { name: string; meta: string } {
  if (!cand.soul) return { name: '无灵子', meta: '' };
  const s = getSoul(cand.soul.soulId);
  return {
    name: s?.name ?? cand.soul.soulId,
    meta: `${cand.soul.stage}阶 Lv.${cand.soul.level}`,
  };
}

function formatTopAffixes(cand: OptimizerCandidate) {
  return Object.entries(cand.activeAffixLevels)
    .filter(([, lv]) => lv > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id, lv]) => ({
      id,
      name: getAffix(id)?.name ?? id,
      level: lv,
    }));
}
</script>

<template>
  <div v-if="candidates.length === 0" class="py-8">
    <n-empty :description="emptyHint || '当前约束下暂无匹配方案，可尝试放宽暴击率阈值或切换稀有度过滤。'" />
  </div>

  <div v-else class="space-y-2">
    <article
      v-for="(cand, idx) in candidates"
      :key="`${idx}-${Object.values(cand.equips).map((e) => e?.equipId).join('-')}-${cand.soul?.soulId ?? 'none'}`"
      class="calc-inset p-3 space-y-2 hover:border-cyan-500/40 transition-colors"
    >
      <!-- Top Row: Rank + Bucket + Deltas + Actions -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5 min-w-0">
          <span
            class="inline-flex items-center justify-center w-6 h-5 rounded text-xs font-bold tabular-nums"
            :class="
              idx === 0
                ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 border border-amber-500/40'
                : 'bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
            "
          >
            #{{ idx + 1 }}
          </span>
          <n-tag size="tiny" :type="BUCKET_META[cand.bucket].type" :bordered="false">
            {{ BUCKET_META[cand.bucket].label }}
          </n-tag>
          <span class="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
            {{ cand.setSummary }}
          </span>
          <span class="text-[11px] font-semibold tabular-nums" :class="deltaClass(cand.vsBaselinePct)">
            vs当前 {{ fmtDeltaPct(cand.vsBaselinePct) }}
          </span>
          <span class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            vs榜首 {{ fmtDeltaPct(cand.vsBestPct) }}
          </span>
        </div>

        <div class="flex items-center gap-1.5 shrink-0">
          <n-button size="tiny" type="primary" secondary @click="emit('apply', cand)">
            一键穿戴
          </n-button>
          <n-button
            size="tiny"
            type="info"
            secondary
            @click="emit('compare', { candidate: cand, slot: 'A' })"
          >
            存为对比 A
          </n-button>
          <n-button
            size="tiny"
            type="warning"
            secondary
            @click="emit('compare', { candidate: cand, slot: 'B' })"
          >
            存为对比 B
          </n-button>
        </div>
      </div>

      <!-- Damage & Stats Grid -->
      <div class="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        <div
          class="rounded border px-2 py-1"
          :class="
            sortMetric === 'expected'
              ? 'border-cyan-500/50 bg-cyan-500/10'
              : 'border-slate-200/80 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40'
          "
        >
          <div class="text-[10px] text-slate-500 dark:text-slate-400">期望伤害</div>
          <div class="text-sm font-bold tabular-nums text-cyan-600 dark:text-cyan-300">
            {{ fmtInt(cand.expected) }}
          </div>
        </div>
        <div
          class="rounded border px-2 py-1"
          :class="
            sortMetric === 'crit'
              ? 'border-amber-500/50 bg-amber-500/10'
              : 'border-slate-200/80 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40'
          "
        >
          <div class="text-[10px] text-slate-500 dark:text-slate-400">暴击伤害</div>
          <div class="text-sm font-bold tabular-nums text-amber-600 dark:text-amber-300">
            {{ fmtInt(cand.crit) }}
          </div>
        </div>
        <div
          class="rounded border px-2 py-1"
          :class="
            sortMetric === 'nonCrit'
              ? 'border-emerald-500/50 bg-emerald-500/10'
              : 'border-slate-200/80 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40'
          "
        >
          <div class="text-[10px] text-slate-500 dark:text-slate-400">不暴伤害</div>
          <div class="text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {{ fmtInt(cand.nonCrit) }}
          </div>
        </div>
        <div class="rounded border border-slate-200/80 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40 px-2 py-1">
          <div class="text-[10px] text-slate-500 dark:text-slate-400">有效暴率</div>
          <div class="text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-100">
            {{ (cand.effectiveCritRate * 100).toFixed(2) }}%
          </div>
        </div>
        <div class="col-span-2 sm:col-span-1 rounded border border-slate-200/80 dark:border-slate-800 bg-white/40 dark:bg-slate-900/40 px-2 py-1">
          <div class="text-[10px] text-slate-500 dark:text-slate-400">三阶攻 / 超限</div>
          <div class="text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            {{ fmtInt(cand.stage3Preview[ATTR_ID.ATK] ?? 0) }} /
            {{ fmtInt(cand.stage3Preview[ATTR_ID.OVERDRIVE] ?? 0) }}
          </div>
        </div>
      </div>

      <!-- 5 Equips + Soul Breakdown -->
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5 text-[11px]">
        <div
          v-for="piece in formatSlotPieces(cand)"
          :key="piece.slot"
          class="rounded bg-white/50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 px-2 py-1 min-w-0"
        >
          <div class="text-[10px] text-slate-400 flex items-center justify-between gap-1">
            <span>{{ piece.slotLabel }}</span>
            <span class="tabular-nums">{{ piece.meta }}</span>
          </div>
          <div class="font-medium truncate text-slate-800 dark:text-slate-200" :title="piece.name">
            {{ piece.name }}
          </div>
        </div>
        <div class="rounded bg-white/50 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-800/80 px-2 py-1 min-w-0">
          <div class="text-[10px] text-slate-400 flex items-center justify-between gap-1">
            <span>灵子</span>
            <span class="tabular-nums">{{ formatSoul(cand).meta }}</span>
          </div>
          <div
            class="font-medium truncate text-cyan-700 dark:text-cyan-300"
            :title="formatSoul(cand).name"
          >
            {{ formatSoul(cand).name }}
          </div>
        </div>
      </div>

      <!-- Active Affix Summary -->
      <div v-if="formatTopAffixes(cand).length > 0" class="flex flex-wrap items-center gap-1">
        <span class="text-[10px] text-slate-400">主词条：</span>
        <n-tag
          v-for="af in formatTopAffixes(cand)"
          :key="af.id"
          size="tiny"
          :bordered="false"
          class="tabular-nums"
        >
          {{ af.name }} Lv.{{ af.level }}
        </n-tag>
      </div>
    </article>
  </div>
</template>
