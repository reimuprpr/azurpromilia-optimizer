<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NDrawer, NDrawerContent, NEmpty, NTag } from 'naive-ui';
import { getAffix, getEnemy, getEquip, getEquipSet, getHero, getSoul } from '@/data/loader';
import {
  ATTR_ID,
  ELEMENT_TO_DMG_ATTR,
  NINE_ELEMENTS,
  type EquipSlot,
  type HeroBuildConfig,
  type MultiplierBreakdown,
} from '@/engine';
import type { CompareSnapshot } from '@/stores/types';

const props = defineProps<{
  show: boolean;
  slotA: CompareSnapshot | null;
  slotB: CompareSnapshot | null;
}>();

const emit = defineEmits<{
  'update:show': [val: boolean];
  clearSlot: [slot: 'A' | 'B'];
  swapSlots: [];
  applySlot: [slot: 'A' | 'B'];
}>();

const EQUIP_SLOT_NAMES: Record<EquipSlot, string> = {
  1: '武器',
  2: '上装',
  3: '下装',
  4: '耳环',
  5: '戒指',
};

const bothPresent = computed(() => Boolean(props.slotA && props.slotB));

function fmtInt(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('zh-CN');
}

function fmtPct(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${(val * 100).toFixed(digits)}%`;
}

function formatSignedDelta(
  a: number | null | undefined,
  b: number | null | undefined,
  mode: 'int' | 'pct' | 'mult',
): { text: string; pctText: string; sign: 'pos' | 'neg' | 'zero' } {
  if (a === null || a === undefined || b === null || b === undefined) {
    return { text: '—', pctText: '', sign: 'zero' };
  }
  const diff = b - a;
  const sign = diff > 1e-6 ? 'pos' : diff < -1e-6 ? 'neg' : 'zero';
  const prefix = diff > 0 ? '+' : '';
  const relPct = Math.abs(a) > 1e-9 ? ((b - a) / Math.abs(a)) * 100 : null;
  const pctText = relPct !== null ? `${relPct > 0 ? '+' : ''}${relPct.toFixed(2)}%` : '';

  if (mode === 'pct') {
    return { text: `${prefix}${(diff * 100).toFixed(2)}%`, pctText, sign };
  }
  if (mode === 'mult') {
    return { text: `${prefix}${diff.toFixed(4)}`, pctText, sign };
  }
  return { text: `${prefix}${Math.round(diff).toLocaleString('zh-CN')}`, pctText, sign };
}

function deltaToneClass(sign: 'pos' | 'neg' | 'zero'): string {
  if (sign === 'pos') return 'text-emerald-600 dark:text-emerald-400';
  if (sign === 'neg') return 'text-rose-600 dark:text-rose-400';
  return 'text-slate-500 dark:text-slate-400';
}

function formatEnemySummary(snap: CompareSnapshot | null): string {
  if (!snap) return '—';
  const e = snap.enemyConfig.enemyId ? getEnemy(snap.enemyConfig.enemyId) : undefined;
  return `${e?.name ?? '自定义木桩'} Lv.${snap.enemyConfig.level}${snap.enemyConfig.isBroken ? ' [破韧]' : ''}`;
}

function formatSnapshotTitle(snap: CompareSnapshot): string {
  if (snap.label.startsWith(snap.heroName)) return snap.label;
  return `${snap.heroName} · ${snap.label}`;
}

function formatCapturedAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

function formatEquipSlotText(hero: HeroBuildConfig | undefined, slot: EquipSlot): { idKey: string; text: string } {
  const cfg = hero?.equips[slot];
  if (!cfg) return { idKey: 'none', text: '未装备' };
  const eq = getEquip(cfg.equipId);
  const star = cfg.star ?? eq?.maxStar ?? 0;
  return {
    idKey: `${cfg.equipId}:${cfg.quality}:${cfg.enhanceLevel}:${star}`,
    text: `${eq?.name ?? cfg.equipId} (${cfg.quality}阶 +${cfg.enhanceLevel}${star ? ` ★${star}` : ''})`,
  };
}

function formatSoulText(hero: HeroBuildConfig | undefined): { idKey: string; text: string } {
  const soulCfg = hero?.soul;
  if (!soulCfg) return { idKey: 'none', text: '未装备灵子' };
  const soul = getSoul(soulCfg.soulId);
  return {
    idKey: `${soulCfg.soulId}:${soulCfg.stage}:${soulCfg.level}`,
    text: `${soul?.name ?? soulCfg.soulId} (${soulCfg.stage}阶 Lv.${soulCfg.level})`,
  };
}

const equipDiffRows = computed(() => {
  const heroA = props.slotA?.teamConfig.mainDps;
  const heroB = props.slotB?.teamConfig.mainDps;
  const rows: Array<{ key: string; label: string; aText: string; bText: string; changed: boolean }> = [];

  for (const slot of [1, 2, 3, 4, 5] as const) {
    const a = formatEquipSlotText(heroA, slot);
    const b = formatEquipSlotText(heroB, slot);
    rows.push({
      key: `slot-${slot}`,
      label: EQUIP_SLOT_NAMES[slot],
      aText: a.text,
      bText: b.text,
      changed: Boolean(props.slotA && props.slotB && a.idKey !== b.idKey),
    });
  }

  const sA = formatSoulText(heroA);
  const sB = formatSoulText(heroB);
  rows.push({
    key: 'soul',
    label: '灵子',
    aText: sA.text,
    bText: sB.text,
    changed: Boolean(props.slotA && props.slotB && sA.idKey !== sB.idKey),
  });

  return rows;
});

const setDiffRows = computed(() => {
  const ids = new Set<string>([
    ...Object.keys(props.slotA?.activeSetCounts ?? {}),
    ...Object.keys(props.slotB?.activeSetCounts ?? {}),
  ]);
  return [...ids].map((setId) => {
    const aCount = props.slotA?.activeSetCounts[setId] ?? 0;
    const bCount = props.slotB?.activeSetCounts[setId] ?? 0;
    return {
      setId,
      name: getEquipSet(setId)?.name ?? `套装 ${setId}`,
      aCount,
      bCount,
      changed: Boolean(props.slotA && props.slotB && aCount !== bCount),
    };
  });
});

const affixDiffRows = computed(() => {
  const ids = new Set<string>([
    ...Object.keys(props.slotA?.activeAffixLevels ?? {}),
    ...Object.keys(props.slotB?.activeAffixLevels ?? {}),
  ]);
  return [...ids]
    .sort((a, b) => a.localeCompare(b))
    .map((affixId) => {
      const aLv = props.slotA?.activeAffixLevels[affixId] ?? 0;
      const bLv = props.slotB?.activeAffixLevels[affixId] ?? 0;
      return {
        affixId,
        name: getAffix(affixId)?.name ?? `词条 ${affixId}`,
        aLv,
        bLv,
        diff: bLv - aLv,
        changed: Boolean(props.slotA && props.slotB && aLv !== bLv),
      };
    });
});

const stagePanelRows = computed(() => {
  const stats: Array<{ id: string; label: string; ratio: boolean }> = [
    { id: ATTR_ID.ATK, label: '攻击力', ratio: false },
    { id: ATTR_ID.DEF, label: '防御力', ratio: false },
    { id: ATTR_ID.HP, label: '生命上限', ratio: false },
    { id: ATTR_ID.CRIT_RATE, label: '暴击率', ratio: true },
    { id: ATTR_ID.CRIT_DMG, label: '暴击伤害', ratio: true },
    { id: ATTR_ID.OVERDRIVE, label: '超限强度', ratio: false },
    { id: ATTR_ID.OVERDRIVE_CRIT_RATE, label: '超限会心率', ratio: true },
    { id: ATTR_ID.GEN_DMG_BONUS, label: '通用增伤', ratio: true },
    { id: ATTR_ID.DEF_PEN_PCT, label: '防御穿透%', ratio: true },
    { id: ATTR_ID.BREAK_VALUE, label: '破韧值', ratio: false },
  ];

  // Add active element damage bonuses
  const heroElems = new Set<string>([
    ...(props.slotA ? getHero(props.slotA.heroId)?.elementNames ?? [] : []),
    ...(props.slotB ? getHero(props.slotB.heroId)?.elementNames ?? [] : []),
  ]);
  for (const el of NINE_ELEMENTS) {
    const id = ELEMENT_TO_DMG_ATTR[el];
    const a3 = props.slotA?.panel.stage3Preview[id] ?? 0;
    const b3 = props.slotB?.panel.stage3Preview[id] ?? 0;
    if (heroElems.has(el) || a3 !== 0 || b3 !== 0) {
      stats.push({ id, label: `${el}属性增伤`, ratio: true });
    }
  }

  return stats.map((st) => {
    const a1 = props.slotA?.panel.stage1[st.id] ?? null;
    const b1 = props.slotB?.panel.stage1[st.id] ?? null;
    const a2 = props.slotA?.panel.stage2[st.id] ?? null;
    const b2 = props.slotB?.panel.stage2[st.id] ?? null;
    const a3 = props.slotA?.panel.stage3Preview[st.id] ?? null;
    const b3 = props.slotB?.panel.stage3Preview[st.id] ?? null;

    const fmt = (v: number | null) => (st.ratio ? fmtPct(v) : fmtInt(v));
    const d1 = formatSignedDelta(a1, b1, st.ratio ? 'pct' : 'int');
    const d2 = formatSignedDelta(a2, b2, st.ratio ? 'pct' : 'int');
    const d3 = formatSignedDelta(a3, b3, st.ratio ? 'pct' : 'int');

    return {
      id: st.id,
      label: st.label,
      a1: fmt(a1),
      b1: fmt(b1),
      d1,
      a2: fmt(a2),
      b2: fmt(b2),
      d2,
      a3: fmt(a3),
      b3: fmt(b3),
      d3,
    };
  });
});

const multiplierCompareRows = computed(() => {
  const bA: MultiplierBreakdown | undefined = props.slotA?.selectedSkillResult?.breakdown;
  const bB: MultiplierBreakdown | undefined = props.slotB?.selectedSkillResult?.breakdown;
  if (!bA && !bB) return [];

  const defs: Array<{
    key: string;
    label: string;
    getVal: (b: MultiplierBreakdown) => number;
    mode: 'int' | 'mult';
  }> = [
    { key: 'baseDmg', label: '基础伤害', getVal: (b) => b.baseDmg, mode: 'int' },
    { key: 'defZone', label: '防御区', getVal: (b) => b.defZone, mode: 'mult' },
    { key: 'elemZone', label: '属性增抗区', getVal: (b) => b.elemZone, mode: 'mult' },
    { key: 'genZone', label: '通用增伤区', getVal: (b) => b.genZone, mode: 'mult' },
    { key: 'masteryZone', label: '精通区', getVal: (b) => b.masteryZone, mode: 'mult' },
    { key: 'partMult', label: '部位倍率', getVal: (b) => b.partMult, mode: 'mult' },
    { key: 'critZoneExpected', label: '暴击期望区', getVal: (b) => b.critZoneExpected, mode: 'mult' },
    { key: 'lvSuppress', label: '等级压制', getVal: (b) => b.lvSuppress, mode: 'mult' },
    { key: 'counterZone', label: '属性克制', getVal: (b) => b.counterZone, mode: 'mult' },
    { key: 'specialIndepMult', label: '独立乘区', getVal: (b) => b.specialIndepMult, mode: 'mult' },
    { key: 'baseBreakZone', label: '基础破韧易伤', getVal: (b) => b.baseBreakZone, mode: 'mult' },
    { key: 'nonOdBreakZone', label: '非超限破韧易伤', getVal: (b) => b.nonOdBreakZone, mode: 'mult' },
  ];

  return defs.map((d) => {
    const valA = bA ? d.getVal(bA) : null;
    const valB = bB ? d.getVal(bB) : null;
    const delta = formatSignedDelta(valA, valB, d.mode);
    return {
      key: d.key,
      label: d.label,
      aText: valA === null ? '—' : d.mode === 'int' ? fmtInt(valA) : `×${valA.toFixed(4)}`,
      bText: valB === null ? '—' : d.mode === 'int' ? fmtInt(valB) : `×${valB.toFixed(4)}`,
      delta,
    };
  });
});

const damageCompareCards = computed(() => {
  const sA = props.slotA?.selectedSkillResult;
  const sB = props.slotB?.selectedSkillResult;
  const cA = props.slotA?.comboResult;
  const cB = props.slotB?.comboResult;

  return {
    skill: [
      { label: '单招期望', a: sA?.expected ?? null, b: sB?.expected ?? null },
      { label: '单招暴击', a: sA?.crit ?? null, b: sB?.crit ?? null },
      { label: '单招不暴', a: sA?.nonCrit ?? null, b: sB?.nonCrit ?? null },
    ].map((r) => ({ ...r, delta: formatSignedDelta(r.a, r.b, 'int') })),
    combo: [
      { label: '连招总期望', a: cA?.totalExpected ?? null, b: cB?.totalExpected ?? null },
      { label: '连招总暴击', a: cA?.totalCrit ?? null, b: cB?.totalCrit ?? null },
      { label: '连招总不暴', a: cA?.totalNonCrit ?? null, b: cB?.totalNonCrit ?? null },
    ].map((r) => ({ ...r, delta: formatSignedDelta(r.a, r.b, 'int') })),
  };
});
</script>

<template>
  <n-drawer
    :show="show"
    width="min(92vw, 960px)"
    placement="right"
    @update:show="(v) => emit('update:show', v)"
  >
    <n-drawer-content closable>
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-2 pr-6">
          <div class="flex items-center gap-2">
            <span class="text-sm font-semibold text-slate-900 dark:text-slate-100">
              双配装并行收益对比（方案 A vs 方案 B）
            </span>
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            <n-button
              size="tiny"
              secondary
              :disabled="!slotA && !slotB"
              @click="emit('swapSlots')"
            >
              交换 A/B
            </n-button>
            <n-button
              size="tiny"
              secondary
              type="info"
              :disabled="!slotA"
              @click="emit('applySlot', 'A')"
            >
              一键应用 A
            </n-button>
            <n-button
              size="tiny"
              secondary
              type="warning"
              :disabled="!slotB"
              @click="emit('applySlot', 'B')"
            >
              一键应用 B
            </n-button>
            <n-button
              size="tiny"
              quaternary
              type="error"
              :disabled="!slotA"
              @click="emit('clearSlot', 'A')"
            >
              清空 A
            </n-button>
            <n-button
              size="tiny"
              quaternary
              type="error"
              :disabled="!slotB"
              @click="emit('clearSlot', 'B')"
            >
              清空 B
            </n-button>
          </div>
        </div>
      </template>

      <div v-if="!slotA && !slotB" class="py-12">
        <n-empty
          description="对比槽 A 与 B 均为空。请在计算结果面板或毕业优化器中点击「存为对比 A」与「存为对比 B」存入配装快照。"
        />
      </div>

      <div v-else class="space-y-4 text-xs">
        <!-- Slot Header Cards -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            class="rounded-xl border p-3"
            :class="
              slotA
                ? 'border-sky-400/70 bg-sky-50/50 dark:border-sky-700/70 dark:bg-sky-950/25'
                : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-900/40'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <n-tag size="small" type="info">方案 A</n-tag>
              <span v-if="slotA" class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {{ formatCapturedAt(slotA.capturedAt) }}
              </span>
            </div>
            <template v-if="slotA">
              <div class="mt-1.5 font-semibold text-sm text-slate-900 dark:text-slate-100">
                {{ formatSnapshotTitle(slotA) }}
              </div>
              <div class="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                选中技能：{{ slotA.selectedSkillName }} · 目标：{{ formatEnemySummary(slotA) }}
              </div>
            </template>
            <div v-else class="mt-2 text-slate-500 dark:text-slate-400">
              尚未存入方案 A — 请在结果栏或优化器点击「存为对比 A」。
            </div>
          </div>

          <div
            class="rounded-xl border p-3"
            :class="
              slotB
                ? 'border-amber-400/70 bg-amber-50/50 dark:border-amber-700/70 dark:bg-amber-950/25'
                : 'border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-900/40'
            "
          >
            <div class="flex items-center justify-between gap-2">
              <n-tag size="small" type="warning">方案 B</n-tag>
              <span v-if="slotB" class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {{ formatCapturedAt(slotB.capturedAt) }}
              </span>
            </div>
            <template v-if="slotB">
              <div class="mt-1.5 font-semibold text-sm text-slate-900 dark:text-slate-100">
                {{ formatSnapshotTitle(slotB) }}
              </div>
              <div class="mt-1 text-[11px] text-slate-600 dark:text-slate-400">
                选中技能：{{ slotB.selectedSkillName }} · 目标：{{ formatEnemySummary(slotB) }}
              </div>
            </template>
            <div v-else class="mt-2 text-slate-500 dark:text-slate-400">
              尚未存入方案 B — 请在结果栏或优化器点击「存为对比 B」。
            </div>
          </div>
        </div>

        <!-- 1. Core Damage Comparison -->
        <section class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-2.5">
          <div class="flex items-center justify-between gap-2">
            <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
              核心伤害对比（B 相对 A 变化）
            </h3>
            <span v-if="!bothPresent" class="text-[11px] text-slate-500 dark:text-slate-400">
              存入两套方案后自动计算差值百分比
            </span>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
              <table class="w-full text-xs text-left border-collapse">
                <caption class="sr-only">单招伤害对比</caption>
                <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
                  <tr>
                    <th scope="col" class="px-2.5 py-1.5 font-medium">单招指标</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 A</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 B</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">B − A</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                  <tr v-for="row in damageCompareCards.skill" :key="row.label">
                    <th scope="row" class="px-2.5 py-1.5 font-medium text-slate-800 dark:text-slate-200">{{ row.label }}</th>
                    <td class="px-2.5 py-1.5 text-right tabular-nums">{{ fmtInt(row.a) }}</td>
                    <td class="px-2.5 py-1.5 text-right tabular-nums">{{ fmtInt(row.b) }}</td>
                    <td class="px-2.5 py-1.5 text-right tabular-nums font-semibold" :class="deltaToneClass(row.delta.sign)">
                      {{ row.delta.text }}
                      <span v-if="row.delta.pctText" class="ml-1 text-[11px]">({{ row.delta.pctText }})</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
              <table class="w-full text-xs text-left border-collapse">
                <caption class="sr-only">连招总伤对比</caption>
                <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
                  <tr>
                    <th scope="col" class="px-2.5 py-1.5 font-medium">连招指标</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 A</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 B</th>
                    <th scope="col" class="px-2.5 py-1.5 font-medium text-right">B − A</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                  <tr v-for="row in damageCompareCards.combo" :key="row.label">
                    <th scope="row" class="px-2.5 py-1.5 font-medium text-slate-800 dark:text-slate-200">{{ row.label }}</th>
                    <td class="px-2.5 py-1.5 text-right tabular-nums">{{ fmtInt(row.a) }}</td>
                    <td class="px-2.5 py-1.5 text-right tabular-nums">{{ fmtInt(row.b) }}</td>
                    <td class="px-2.5 py-1.5 text-right tabular-nums font-semibold" :class="deltaToneClass(row.delta.sign)">
                      {{ row.delta.text }}
                      <span v-if="row.delta.pctText" class="ml-1 text-[11px]">({{ row.delta.pctText }})</span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <!-- 2. Equipment, Soul, Set Counts & Affixes Diff -->
        <section class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-2.5">
          <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
            装备、灵子与词条差异
          </h3>

          <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
            <table class="w-full text-xs text-left border-collapse">
              <caption class="sr-only">装备与灵子槽位差异表</caption>
              <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
                <tr>
                  <th scope="col" class="px-2.5 py-1.5 font-medium w-20">槽位</th>
                  <th scope="col" class="px-2.5 py-1.5 font-medium">方案 A</th>
                  <th scope="col" class="px-2.5 py-1.5 font-medium">方案 B</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                <tr
                  v-for="r in equipDiffRows"
                  :key="r.key"
                  :class="r.changed ? 'bg-amber-50/70 dark:bg-amber-950/25' : ''"
                >
                  <th scope="row" class="px-2.5 py-1.5 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {{ r.label }}
                    <n-tag v-if="r.changed" size="tiny" type="warning" class="ml-1">变更</n-tag>
                  </th>
                  <td class="px-2.5 py-1.5 text-slate-700 dark:text-slate-300">{{ r.aText }}</td>
                  <td class="px-2.5 py-1.5 font-medium text-slate-900 dark:text-slate-100">{{ r.bText }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <!-- Active Sets & Affixes -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div class="rounded-lg border border-slate-200 dark:border-slate-700/80 p-2 space-y-1">
              <div class="font-medium text-slate-800 dark:text-slate-200">激活套装件数</div>
              <div v-if="setDiffRows.length === 0" class="text-slate-500 dark:text-slate-400">无套装部件</div>
              <div
                v-for="s in setDiffRows"
                :key="s.setId"
                class="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 tabular-nums"
                :class="s.changed ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
              >
                <span class="text-slate-800 dark:text-slate-200">{{ s.name }}</span>
                <span>
                  <span class="text-slate-600 dark:text-slate-400">{{ s.aCount }}件</span>
                  <span class="mx-1 text-slate-400">→</span>
                  <strong class="text-slate-900 dark:text-slate-100">{{ s.bCount }}件</strong>
                </span>
              </div>
            </div>

            <div class="rounded-lg border border-slate-200 dark:border-slate-700/80 p-2 space-y-1">
              <div class="font-medium text-slate-800 dark:text-slate-200">词条总等级变化</div>
              <div v-if="affixDiffRows.length === 0" class="text-slate-500 dark:text-slate-400">无装备词条</div>
              <div class="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                <div
                  v-for="af in affixDiffRows"
                  :key="af.affixId"
                  class="flex items-center justify-between gap-2 rounded px-1.5 py-0.5 tabular-nums"
                  :class="af.changed ? 'bg-amber-50 dark:bg-amber-950/30' : ''"
                >
                  <span class="text-slate-800 dark:text-slate-200">{{ af.name }}</span>
                  <span>
                    <span class="text-slate-600 dark:text-slate-400">Lv.{{ af.aLv }}</span>
                    <span class="mx-1 text-slate-400">→</span>
                    <strong class="text-slate-900 dark:text-slate-100">Lv.{{ af.bLv }}</strong>
                    <span
                      v-if="af.changed"
                      class="ml-1 text-[11px] font-semibold"
                      :class="af.diff > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'"
                    >
                      ({{ af.diff > 0 ? `+${af.diff}` : af.diff }})
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <!-- 3. Three-Stage Attribute Deltas -->
        <section class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-2">
          <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
            三阶面板差值表（二阶局外 &amp; 三阶战内）
          </h3>
          <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
            <table class="w-full text-xs text-left border-collapse">
              <caption class="sr-only">三阶面板差值对比表</caption>
              <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
                <tr>
                  <th scope="col" class="px-2 py-1.5 font-medium">属性</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">一阶 (A→B)</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">二阶 A</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">二阶 B</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">二阶 Δ</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">三阶 A</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">三阶 B</th>
                  <th scope="col" class="px-2 py-1.5 font-medium text-right">三阶 Δ</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                <tr v-for="row in stagePanelRows" :key="row.id">
                  <th scope="row" class="px-2 py-1 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                    {{ row.label }}
                  </th>
                  <td class="px-2 py-1 text-right tabular-nums text-[11px] text-slate-600 dark:text-slate-400">
                    {{ row.a1 }} → {{ row.b1 }}
                  </td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ row.a2 }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ row.b2 }}</td>
                  <td class="px-2 py-1 text-right tabular-nums font-semibold" :class="deltaToneClass(row.d2.sign)">
                    {{ row.d2.text }}
                  </td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ row.a3 }}</td>
                  <td class="px-2 py-1 text-right tabular-nums">{{ row.b3 }}</td>
                  <td class="px-2 py-1 text-right tabular-nums font-semibold" :class="deltaToneClass(row.d3.sign)">
                    {{ row.d3.text }}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- 4. Multiplier Zone Comparison -->
        <section
          v-if="multiplierCompareRows.length > 0"
          class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 p-3 space-y-2"
        >
          <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
            单招乘区系数变化表
          </h3>
          <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
            <table class="w-full text-xs text-left border-collapse">
              <caption class="sr-only">乘区系数变化对比表</caption>
              <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
                <tr>
                  <th scope="col" class="px-2.5 py-1.5 font-medium">乘区</th>
                  <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 A</th>
                  <th scope="col" class="px-2.5 py-1.5 font-medium text-right">方案 B</th>
                  <th scope="col" class="px-2.5 py-1.5 font-medium text-right">系数变化 (相对%)</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-slate-200 dark:divide-slate-800">
                <tr v-for="m in multiplierCompareRows" :key="m.key">
                  <th scope="row" class="px-2.5 py-1 font-medium text-slate-800 dark:text-slate-200">{{ m.label }}</th>
                  <td class="px-2.5 py-1 text-right tabular-nums">{{ m.aText }}</td>
                  <td class="px-2.5 py-1 text-right tabular-nums">{{ m.bText }}</td>
                  <td class="px-2.5 py-1 text-right tabular-nums font-semibold" :class="deltaToneClass(m.delta.sign)">
                    {{ m.delta.text }}
                    <span v-if="m.delta.pctText" class="ml-1 text-[11px]">({{ m.delta.pctText }})</span>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>
