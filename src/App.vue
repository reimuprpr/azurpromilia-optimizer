<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NConfigProvider,
  NMessageProvider,
  NTabPane,
  NTabs,
  darkTheme,
  dateZhCN,
  zhCN,
  type GlobalThemeOverrides,
} from 'naive-ui';
import BuffsPanel from '@/components/buffs/BuffsPanel.vue';
import CharacterConfigPanel from '@/components/character/CharacterConfigPanel.vue';
import CompareDrawer from '@/components/compare/CompareDrawer.vue';
import ComplianceFooter from '@/components/layout/ComplianceFooter.vue';
import TopNavBar from '@/components/layout/TopNavBar.vue';
import OptimizerView from '@/components/optimizer/OptimizerView.vue';
import PetConfigPanel from '@/components/pet/PetConfigPanel.vue';
import ResultsPanel from '@/components/results/ResultsPanel.vue';
import TargetPanel from '@/components/target/TargetPanel.vue';
import { useCalculatorStore } from '@/stores/calculatorStore';
import { usePresetStore } from '@/stores/presetStore';

const presetStore = usePresetStore();
const calcStore = useCalculatorStore();

const activeMainTab = ref<'workbench' | 'optimizer'>('workbench');
const compareToast = ref<string>('');
let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showInlineToast(text: string): void {
  compareToast.value = text;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    compareToast.value = '';
  }, 2600);
}

function handleSendToCompare(slot: 'A' | 'B'): void {
  const snap = calcStore.sendToCompare(slot);
  showInlineToast(`已存入对比槽 ${slot}：${snap.label}`);
}

function handleApplyCompareSlot(slot: 'A' | 'B'): void {
  if (calcStore.applyCompareSnapshot(slot)) {
    presetStore.compareDrawerOpen = false;
    showInlineToast(`已将方案 ${slot} 应用到当前工作台`);
  }
}

const themeOverrides = computed<GlobalThemeOverrides>(() => {
  if (presetStore.isDark) {
    return {
      common: {
        primaryColor: '#22d3ee',
        primaryColorHover: '#38bdf8',
        primaryColorPressed: '#0891b2',
        primaryColorSuppl: '#06b6d4',
        bodyColor: '#070b14',
        cardColor: '#0e1525',
        modalColor: '#0f172a',
        popoverColor: '#131d31',
        borderColor: 'rgba(148, 163, 184, 0.18)',
      },
    };
  }
  return {
    common: {
      primaryColor: '#0891b2',
      primaryColorHover: '#06b6d4',
      primaryColorPressed: '#0e7490',
      primaryColorSuppl: '#0891b2',
    },
  };
});
</script>

<template>
  <n-config-provider
    :theme="presetStore.isDark ? darkTheme : null"
    :theme-overrides="themeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <n-message-provider>
      <div class="min-h-dvh xl:h-dvh xl:overflow-hidden flex flex-col bg-[var(--calc-bg-canvas)] text-[var(--calc-text-primary)]">
        <TopNavBar />

        <main class="flex-1 xl:min-h-0 xl:flex xl:flex-col w-full max-w-[1840px] mx-auto px-3 sm:px-5 py-2">
          <!-- Floating feedback pill for compare actions -->
          <div
            v-if="compareToast"
            role="status"
            aria-live="polite"
            class="fixed bottom-14 right-5 z-50 px-3.5 py-2 rounded-lg border border-cyan-500/50 bg-slate-900/95 text-cyan-200 text-xs font-medium shadow-lg backdrop-blur"
          >
            {{ compareToast }}
          </div>

          <n-tabs
            v-model:value="activeMainTab"
            type="segment"
            size="small"
            class="calc-main-tabs"
          >
            <n-tab-pane name="workbench" tab="角色与小队配装工作台">
              <div class="pt-2 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 xl:grid-rows-[minmax(0,1fr)] gap-3 items-start xl:items-stretch xl:flex-1 xl:min-h-0">
                <!-- Left Column: Character + Pet (independent scroll on xl+) -->
                <div class="xl:col-span-4 min-w-0 calc-desktop-pane">
                  <div class="space-y-3 pb-2">
                    <CharacterConfigPanel />
                    <PetConfigPanel />
                  </div>
                </div>

                <!-- Middle Column: Buffs + Target (independent scroll on xl+) -->
                <div class="xl:col-span-4 min-w-0 calc-desktop-pane">
                  <div class="space-y-3 pb-2">
                    <BuffsPanel
                      :team-config="calcStore.teamConfig"
                      :team-resolution="calcStore.teamResolution"
                      @update:teamConfig="(val) => (calcStore.teamConfig = val)"
                    />
                    <TargetPanel
                      :enemy-config="calcStore.enemyConfig"
                      :team-resolution="calcStore.teamResolution"
                      @update:enemyConfig="(val) => (calcStore.enemyConfig = val)"
                    />
                  </div>
                </div>

                <!-- Right Column: Results & Breakdown (fixed header/combo bar + inner scroll on xl+) -->
                <div class="md:col-span-2 xl:col-span-4 min-w-0 xl:h-full xl:min-h-0 xl:flex xl:flex-col">
                  <ResultsPanel
                    class="xl:flex-1 xl:min-h-0"
                    :team-config="calcStore.teamConfig"
                    :enemy-config="calcStore.enemyConfig"
                    :team-resolution="calcStore.teamResolution"
                    :active-actor="calcStore.activeActor"
                    :selected-skill-id="calcStore.selectedSkillId"
                    :selected-segment-id="calcStore.selectedSegmentId"
                    :skill-overrides="calcStore.skillOverrides"
                    :combo-entries="calcStore.comboEntries"
                    :hero-skill-results="calcStore.heroSkillResults"
                    :pet-skill-results="calcStore.petSkillResults"
                    :combo-result="calcStore.comboResult"
                    :marginal-gains="calcStore.marginalGains"
                    @update:activeActor="calcStore.setActiveActor"
                    @update:selectedSkillId="(val) => (calcStore.selectedSkillId = val)"
                    @update:selectedSegmentId="calcStore.setSelectedSegment"
                    @update:skillLevel="calcStore.updateSkillLevel"
                    @update:skillOverride="calcStore.updateSkillOverride"
                    @update:comboEntries="(val) => (calcStore.comboEntries = val)"
                    @setSegmentOverdriveConfig="(p) => calcStore.setSegmentOverdriveConfig(p.skillId, p.segmentId, p.opts)"
                    @addSegmentToCombo="(p) => calcStore.addSegmentComboEntry(p.skillId, p.segmentId, p.opts)"
                    @addStandaloneOverdrive="(p) => calcStore.addStandaloneOverdriveComboEntry(p.action, p.opts)"
                    @sendToCompare="handleSendToCompare"
                  />
                </div>
              </div>
            </n-tab-pane>

            <n-tab-pane name="optimizer" tab="最优装备搭配（套装 vs 强散）">
              <div class="pt-2 calc-desktop-pane xl:flex-1">
                <div class="pb-2">
                  <OptimizerView />
                </div>
              </div>
            </n-tab-pane>
          </n-tabs>
        </main>

        <ComplianceFooter />

        <CompareDrawer
          :show="presetStore.compareDrawerOpen"
          :slot-a="presetStore.compareSlotA"
          :slot-b="presetStore.compareSlotB"
          @update:show="(val) => (presetStore.compareDrawerOpen = val)"
          @clearSlot="presetStore.clearCompareSlot"
          @swapSlots="presetStore.swapCompareSlots"
          @applySlot="handleApplyCompareSlot"
        />
      </div>
    </n-message-provider>
  </n-config-provider>
</template>
