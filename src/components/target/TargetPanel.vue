<script setup lang="ts">
import { computed, h, ref } from 'vue';
import { getActivePinia } from 'pinia';
import {
  NButton,
  NCollapse,
  NCollapseItem,
  NInputNumber,
  NSelect,
  NSlider,
  NSwitch,
  NTag,
  type SelectOption,
} from 'naive-ui';
import { dataset, getEnemy, getEnemyStatsAtLevel, getHero } from '@/data/loader';
import {
  ALL_ELEMENTS,
  DEF_BASE_CONST,
  DEF_LEVEL_COEFF,
  ELEMENT_TO_RES_ATTR,
  NINE_ELEMENTS,
  computeCounterZone,
  resolveHeroElements,
  resolveStage3Attribute,
  type ElementName,
  type EnemyConfig,
  type TeamResolutionResult,
} from '@/engine';
import { useCalculatorStore } from '@/stores/calculatorStore';

const props = defineProps<{
  enemyConfig: EnemyConfig;
  teamResolution?: TeamResolutionResult;
  mainDpsHeroId?: string;
}>();

const emit = defineEmits<{
  'update:enemyConfig': [val: EnemyConfig];
}>();

const ELEM_TAG_TYPES: Record<ElementName, 'default' | 'error' | 'info' | 'success' | 'warning'> = {
  无: 'default',
  火: 'error',
  水: 'info',
  冰: 'info',
  风: 'success',
  木: 'success',
  地: 'warning',
  雷: 'warning',
  光: 'warning',
  暗: 'default',
};

const categoryFilter = ref<'ALL' | '普通' | '精英' | 'Boss'>('ALL');

const selectedEnemy = computed(() =>
  props.enemyConfig.enemyId ? getEnemy(props.enemyConfig.enemyId) : undefined,
);

const enemySelectOptions = computed(() => {
  return dataset.enemies
    .filter((e) => categoryFilter.value === 'ALL' || e.category === categoryFilter.value)
    .map((e) => ({
      label: `${e.name} [${e.category}] (${e.elementNames.join('/') || '无属性'})`,
      value: e.id,
      name: e.name,
      category: e.category,
      elements: e.elementNames as ElementName[],
    }));
});

function renderEnemyOptionLabel(option: SelectOption) {
  const name = String(option.name ?? option.label ?? '');
  const category = String(option.category ?? '');
  const elements = (option.elements as ElementName[] | undefined) ?? [];
  return h('div', { class: 'flex items-center justify-between gap-2 w-full py-0.5' }, [
    h('div', { class: 'flex items-center gap-1.5 min-w-0' }, [
      h(
        NTag,
        {
          size: 'tiny',
          type: category === 'Boss' ? 'error' : category === '精英' ? 'warning' : 'default',
        },
        { default: () => category },
      ),
      h('span', { class: 'truncate text-xs font-medium' }, name),
    ]),
    h(
      'div',
      { class: 'flex items-center gap-1 shrink-0' },
      elements.map((el) =>
        h(
          NTag,
          { size: 'tiny', type: ELEM_TAG_TYPES[el] ?? 'default', round: true },
          { default: () => el },
        ),
      ),
    ),
  ]);
}

const lvStat = computed(() =>
  props.enemyConfig.enemyId
    ? getEnemyStatsAtLevel(props.enemyConfig.enemyId, props.enemyConfig.level)
    : undefined,
);

const effectiveElements = computed<ElementName[]>(() => {
  if (props.enemyConfig.elementsOverride && props.enemyConfig.elementsOverride.length > 0) {
    return props.enemyConfig.elementsOverride;
  }
  return (selectedEnemy.value?.elementNames as ElementName[] | undefined) ?? [];
});

const effectiveBaseDef = computed(() => {
  if (props.enemyConfig.defOverride !== undefined) return props.enemyConfig.defOverride;
  if (lvStat.value) return lvStat.value.defense;
  return DEF_BASE_CONST + DEF_LEVEL_COEFF * props.enemyConfig.level;
});

const effectivePoise = computed(() => {
  if (props.enemyConfig.maxPoiseOverride !== undefined) return props.enemyConfig.maxPoiseOverride;
  return lvStat.value?.weaknessPoint ?? 10000;
});

const enemyResSnapshot = computed(() => {
  const res: Record<string, number> = {};
  const pool = props.teamResolution?.enemyPool;
  for (const el of ALL_ELEMENTS) {
    const base = props.enemyConfig.elementResOverrides?.[el] ?? 0;
    res[el] = pool
      ? resolveStage3Attribute(ELEMENT_TO_RES_ATTR[el], base, pool, [])
      : base;
  }
  return res;
});

const calcStore = getActivePinia() ? useCalculatorStore() : null;

const mainDpsHeroIdResolved = computed(
  () => props.mainDpsHeroId ?? calcStore?.teamConfig.mainDps.heroId ?? null,
);

const mainDpsHeroName = computed(() =>
  mainDpsHeroIdResolved.value ? (getHero(mainDpsHeroIdResolved.value)?.name ?? '') : '',
);

const mainDpsCounterRows = computed(() => {
  const heroId = mainDpsHeroIdResolved.value;
  if (!heroId) return [];
  const elems: ElementName[] = [];
  for (const el of resolveHeroElements(heroId)) {
    if (el !== '无' && !elems.includes(el)) elems.push(el);
  }
  const selectedGroups = calcStore?.selectedSkillItem?.result.perGroupResults ?? [];
  for (const g of selectedGroups) {
    if (g.element !== '无' && !elems.includes(g.element)) elems.push(g.element);
  }
  return elems.map((el) => {
    const { counterCoeff, counterZone } = computeCounterZone(el, effectiveElements.value);
    return {
      element: el,
      counterCoeff,
      counterZone,
    };
  });
});

const hasMixedCounterZones = computed(() => {
  if (mainDpsCounterRows.value.length <= 1) return false;
  const first = mainDpsCounterRows.value[0].counterZone;
  return mainDpsCounterRows.value.some((r) => Math.abs(r.counterZone - first) > 0.001);
});

const isNeutralDummy = computed(
  () => props.enemyConfig.enemyId === null && effectiveElements.value.length === 0,
);

function switchToNeutralDummy() {
  patchEnemy({
    enemyId: null,
    elementsOverride: undefined,
  });
}

const presetOptions = computed(() => {
  const presets = selectedEnemy.value?.presets ?? [];
  return presets.map((p) => ({
    label: `${p.label} (Lv.${p.level})`,
    value: p.level,
  }));
});

function patchEnemy(patch: Partial<EnemyConfig>) {
  emit('update:enemyConfig', {
    ...props.enemyConfig,
    ...patch,
  });
}

function setElemResPct(el: ElementName, pct: number | null) {
  const next = { ...(props.enemyConfig.elementResOverrides ?? {}) };
  if (pct === null || pct === 0) {
    delete next[el];
  } else {
    next[el] = pct / 100;
  }
  patchEnemy({ elementResOverrides: next });
}

function clearAdvancedOverrides() {
  patchEnemy({
    defOverride: undefined,
    elementsOverride: undefined,
    elementResOverrides: undefined,
    genericDmgRedOverride: undefined,
    critResOverride: undefined,
    critDmgRedOverride: undefined,
    baseBreakVulnBonus: undefined,
    nonOdBreakVuln: undefined,
    maxPoiseOverride: undefined,
    genericBreakRecvEffOverride: undefined,
    elemBreakRecvEffOverrides: undefined,
  });
}

const activeOverrideCount = computed(() => {
  let count = 0;
  if (props.enemyConfig.defOverride !== undefined) count++;
  if (props.enemyConfig.elementsOverride?.length) count++;
  if (props.enemyConfig.genericDmgRedOverride) count++;
  if (props.enemyConfig.critResOverride) count++;
  if (props.enemyConfig.critDmgRedOverride) count++;
  if (props.enemyConfig.baseBreakVulnBonus) count++;
  if (props.enemyConfig.nonOdBreakVuln) count++;
  if (props.enemyConfig.maxPoiseOverride !== undefined) count++;
  count += Object.keys(props.enemyConfig.elementResOverrides ?? {}).length;
  return count;
});
</script>

<template>
  <section
    aria-label="目标敌人与环境配置"
    class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-3 shadow-sm space-y-3"
  >
    <!-- Header + Category filter -->
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
        目标敌人与环境（390 图鉴）
      </h2>
      <div class="inline-flex rounded-md border border-slate-200 dark:border-slate-700 overflow-hidden text-[11px]">
        <button
          v-for="cat in (['ALL', '普通', '精英', 'Boss'] as const)"
          :key="cat"
          type="button"
          class="px-2 py-0.5 transition-colors cursor-pointer"
          :class="
            categoryFilter === cat
              ? 'bg-sky-600 text-white dark:bg-sky-500'
              : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
          "
          @click="categoryFilter = cat"
        >
          {{ cat === 'ALL' ? '全部' : cat }}
        </button>
      </div>
    </div>

    <!-- Searchable 390 Enemy Selector -->
    <div class="space-y-1.5">
      <n-select
        size="small"
        filterable
        clearable
        placeholder="搜索 390 种敌人（支持名称/属性搜索，清空为自定义木桩）..."
        :value="enemyConfig.enemyId"
        :options="enemySelectOptions"
        :render-label="renderEnemyOptionLabel"
        aria-label="选择目标敌人"
        @update:value="(v) => patchEnemy({ enemyId: v ?? null })"
      />

      <!-- Live Enemy Card -->
      <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/80 dark:bg-slate-800/50 p-2.5 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">
              {{ selectedEnemy?.name ?? '自定义木桩敌人' }}
            </span>
            <n-tag
              v-if="selectedEnemy"
              size="tiny"
              :type="selectedEnemy.category === 'Boss' ? 'error' : selectedEnemy.category === '精英' ? 'warning' : 'default'"
            >
              {{ selectedEnemy.category }}
            </n-tag>
            <n-tag
              v-for="el in effectiveElements"
              :key="el"
              size="tiny"
              :type="ELEM_TAG_TYPES[el] ?? 'default'"
              round
            >
              {{ el }}
            </n-tag>
            <span v-if="effectiveElements.length === 0" class="text-[11px] text-slate-500 dark:text-slate-400">
              无属性
            </span>
          </div>

          <div class="flex flex-wrap items-center gap-1.5">
            <n-button
              v-if="!isNeutralDummy"
              size="tiny"
              secondary
              type="info"
              aria-label="切换无属性木桩"
              @click="switchToNeutralDummy"
            >
              切换无属性木桩
            </n-button>
            <n-select
              v-if="presetOptions.length > 0"
              size="tiny"
              class="w-44"
              placeholder="快速套用世界等级"
              :options="presetOptions"
              @update:value="(lv) => lv && patchEnemy({ level: Number(lv) })"
            />
          </div>
        </div>

        <!-- Elemental Counter Preview vs Main DPS -->
        <div
          v-if="mainDpsCounterRows.length > 0"
          class="flex flex-wrap items-center gap-1.5 rounded-md border px-2 py-1 text-[11px]"
          :class="
            hasMixedCounterZones
              ? 'border-amber-300/80 bg-amber-50/70 dark:border-amber-700/70 dark:bg-amber-950/30'
              : 'border-slate-200/80 bg-white/70 dark:border-slate-700/70 dark:bg-slate-900/50'
          "
        >
          <span class="text-slate-600 dark:text-slate-400">
            {{
              effectiveElements.length > 0
                ? `对${effectiveElements.join('/')}克制（${mainDpsHeroName || '主C'}）：`
                : `无属性木桩（${mainDpsHeroName || '主C'}）：`
            }}
          </span>
          <span
            v-for="row in mainDpsCounterRows"
            :key="row.element"
            class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium tabular-nums border"
            :class="
              row.counterCoeff > 0
                ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700/80 dark:bg-emerald-950/60 dark:text-emerald-300'
                : row.counterCoeff < 0
                  ? 'border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700/80 dark:bg-rose-950/60 dark:text-rose-300'
                  : 'border-slate-200 bg-slate-100/80 text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'
            "
          >
            <span>{{ row.element }}</span>
            <span>
              {{
                row.counterCoeff > 0
                  ? `+${Math.round(row.counterCoeff * 100)}% 顺克`
                  : row.counterCoeff < 0
                    ? `${Math.round(row.counterCoeff * 100)}% 逆克`
                    : '中性'
              }}
            </span>
          </span>
          <span
            v-if="hasMixedCounterZones"
            class="text-[10px] text-amber-800 dark:text-amber-300"
          >
            （同倍率不同属性命中将因克制区产生差值）
          </span>
        </div>

        <!-- Level slider + input -->
        <div class="flex items-center gap-3">
          <span class="text-xs text-slate-600 dark:text-slate-400 shrink-0">敌人等级</span>
          <n-slider
            class="flex-1"
            :min="1"
            :max="110"
            :step="1"
            :value="enemyConfig.level"
            @update:value="(v) => patchEnemy({ level: v })"
          />
          <n-input-number
            size="tiny"
            class="w-20"
            :min="1"
            :max="110"
            :value="enemyConfig.level"
            aria-label="敌人等级"
            @update:value="(v) => v !== null && patchEnemy({ level: v })"
          />
        </div>

        <!-- Interpolated Lv Stats Grid -->
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-xs">
          <div class="rounded bg-white/80 dark:bg-slate-900/70 px-2 py-1 border border-slate-200/70 dark:border-slate-700/60">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">生命上限</div>
            <div class="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {{ lvStat ? Math.round(lvStat.hp).toLocaleString('zh-CN') : '—' }}
            </div>
          </div>
          <div class="rounded bg-white/80 dark:bg-slate-900/70 px-2 py-1 border border-slate-200/70 dark:border-slate-700/60">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">
              防御力{{ enemyConfig.defOverride !== undefined ? '(已覆写)' : '' }}
            </div>
            <div class="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {{ Math.round(effectiveBaseDef).toLocaleString('zh-CN') }}
            </div>
          </div>
          <div class="rounded bg-white/80 dark:bg-slate-900/70 px-2 py-1 border border-slate-200/70 dark:border-slate-700/60">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">韧性/架势上限</div>
            <div class="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {{ Math.round(effectivePoise).toLocaleString('zh-CN') }}
            </div>
          </div>
          <div class="rounded bg-white/80 dark:bg-slate-900/70 px-2 py-1 border border-slate-200/70 dark:border-slate-700/60">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">攻击力</div>
            <div class="font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {{ lvStat ? Math.round(lvStat.attack).toLocaleString('zh-CN') : '—' }}
            </div>
          </div>
        </div>

        <!-- Active Elemental Resistance Summary -->
        <div class="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
          <span>{{ teamResolution ? '当前含Buff抗性：' : '基础元素抗性：' }}</span>
          <span
            v-for="el in NINE_ELEMENTS"
            :key="el"
            class="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 border border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/60 tabular-nums"
          >
            <span>{{ el }}</span>
            <strong
              :class="
                enemyResSnapshot[el] < 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : enemyResSnapshot[el] > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-700 dark:text-slate-300'
              "
            >
              {{ (enemyResSnapshot[el] * 100).toFixed(1) }}%
            </strong>
          </span>
        </div>
      </div>
    </div>

    <!-- Combat Condition Switches & Inputs -->
    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
      <!-- Broken State -->
      <div class="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2">
        <div>
          <div class="font-medium text-slate-900 dark:text-slate-100">破韧态（架势击破）</div>
          <div class="text-[11px] text-slate-500 dark:text-slate-400">开启触发 +50% 基础破韧易伤</div>
        </div>
        <n-switch
          :value="enemyConfig.isBroken"
          aria-label="破韧态开关"
          @update:value="(v) => patchEnemy({ isBroken: v })"
        />
      </div>

      <!-- Level Suppression -->
      <div class="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2">
        <div>
          <div class="font-medium text-slate-900 dark:text-slate-100">等级压制（0.96^ΔLv）</div>
          <div class="text-[11px] text-slate-500 dark:text-slate-400">默认副本关闭 / 大世界开启</div>
        </div>
        <n-switch
          :value="enemyConfig.levelSuppressionEnabled"
          aria-label="等级压制开关"
          @update:value="(v) => patchEnemy({ levelSuppressionEnabled: v })"
        />
      </div>

      <!-- Body Part Multiplier -->
      <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="font-medium text-slate-900 dark:text-slate-100">部位倍率</span>
          <n-input-number
            size="tiny"
            class="w-24"
            :min="0"
            :max="5"
            :step="0.1"
            :value="enemyConfig.partMultiplier"
            aria-label="部位倍率"
            @update:value="(v) => v !== null && patchEnemy({ partMultiplier: v })"
          />
        </div>
        <div class="flex flex-wrap gap-1">
          <button
            v-for="preset in [
              { label: '1.0 常规', val: 1.0 },
              { label: '1.1 弱点', val: 1.1 },
              { label: '0.9 减伤', val: 0.9 },
            ]"
            :key="preset.val"
            type="button"
            class="rounded px-2 py-0.5 text-[11px] border transition-colors cursor-pointer tabular-nums"
            :class="
              Math.abs(enemyConfig.partMultiplier - preset.val) < 0.001
                ? 'border-sky-500 bg-sky-600 text-white dark:bg-sky-500'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
            "
            @click="patchEnemy({ partMultiplier: preset.val })"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>

      <!-- World Conflict & Shield -->
      <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2 space-y-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">大世界冲突修正</span>
          <div class="inline-flex shrink-0 rounded border border-slate-300 dark:border-slate-600 overflow-hidden text-[11px]">
            <button
              type="button"
              class="px-2 py-0.5 tabular-nums whitespace-nowrap cursor-pointer"
              :class="
                enemyConfig.worldConflictModifier === 1.0
                  ? 'bg-sky-600 text-white'
                  : 'bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-300'
              "
              @click="patchEnemy({ worldConflictModifier: 1.0 })"
            >
              1.0 正常
            </button>
            <button
              type="button"
              class="px-2 py-0.5 tabular-nums whitespace-nowrap cursor-pointer"
              :class="
                enemyConfig.worldConflictModifier < 1.0
                  ? 'bg-amber-600 text-white'
                  : 'bg-white text-slate-700 dark:bg-slate-900 dark:text-slate-300'
              "
              @click="patchEnemy({ worldConflictModifier: 0.2 })"
            >
              0.2 冲突
            </button>
          </div>
        </div>
        <div class="flex items-center justify-between gap-2">
          <span class="text-slate-700 dark:text-slate-300">敌人护盾值</span>
          <n-input-number
            size="tiny"
            class="w-28"
            :min="0"
            :step="1000"
            :value="enemyConfig.shield"
            aria-label="敌人护盾值"
            @update:value="(v) => v !== null && patchEnemy({ shield: v })"
          />
        </div>
      </div>
    </div>

    <!-- Advanced Overrides Collapse -->
    <n-collapse>
      <n-collapse-item name="advanced">
        <template #header>
          <div class="flex items-center gap-2 text-xs">
            <span class="font-medium text-slate-800 dark:text-slate-200">
              动态元素抗性 / 减伤 / 抗暴 / 覆盖输入
            </span>
            <n-tag v-if="activeOverrideCount > 0" size="tiny" type="warning" round class="tabular-nums">
              已覆写 {{ activeOverrideCount }}
            </n-tag>
          </div>
        </template>

        <div class="space-y-3 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-500 dark:text-slate-400">
              以下覆盖值在未填写时使用图鉴默认（0% 抗性 / 自动等级防御）
            </span>
            <n-button size="tiny" quaternary @click="clearAdvancedOverrides">清空覆盖</n-button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">通用减伤 (%)</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :min="-100"
                :max="95"
                :step="5"
                :value="enemyConfig.genericDmgRedOverride !== undefined ? Number((enemyConfig.genericDmgRedOverride * 100).toFixed(2)) : null"
                placeholder="0"
                @update:value="(v) => patchEnemy({ genericDmgRedOverride: v === null ? undefined : v / 100 })"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">抗暴率 (%)</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :min="-100"
                :max="95"
                :step="5"
                :value="enemyConfig.critResOverride !== undefined ? Number((enemyConfig.critResOverride * 100).toFixed(2)) : null"
                placeholder="0"
                @update:value="(v) => patchEnemy({ critResOverride: v === null ? undefined : v / 100 })"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">暴伤减免 (%)</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :min="-100"
                :max="95"
                :step="5"
                :value="enemyConfig.critDmgRedOverride !== undefined ? Number((enemyConfig.critDmgRedOverride * 100).toFixed(2)) : null"
                placeholder="0"
                @update:value="(v) => patchEnemy({ critDmgRedOverride: v === null ? undefined : v / 100 })"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">固定防御覆写</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :min="0"
                :step="50"
                :value="enemyConfig.defOverride ?? null"
                :placeholder="String(Math.round(lvStat?.defense ?? DEF_BASE_CONST + DEF_LEVEL_COEFF * enemyConfig.level))"
                @update:value="(v) => patchEnemy({ defOverride: v === null ? undefined : v })"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">额外基础破韧易伤 (%)</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :step="5"
                :value="enemyConfig.baseBreakVulnBonus !== undefined ? Number((enemyConfig.baseBreakVulnBonus * 100).toFixed(2)) : null"
                placeholder="0"
                @update:value="(v) => patchEnemy({ baseBreakVulnBonus: v === null ? undefined : v / 100 })"
              />
            </div>

            <div class="flex items-center justify-between gap-2">
              <span class="text-slate-700 dark:text-slate-300">非超限破韧易伤 (%)</span>
              <n-input-number
                size="tiny"
                class="w-28"
                clearable
                :step="5"
                :value="enemyConfig.nonOdBreakVuln !== undefined ? Number((enemyConfig.nonOdBreakVuln * 100).toFixed(2)) : null"
                placeholder="0"
                @update:value="(v) => patchEnemy({ nonOdBreakVuln: v === null ? undefined : v / 100 })"
              />
            </div>
          </div>

          <!-- Elements override -->
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-700 dark:text-slate-300 shrink-0">敌人元素覆写</span>
            <n-select
              size="tiny"
              multiple
              clearable
              class="flex-1 max-w-xs"
              placeholder="默认读取图鉴元素"
              :value="enemyConfig.elementsOverride ?? []"
              :options="NINE_ELEMENTS.map((e) => ({ label: e, value: e }))"
              @update:value="(vals: ElementName[]) => patchEnemy({ elementsOverride: vals.length > 0 ? vals : undefined })"
            />
          </div>

          <!-- Dynamic Element Resistance Grid -->
          <div>
            <div class="mb-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              各元素基础抗性覆写（%，填 -20 表示额外 -20% 抗性）
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
              <div
                v-for="el in ALL_ELEMENTS"
                :key="el"
                class="flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700/70 bg-slate-50/60 dark:bg-slate-800/40 px-1.5 py-1"
              >
                <span class="text-[11px] font-medium w-4 text-center text-slate-700 dark:text-slate-300">{{ el }}</span>
                <n-input-number
                  size="tiny"
                  class="flex-1"
                  :show-button="false"
                  :min="-100"
                  :max="95"
                  :value="enemyConfig.elementResOverrides?.[el] !== undefined ? Number((enemyConfig.elementResOverrides[el]! * 100).toFixed(1)) : null"
                  placeholder="0"
                  @update:value="(v) => setElemResPct(el, v)"
                />
              </div>
            </div>
          </div>
        </div>
      </n-collapse-item>
    </n-collapse>
  </section>
</template>
