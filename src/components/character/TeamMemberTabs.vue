<script setup lang="ts">
import { NButton, NTag } from 'naive-ui';
import { getHero, getPet } from '@/data/loader';
import type { HeroBuildConfig, TeamMemberRole } from '@/engine';
import { useCalculatorStore } from '@/stores/calculatorStore';

const calcStore = useCalculatorStore();

const roleSlots: Array<{ role: TeamMemberRole; title: string; badge: string }> = [
  { role: 'mainDps', title: '主 C', badge: '主控' },
  { role: 'teammate1', title: '队友 1', badge: '后台' },
  { role: 'teammate2', title: '队友 2', badge: '后台' },
];

function getMemberConfig(role: TeamMemberRole): HeroBuildConfig | null {
  if (role === 'mainDps') return calcStore.teamConfig.mainDps;
  if (role === 'teammate1') return calcStore.teamConfig.teammate1;
  return calcStore.teamConfig.teammate2;
}

function getHeroSummary(member: HeroBuildConfig | null) {
  if (!member) return null;
  const hero = getHero(member.heroId);
  const pet = member.pet ? getPet(member.pet.petId) : undefined;
  return {
    name: hero?.name ?? member.heroId,
    rarity: hero?.rarity ?? 5,
    elements: hero?.elementNames ?? [],
    constellation: member.constellation,
    level: member.level,
    petName: pet?.name ?? null,
  };
}
</script>

<template>
  <div class="grid grid-cols-3 gap-1.5" role="tablist" aria-label="小队成员切换">
    <div
      v-for="slot in roleSlots"
      :key="slot.role"
      role="tab"
      :aria-selected="calcStore.activeRole === slot.role"
      tabindex="0"
      class="relative rounded-lg border px-2.5 py-2 cursor-pointer transition-colors select-none"
      :class="
        calcStore.activeRole === slot.role
          ? 'border-cyan-500/70 bg-cyan-500/10 dark:bg-cyan-500/15 shadow-sm'
          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 hover:border-slate-300 dark:hover:border-slate-700'
      "
      @click="calcStore.activeRole = slot.role"
      @keydown.enter.prevent="calcStore.activeRole = slot.role"
      @keydown.space.prevent="calcStore.activeRole = slot.role"
    >
      <div class="flex items-center justify-between gap-1">
        <span class="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400">
          {{ slot.title }}
        </span>
        <n-tag
          v-if="slot.role === 'mainDps'"
          size="tiny"
          type="info"
          :bordered="false"
        >
          {{ slot.badge }}
        </n-tag>
        <n-button
          v-else-if="getMemberConfig(slot.role)"
          size="tiny"
          quaternary
          type="error"
          class="!px-1 !h-4 text-[10px]"
          aria-label="移除队友"
          @click.stop="calcStore.disableTeammate(slot.role as 'teammate1' | 'teammate2')"
        >
          清空
        </n-button>
        <n-tag v-else size="tiny" :bordered="false">空位</n-tag>
      </div>

      <template v-if="getHeroSummary(getMemberConfig(slot.role))">
        <div class="mt-1 flex items-baseline justify-between gap-1 min-w-0">
          <span class="text-sm font-bold truncate text-slate-900 dark:text-slate-100">
            {{ getHeroSummary(getMemberConfig(slot.role))!.name }}
          </span>
          <span class="text-[11px] tabular-nums text-cyan-600 dark:text-cyan-400 shrink-0">
            Lv.{{ getHeroSummary(getMemberConfig(slot.role))!.level }}·{{
              getHeroSummary(getMemberConfig(slot.role))!.constellation
            }}弦
          </span>
        </div>
        <div class="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-slate-500 dark:text-slate-400">
          <span class="truncate">
            {{ getHeroSummary(getMemberConfig(slot.role))!.elements.join('/') || '无' }}
          </span>
          <span
            v-if="getHeroSummary(getMemberConfig(slot.role))!.petName"
            class="truncate text-amber-600 dark:text-amber-400"
          >
            {{ getHeroSummary(getMemberConfig(slot.role))!.petName }}
          </span>
        </div>
      </template>
      <template v-else>
        <div class="mt-1.5 text-xs text-slate-400 dark:text-slate-500">
          + 点击添加{{ slot.title }}
        </div>
      </template>
    </div>
  </div>
</template>
