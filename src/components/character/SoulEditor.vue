<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NInputNumber, NSelect, NSwitch, NTag } from 'naive-ui';
import { dataset, getHero, getSoul, getSoulPassiveLevel } from '@/data/loader';
import type { SoulConfig } from '@/engine';

const props = defineProps<{
  soul: SoulConfig | null;
  heroId: string;
}>();

const emit = defineEmits<{
  'update:soul': [val: SoulConfig | null];
}>();

const hero = computed(() => getHero(props.heroId));
const currentSoulData = computed(() => (props.soul ? getSoul(props.soul.soulId) : undefined));

const soulOptions = computed(() => {
  const h = hero.value;
  const sorted = [...dataset.souls].sort((a, b) => {
    const aRec = h?.recommendedSoulIds.includes(a.id) ? 2 : 0;
    const bRec = h?.recommendedSoulIds.includes(b.id) ? 2 : 0;
    const aMatch = h && a.professionId === h.professionId ? 1 : a.professionId === '0' ? 0.5 : 0;
    const bMatch = h && b.professionId === h.professionId ? 1 : b.professionId === '0' ? 0.5 : 0;
    if (aRec !== bRec) return bRec - aRec;
    if (aMatch !== bMatch) return bMatch - aMatch;
    return b.rarity - a.rarity;
  });

  return sorted.map((s) => {
    const matchTag =
      h && s.professionId === h.professionId
        ? '本职'
        : s.professionId === '0'
          ? '通用'
          : s.professionName;
    const recTag = h?.recommendedSoulIds.includes(s.id) ? '★推荐 ' : '';
    return {
      label: `${recTag}[${s.rarity}★·${matchTag}] ${s.name}`,
      value: s.id,
    };
  });
});

const isProfessionMatched = computed(() => {
  if (!hero.value || !currentSoulData.value) return false;
  return (
    currentSoulData.value.professionId === '0' ||
    currentSoulData.value.professionId === '' ||
    currentSoulData.value.professionId === hero.value.professionId
  );
});

const passiveInfo = computed(() => {
  if (!props.soul || !currentSoulData.value) return null;
  const idx = Math.max(
    0,
    Math.min(currentSoulData.value.grades.length - 1, Math.trunc(props.soul.stage) - 1),
  );
  const g = currentSoulData.value.grades[idx];
  if (!g) return null;
  return getSoulPassiveLevel(g.id, g.level) ?? null;
});

function selectSoul(soulId: string | null): void {
  if (!soulId) {
    emit('update:soul', null);
    return;
  }
  const data = getSoul(soulId);
  if (!data) return;
  emit('update:soul', {
    soulId,
    level: props.soul ? Math.min(data.maxLevel, props.soul.level) : data.maxLevel,
    stage: props.soul ? Math.min(data.grades.length || 5, props.soul.stage) : Math.min(5, data.grades.length || 5),
    activePassive: props.soul?.activePassive ?? true,
  });
}

function updateField<K extends keyof SoulConfig>(key: K, val: SoulConfig[K]): void {
  if (!props.soul) return;
  emit('update:soul', {
    ...props.soul,
    [key]: val,
  });
}
</script>

<template>
  <div class="space-y-2">
    <!-- Recommended Soul Quick Pills -->
    <div v-if="hero?.recommendedSoulIds.length" class="flex flex-wrap items-center gap-1">
      <span class="text-[11px] text-slate-500 dark:text-slate-400">推荐灵子：</span>
      <n-button
        v-for="sid in hero.recommendedSoulIds"
        :key="sid"
        size="tiny"
        :type="soul?.soulId === sid ? 'primary' : 'default'"
        secondary
        @click="selectSoul(sid)"
      >
        {{ getSoul(sid)?.name ?? sid }}
      </n-button>
    </div>

    <n-select
      :value="soul?.soulId ?? null"
      :options="soulOptions"
      filterable
      clearable
      size="small"
      placeholder="选择灵子（支持按名称/职业搜索）"
      aria-label="选择灵子"
      @update:value="selectSoul"
    />

    <div v-if="soul && currentSoulData" class="calc-inset p-2.5 space-y-2">
      <div class="grid grid-cols-2 gap-2">
        <div class="space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>灵子等级 (1~{{ currentSoulData.maxLevel }})</span>
            <button
              type="button"
              class="text-cyan-600 dark:text-cyan-400 hover:underline text-[10px]"
              @click="updateField('level', currentSoulData.maxLevel)"
            >
              满级
            </button>
          </div>
          <n-input-number
            :value="soul.level"
            :min="1"
            :max="currentSoulData.maxLevel"
            size="tiny"
            class="w-full tabular-nums"
            @update:value="(v) => updateField('level', v ?? 1)"
          />
        </div>

        <div class="space-y-1">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">叠影阶数 (1~5 阶)</div>
          <div class="grid grid-cols-5 gap-1">
            <button
              v-for="st in [1, 2, 3, 4, 5]"
              :key="st"
              type="button"
              class="py-0.5 rounded text-[11px] tabular-nums border transition-colors"
              :class="
                soul.stage === st
                  ? 'border-cyan-500 bg-cyan-500/20 text-cyan-600 dark:text-cyan-300 font-bold'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 hover:border-slate-400'
              "
              @click="updateField('stage', st)"
            >
              {{ st }}
            </button>
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800">
        <div class="flex items-center gap-1.5">
          <n-tag
            size="tiny"
            :type="isProfessionMatched ? 'success' : 'error'"
            :bordered="false"
          >
            {{ isProfessionMatched ? '职业匹配 · 被动可生效' : `跨职业(${currentSoulData.professionName}) · 被动失效` }}
          </n-tag>
        </div>
        <div class="flex items-center gap-1.5 text-xs">
          <span class="text-[11px] text-slate-500 dark:text-slate-400">激活被动</span>
          <n-switch
            :value="soul.activePassive !== false"
            size="small"
            :disabled="!isProfessionMatched"
            @update:value="(v) => updateField('activePassive', v)"
          />
        </div>
      </div>

      <div v-if="passiveInfo" class="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
        <span class="font-semibold text-amber-600 dark:text-amber-400">{{ passiveInfo.name }}：</span>
        <span>{{ passiveInfo.description }}</span>
      </div>
    </div>
  </div>
</template>
