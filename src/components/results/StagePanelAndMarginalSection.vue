<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NRadioButton, NRadioGroup, NTag } from 'naive-ui';
import { getAttribute } from '@/data/loader';
import {
  ATTR_ID,
  ELEMENT_TO_DMG_ATTR,
  NINE_ELEMENTS,
  type MarginalGainItem,
  type TeamResolutionResult,
} from '@/engine';

const props = defineProps<{
  teamResolution: TeamResolutionResult;
  activeActor: 'hero' | 'pet';
  marginalGains: MarginalGainItem[];
}>();

const panelMode = ref<'hero' | 'pet'>(props.activeActor);

watch(
  () => props.activeActor,
  (actor) => {
    panelMode.value = actor;
  },
);

const currentPanel = computed(() =>
  panelMode.value === 'pet' && props.teamResolution.pets.mainDps
    ? props.teamResolution.pets.mainDps
    : props.teamResolution.heroes.mainDps,
);

const statRows = computed(() => {
  const snap = currentPanel.value;
  if (!snap) return [];

  const coreKeys: Array<{ id: string; label: string; ratio: boolean }> = [
    { id: ATTR_ID.ATK, label: '攻击力', ratio: false },
    { id: ATTR_ID.DEF, label: '防御力', ratio: false },
    { id: ATTR_ID.HP, label: '生命上限', ratio: false },
    { id: ATTR_ID.OVERDRIVE, label: '超限强度', ratio: false },
    { id: ATTR_ID.BREAK_VALUE, label: '破韧值', ratio: false },
    { id: ATTR_ID.CRIT_RATE, label: '暴击率', ratio: true },
    { id: ATTR_ID.CRIT_DMG, label: '暴击伤害', ratio: true },
    { id: ATTR_ID.OVERDRIVE_CRIT_RATE, label: '超限会心率', ratio: true },
    { id: ATTR_ID.GEN_DMG_BONUS, label: '通用增伤', ratio: true },
    { id: ATTR_ID.DEF_PEN_PCT, label: '防御穿透%', ratio: true },
    { id: ATTR_ID.DEF_PEN_FLAT, label: '固定穿防', ratio: false },
  ];

  // Include active elemental damage bonuses > 0
  for (const el of NINE_ELEMENTS) {
    const id = ELEMENT_TO_DMG_ATTR[el];
    const s3 = snap.stage3Preview[id] ?? 0;
    const s2 = snap.stage2[id] ?? 0;
    if (s3 !== 0 || s2 !== 0) {
      coreKeys.push({ id, label: `${el}属性增伤`, ratio: true });
    }
  }

  return coreKeys.map((k) => {
    const isRatio = k.ratio || Boolean(getAttribute(k.id)?.ratio);
    const s1 = snap.stage1[k.id] ?? 0;
    const s2 = snap.stage2[k.id] ?? 0;
    const s3 = snap.stage3Preview[k.id] ?? 0;
    const fmt = (v: number) =>
      isRatio ? `${(v * 100).toFixed(2)}%` : Math.round(v).toLocaleString('zh-CN');
    return {
      id: k.id,
      label: k.label,
      s1: fmt(s1),
      s2: fmt(s2),
      s3: fmt(s3),
      uiWG:
        k.id === '1' || k.id === '3' || k.id === '5'
          ? snap.uiDisplay[k.id]
          : null,
    };
  });
});

const sortedGains = computed(() =>
  [...props.marginalGains].sort((a, b) => b.relativeGainPct - a.relativeGainPct),
);

const maxGainPct = computed(() => {
  const top = sortedGains.value[0]?.relativeGainPct ?? 1;
  return top > 0 ? top : 1;
});
</script>

<template>
  <div class="space-y-4">
    <!-- Three-stage Stats Table -->
    <div class="space-y-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
          三阶属性面板总览
        </span>
        <n-radio-group
          v-if="teamResolution.pets.mainDps"
          v-model:value="panelMode"
          size="small"
        >
          <n-radio-button value="hero">主 C 面板</n-radio-button>
          <n-radio-button value="pet">伴战奇波</n-radio-button>
        </n-radio-group>
      </div>

      <div class="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/80">
        <table class="w-full text-xs text-left border-collapse">
          <caption class="sr-only">主C与奇波一阶、二阶、三阶属性对比表</caption>
          <thead class="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300">
            <tr>
              <th scope="col" class="px-2.5 py-1.5 font-medium">属性</th>
              <th scope="col" class="px-2.5 py-1.5 font-medium text-right">一阶基础</th>
              <th scope="col" class="px-2.5 py-1.5 font-medium text-right">二阶面板 (白+绿)</th>
              <th scope="col" class="px-2.5 py-1.5 font-medium text-right">三阶战内预览</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-slate-200 dark:divide-slate-800 bg-white/80 dark:bg-slate-900/70">
            <tr v-for="row in statRows" :key="row.id">
              <th scope="row" class="px-2.5 py-1 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                {{ row.label }}
              </th>
              <td class="px-2.5 py-1 text-right tabular-nums text-slate-600 dark:text-slate-400">
                {{ row.s1 }}
              </td>
              <td class="px-2.5 py-1 text-right tabular-nums text-slate-900 dark:text-slate-100">
                <span>{{ row.s2 }}</span>
                <span
                  v-if="row.uiWG"
                  class="ml-1 text-[10px] text-emerald-600 dark:text-emerald-400"
                >
                  ({{ row.uiWG.white }}+{{ row.uiWG.green }})
                </span>
              </td>
              <td class="px-2.5 py-1 text-right tabular-nums font-semibold text-sky-700 dark:text-sky-300">
                {{ row.s3 }}
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Marginal Stat Gains Ranking -->
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
          词条边际收益排行（基于当前连招/目标）
        </span>
        <n-tag size="tiny" type="info">相对期望提升</n-tag>
      </div>

      <div class="space-y-1.5">
        <div
          v-for="(item, idx) in sortedGains"
          :key="item.key"
          class="rounded-lg border border-slate-200/80 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-1.5 text-xs"
        >
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5 min-w-0">
              <span
                class="inline-flex h-4 w-4 items-center justify-center rounded text-[10px] font-bold tabular-nums"
                :class="
                  idx === 0
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                "
              >
                {{ idx + 1 }}
              </span>
              <span class="font-medium text-slate-900 dark:text-slate-100">{{ item.label }}</span>
              <span class="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
                ({{ item.deltaDescription }})
              </span>
            </div>
            <div class="flex items-center gap-2 shrink-0 tabular-nums">
              <span class="text-[11px] text-slate-500 dark:text-slate-400">
                +{{ Math.round(item.absoluteGain).toLocaleString('zh-CN') }}
              </span>
              <span
                class="font-semibold"
                :class="
                  item.relativeGainPct > 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                "
              >
                +{{ item.relativeGainPct.toFixed(2) }}%
              </span>
            </div>
          </div>
          <div class="mt-1 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
            <div
              class="h-full rounded-full transition-all"
              :class="idx === 0 ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-sky-500/80 dark:bg-sky-400/80'"
              :style="{ width: `${Math.min(100, Math.max(0, (item.relativeGainPct / maxGainPct) * 100))}%` }"
            />
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
