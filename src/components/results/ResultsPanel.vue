<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { NButton, NCollapse, NCollapseItem, NEmpty, NRadioButton, NRadioGroup } from 'naive-ui';
import type {
  ComboEntry,
  ComboResult,
  ElementName,
  EnemyConfig,
  MarginalGainItem,
  SkillOverrideInput,
  SkillSegmentResult,
  TeamConfig,
  TeamResolutionResult,
} from '@/engine';
import type { HeroSkillResultItem, PetSkillResultItem } from '@/stores/calculatorStore';
import SkillResultCards, { type DisplaySkillResultItem } from './SkillResultCards.vue';
import ComboBuilderSection from './ComboBuilderSection.vue';
import MultiplierWaterfallSection from './MultiplierWaterfallSection.vue';
import StagePanelAndMarginalSection from './StagePanelAndMarginalSection.vue';

type ResultSubTab = 'skills' | 'combo' | 'analysis';

const props = defineProps<{
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
  teamResolution: TeamResolutionResult;
  activeActor: 'hero' | 'pet';
  selectedSkillId: string;
  selectedSegmentId: string | null;
  skillOverrides: Record<string, SkillOverrideInput>;
  comboEntries: ComboEntry[];
  heroSkillResults: HeroSkillResultItem[];
  petSkillResults: PetSkillResultItem[];
  comboResult: ComboResult;
  marginalGains: MarginalGainItem[];
}>();

const emit = defineEmits<{
  'update:activeActor': [val: 'hero' | 'pet'];
  'update:selectedSkillId': [val: string];
  'update:selectedSegmentId': [val: string | null];
  'update:skillLevel': [payload: { actor: 'hero' | 'pet'; skillId: string; level: number }];
  'update:skillOverride': [payload: { skillId: string; override: SkillOverrideInput | undefined }];
  'update:comboEntries': [val: ComboEntry[]];
  setSegmentOverdriveConfig: [
    payload: {
      skillId: string;
      segmentId: string;
      opts: { element?: ElementName; stacks?: number };
    },
  ];
  addSegmentToCombo: [
    payload: {
      skillId: string;
      segmentId: string;
      opts?: {
        count?: number;
        includeTriggeredOverdrive?: boolean;
        overdriveElement?: ElementName;
        overdriveMarkStacks?: number;
        overdriveIncludeFollowup?: boolean;
      };
    },
  ];
  addStandaloneOverdrive: [
    payload: {
      action: 'overdriveBurst' | 'fireOverdriveBurn' | 'lightMarkPeriodic' | 'lightOverdriveTrue';
      opts?: { element?: ElementName; stacks?: number; count?: number };
    },
  ];
  sendToCompare: [slot: 'A' | 'B'];
}>();

const activeResultTab = ref<ResultSubTab>('skills');
const lastComboFeedback = ref<string>('');
let comboFeedbackTimer: ReturnType<typeof setTimeout> | null = null;

function flashComboFeedback(label: string): void {
  lastComboFeedback.value = `已加入：${label}`;
  if (comboFeedbackTimer) clearTimeout(comboFeedbackTimer);
  comboFeedbackTimer = setTimeout(() => {
    lastComboFeedback.value = '';
  }, 2200);
}

onBeforeUnmount(() => {
  if (comboFeedbackTimer) clearTimeout(comboFeedbackTimer);
});

const activeSkillList = computed<DisplaySkillResultItem[]>(() =>
  props.activeActor === 'pet' ? props.petSkillResults : props.heroSkillResults,
);

const selectedSkillItem = computed<DisplaySkillResultItem | undefined>(() => {
  return (
    activeSkillList.value.find((s) => s.skillId === props.selectedSkillId) ??
    activeSkillList.value[0]
  );
});

const selectedSegmentItem = computed<SkillSegmentResult | null>(() => {
  if (props.activeActor !== 'hero') return null;
  const item = selectedSkillItem.value;
  if (!item || !('segments' in item)) return null;
  if (props.selectedSegmentId) {
    return item.segments.find((s) => s.segment.id === props.selectedSegmentId) ?? null;
  }
  if (item.segments.length === 1) {
    return item.segments[0];
  }
  return null;
});

const selectedGroupIndex = ref<number | null>(null);
const expandedCollapseNames = ref<string[]>(['breakdown', 'panel-marginal']);
let pendingHitSelection: {
  skillId: string;
  segmentId: string | null;
  groupIndex: number;
} | null = null;

const waterfallProps = computed(() => {
  const skillItem = selectedSkillItem.value;
  if (!skillItem) return null;
  const seg = selectedSegmentItem.value;
  if (seg) {
    const groups = seg.result.perGroupResults ?? [];
    const totalMult =
      groups.length > 0
        ? groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0)
        : seg.segment.totalMultiplier;
    const totalHits =
      groups.length > 0
        ? groups.reduce((acc, g) => acc + (g.hitCount ?? 1), 0)
        : seg.segment.hitCount;
    return {
      skillName: skillItem.skillName,
      track: seg.result.track,
      breakdown: seg.result.breakdown,
      perGroupResults: groups,
      segmentLabel: seg.segment.label,
      segmentTotalMultiplier: totalMult,
      segmentHitCount: totalHits,
      segmentOverdriveResults: seg.overdriveResults,
    };
  }
  const groups = skillItem.result.perGroupResults ?? [];
  const totalMult =
    groups.length > 0
      ? groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0)
      : undefined;
  const totalHits =
    groups.length > 0
      ? groups.reduce((acc, g) => acc + (g.hitCount ?? 1), 0)
      : undefined;
  return {
    skillName: skillItem.skillName,
    track: skillItem.result.track,
    breakdown: skillItem.result.breakdown,
    perGroupResults: groups,
    segmentTotalMultiplier: totalMult,
    segmentHitCount: totalHits,
  };
});

watch(
  () => [
    props.teamConfig.mainDps.heroId,
    props.activeActor,
    props.selectedSkillId,
    props.selectedSegmentId,
  ],
  ([, , skillId, segmentId]) => {
    if (
      pendingHitSelection &&
      pendingHitSelection.skillId === skillId &&
      pendingHitSelection.segmentId === segmentId
    ) {
      selectedGroupIndex.value = pendingHitSelection.groupIndex;
      pendingHitSelection = null;
      return;
    }
    pendingHitSelection = null;
    selectedGroupIndex.value = null;
  },
);

watch(
  () => waterfallProps.value?.perGroupResults,
  (groups) => {
    if (
      selectedGroupIndex.value !== null &&
      !(groups ?? []).some((g) => g.groupIndex === selectedGroupIndex.value)
    ) {
      selectedGroupIndex.value = null;
    }
  },
);

function handleSelectHitGroup(payload: {
  skillId: string;
  segmentId: string | null;
  groupIndex: number;
}): void {
  const willSwitchTarget =
    payload.skillId !== props.selectedSkillId ||
    payload.segmentId !== props.selectedSegmentId;
  pendingHitSelection = willSwitchTarget ? { ...payload } : null;
  emit('update:selectedSkillId', payload.skillId);
  emit('update:selectedSegmentId', payload.segmentId);
  selectedGroupIndex.value = payload.groupIndex;
  if (!expandedCollapseNames.value.includes('breakdown')) {
    expandedCollapseNames.value = [...expandedCollapseNames.value, 'breakdown'];
  }
  activeResultTab.value = 'analysis';
}

function handleInspectSegment(payload: { skillId: string; segmentId: string | null }): void {
  selectedGroupIndex.value = null;
  emit('update:selectedSkillId', payload.skillId);
  emit('update:selectedSegmentId', payload.segmentId);
  if (!expandedCollapseNames.value.includes('breakdown')) {
    expandedCollapseNames.value = [...expandedCollapseNames.value, 'breakdown'];
  }
  activeResultTab.value = 'analysis';
}

function handleAddSegmentFromCard(payload: {
  skillId: string;
  segmentId: string;
  opts?: {
    count?: number;
    includeTriggeredOverdrive?: boolean;
    overdriveElement?: ElementName;
    overdriveMarkStacks?: number;
    overdriveIncludeFollowup?: boolean;
  };
}): void {
  emit('addSegmentToCombo', payload);
  const sk = props.heroSkillResults.find((s) => s.skillId === payload.skillId);
  const seg = sk?.segments.find((s) => s.segment.id === payload.segmentId);
  if (sk && seg) {
    flashComboFeedback(`${sk.skillName} · ${seg.segment.label}`);
  }
}

function handleAddSummarySetToCombo(payload: { skillId: string; summarySetId: string }): void {
  const skillItem = props.heroSkillResults.find((s) => s.skillId === payload.skillId);
  const ss = skillItem?.segmentSummarySets.find((s) => s.id === payload.summarySetId);
  if (!skillItem || !ss) return;

  const memberSegs = ss.segmentIds
    .map((id) => skillItem.segments.find((seg) => seg.segment.id === id))
    .filter((seg): seg is SkillSegmentResult => Boolean(seg));
  if (memberSegs.length === 0) return;

  const odMembers = memberSegs.filter((seg) => Boolean(seg.segment.overdriveTrigger));
  if (odMembers.length > 1) {
    for (const seg of memberSegs) {
      const hasOd = Boolean(seg.segment.overdriveTrigger);
      emit('addSegmentToCombo', {
        skillId: skillItem.skillId,
        segmentId: seg.segment.id,
        opts: {
          count: 1,
          includeTriggeredOverdrive: hasOd,
          ...(hasOd && seg.selectedOverdriveStacks !== undefined
            ? { overdriveMarkStacks: seg.selectedOverdriveStacks }
            : {}),
          ...(hasOd &&
          seg.segment.overdriveTrigger?.multiElementMode === 'exclusive' &&
          seg.selectedOverdriveElement
            ? { overdriveElement: seg.selectedOverdriveElement }
            : {}),
        },
      });
    }
    flashComboFeedback(`${skillItem.skillName} · ${ss.label}`);
    return;
  }

  const groupIndicesSet = new Set<number>();
  const groupHitCounts: Record<number, number> = {};
  for (const seg of memberSegs) {
    for (const gi of seg.segment.groupIndices) {
      groupIndicesSet.add(gi);
      groupHitCounts[gi] = seg.segment.groupHitCounts[gi] ?? 1;
    }
  }

  const singleOd = odMembers[0];
  const newEntry: ComboEntry = {
    id: `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actor: 'hero',
    memberRole: 'mainDps',
    skillId: skillItem.skillId,
    skillLevel: skillItem.level,
    groupIndices: [...groupIndicesSet],
    groupHitCounts,
    segmentLabel: ss.label,
    ...(singleOd ? { segmentId: singleOd.segment.id } : {}),
    count: 1,
    ...(props.skillOverrides[skillItem.skillId]
      ? { override: { ...props.skillOverrides[skillItem.skillId] } }
      : {}),
    ...(singleOd
      ? {
          includeTriggeredOverdrive: true,
          ...(singleOd.segment.overdriveTrigger?.multiElementMode === 'exclusive' &&
          singleOd.selectedOverdriveElement
            ? { overdriveElement: singleOd.selectedOverdriveElement }
            : {}),
          overdriveMarkStacks:
            singleOd.selectedOverdriveStacks ??
            singleOd.segment.overdriveTrigger!.defaultMarkStacks,
        }
      : {}),
  };

  emit('update:comboEntries', [...props.comboEntries, newEntry]);
  flashComboFeedback(`${skillItem.skillName} · ${ss.label}`);
}

function handleAddPetSkillToCombo(payload: { skillId: string }): void {
  const petSkill = props.petSkillResults.find((s) => s.skillId === payload.skillId);
  if (!petSkill) return;
  const newEntry: ComboEntry = {
    id: `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    actor: 'pet',
    memberRole: 'mainDps',
    skillId: petSkill.skillId,
    skillLevel: petSkill.level,
    count: 1,
    ...(props.skillOverrides[petSkill.skillId]
      ? { override: { ...props.skillOverrides[petSkill.skillId] } }
      : {}),
  };
  emit('update:comboEntries', [...props.comboEntries, newEntry]);
  flashComboFeedback(`[奇波] ${petSkill.skillName}`);
}

function formatNum(val: number): string {
  return Math.round(val).toLocaleString('zh-CN');
}
</script>

<template>
  <section
    aria-label="伤害结果与乘区拆解"
    class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-3 shadow-sm flex flex-col xl:h-full xl:min-h-0 xl:overflow-hidden"
  >
    <!-- Fixed Top Chrome inside Right Column -->
    <div class="shrink-0 space-y-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800/80">
      <!-- Header Bar: Actor Toggle + Send to Compare A/B -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <n-radio-group
          size="small"
          :value="activeActor"
          aria-label="输出角色切换"
          @update:value="(v) => emit('update:activeActor', v)"
        >
          <n-radio-button value="hero">主 C 输出</n-radio-button>
          <n-radio-button value="pet" :disabled="!teamConfig.mainDps.pet">
            伴战奇波输出
          </n-radio-button>
        </n-radio-group>

        <div class="flex items-center gap-1.5">
          <n-button size="tiny" secondary type="info" @click="emit('sendToCompare', 'A')">
            存为对比 A
          </n-button>
          <n-button size="tiny" secondary type="warning" @click="emit('sendToCompare', 'B')">
            存为对比 B
          </n-button>
        </div>
      </div>

      <!-- Pinned Live Combo Summary Strip (always visible while browsing/adding skills) -->
      <div
        class="rounded-lg border border-sky-300/80 dark:border-sky-800/80 bg-sky-50/75 dark:bg-sky-950/35 px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
      >
        <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
          <div class="flex items-baseline gap-1.5 tabular-nums">
            <span class="text-[11px] font-medium text-sky-800 dark:text-sky-300">连招总期望</span>
            <strong class="text-sm sm:text-base font-bold text-sky-700 dark:text-sky-200">
              {{ formatNum(comboResult.totalExpected) }}
            </strong>
          </div>
          <span class="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            {{ comboEntries.length }} 项
            <template v-if="comboResult.totalPoiseDamage > 0">
              · 削韧 {{ formatNum(comboResult.totalPoiseDamage) }}
            </template>
          </span>
          <span
            v-if="lastComboFeedback"
            role="status"
            aria-live="polite"
            class="rounded bg-emerald-500/15 border border-emerald-500/40 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 truncate max-w-[200px]"
          >
            {{ lastComboFeedback }}
          </span>
        </div>

        <button
          type="button"
          class="shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer"
          :class="
            activeResultTab === 'combo'
              ? 'border-slate-300 bg-white/80 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200 dark:hover:bg-slate-800'
              : 'border-sky-500/60 bg-sky-500/15 text-sky-800 hover:bg-sky-500/25 dark:border-sky-500/50 dark:bg-sky-500/20 dark:text-sky-200 dark:hover:bg-sky-500/30'
          "
          @click="activeResultTab = activeResultTab === 'combo' ? 'skills' : 'combo'"
        >
          {{ activeResultTab === 'combo' ? '← 返回招式' : `查看连招 (${comboEntries.length}) →` }}
        </button>
      </div>

      <!-- Right-Column Sub-Navigation Tabs -->
      <div
        role="tablist"
        aria-label="结果区视图切换"
        class="grid grid-cols-3 gap-1 rounded-lg bg-slate-100/90 dark:bg-slate-950/70 p-0.5 border border-slate-200/80 dark:border-slate-800"
      >
        <button
          type="button"
          role="tab"
          :aria-selected="activeResultTab === 'skills'"
          class="rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
          :class="
            activeResultTab === 'skills'
              ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-800 dark:text-cyan-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          "
          @click="activeResultTab = 'skills'"
        >
          <span>招式伤害</span>
          <span class="text-[10px] opacity-75 tabular-nums">({{ activeSkillList.length }})</span>
        </button>

        <button
          type="button"
          role="tab"
          :aria-selected="activeResultTab === 'combo'"
          class="rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
          :class="
            activeResultTab === 'combo'
              ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-800 dark:text-cyan-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          "
          @click="activeResultTab = 'combo'"
        >
          <span>连招构建</span>
          <span
            class="rounded-full px-1.5 text-[10px] tabular-nums"
            :class="
              comboEntries.length > 0
                ? 'bg-sky-500/15 text-sky-700 dark:bg-cyan-500/20 dark:text-cyan-300 font-semibold'
                : 'opacity-70'
            "
          >
            {{ comboEntries.length }}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          :aria-selected="activeResultTab === 'analysis'"
          class="rounded-md px-2 py-1 text-xs font-medium transition-colors cursor-pointer flex items-center justify-center gap-1"
          :class="
            activeResultTab === 'analysis'
              ? 'bg-white text-sky-700 shadow-sm dark:bg-slate-800 dark:text-cyan-300'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
          "
          @click="activeResultTab = 'analysis'"
        >
          <span>乘区与面板</span>
        </button>
      </div>
    </div>

    <!-- Independently Scrollable Sub-Tab Body -->
    <div class="calc-desktop-pane xl:flex-1 pt-2.5">
      <div class="pb-1">
        <!-- Tab 1: Skill & Move Segment Cards -->
        <template v-if="activeResultTab === 'skills'">
          <n-empty
            v-if="activeSkillList.length === 0"
            size="small"
            :description="activeActor === 'pet' ? '当前未装备伴战奇波或奇波无直伤技能' : '当前角色无可用技能数据'"
          />
          <SkillResultCards
            v-else
            :active-actor="activeActor"
            :items="activeSkillList"
            :selected-skill-id="selectedSkillItem?.skillId ?? selectedSkillId"
            :selected-segment-id="selectedSegmentId"
            :selected-group-index="selectedGroupIndex"
            :skill-overrides="skillOverrides"
            :team-config="teamConfig"
            :enemy-config="enemyConfig"
            @update:selected-skill-id="(v) => { selectedGroupIndex = null; emit('update:selectedSkillId', v); }"
            @update:selected-segment-id="(v) => { selectedGroupIndex = null; emit('update:selectedSegmentId', v); }"
            @select-hit-group="handleSelectHitGroup"
            @inspect-segment="handleInspectSegment"
            @update:skill-level="(p) => emit('update:skillLevel', p)"
            @update:skill-override="(p) => emit('update:skillOverride', p)"
            @set-segment-overdrive-config="(p) => emit('setSegmentOverdriveConfig', p)"
            @add-segment-to-combo="handleAddSegmentFromCard"
            @add-summary-set-to-combo="handleAddSummarySetToCombo"
            @add-pet-skill-to-combo="handleAddPetSkillToCombo"
          />
        </template>

        <!-- Tab 2: Dedicated Combo Builder -->
        <ComboBuilderSection
          v-else-if="activeResultTab === 'combo'"
          :team-config="teamConfig"
          :combo-entries="comboEntries"
          :combo-result="comboResult"
          :hero-skill-results="heroSkillResults"
          :pet-skill-results="petSkillResults"
          :skill-overrides="skillOverrides"
          :selected-skill-id="selectedSkillItem?.skillId ?? selectedSkillId"
          :selected-segment-id="selectedSegmentId"
          :active-actor="activeActor"
          @update:combo-entries="(v) => emit('update:comboEntries', v)"
          @add-segment-to-combo="handleAddSegmentFromCard"
          @add-summary-set-to-combo="handleAddSummarySetToCombo"
          @add-standalone-overdrive="(p) => emit('addStandaloneOverdrive', p)"
        />

        <!-- Tab 3: Breakdown Waterfall + Stage Panels / Marginal Gains -->
        <div v-else class="space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
            <span class="truncate">
              当前拆解对象：
              <strong class="text-slate-900 dark:text-slate-100">
                {{
                  waterfallProps?.segmentLabel
                    ? `${waterfallProps.skillName} · ${waterfallProps.segmentLabel}`
                    : (waterfallProps?.skillName ?? '未选择技能')
                }}
              </strong>
            </span>
            <button
              type="button"
              class="shrink-0 text-sky-700 hover:underline dark:text-cyan-400 cursor-pointer"
              @click="activeResultTab = 'skills'"
            >
              ← 切换招式/分段
            </button>
          </div>

          <n-collapse v-model:expanded-names="expandedCollapseNames">
            <n-collapse-item v-if="selectedSkillItem && waterfallProps" name="breakdown">
              <template #header>
                <div class="flex flex-wrap items-center gap-2">
                  <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    乘区拆解瀑布条（{{
                      waterfallProps.segmentLabel
                        ? `${waterfallProps.skillName} · ${waterfallProps.segmentLabel}`
                        : waterfallProps.skillName
                    }}）
                  </span>
                  <button
                    v-if="
                      selectedSegmentId &&
                      'segments' in selectedSkillItem &&
                      selectedSkillItem.segments.length > 1
                    "
                    type="button"
                    class="rounded border border-slate-300 dark:border-slate-600 px-1.5 py-0.2 text-[10px] text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white cursor-pointer"
                    @click.stop="selectedGroupIndex = null; emit('update:selectedSegmentId', null)"
                  >
                    返回整招
                  </button>
                </div>
              </template>
              <MultiplierWaterfallSection
                :skill-name="waterfallProps.skillName"
                :track="waterfallProps.track"
                :breakdown="waterfallProps.breakdown"
                :per-group-results="waterfallProps.perGroupResults"
                v-model:selected-group-index="selectedGroupIndex"
                :segment-label="waterfallProps.segmentLabel"
                :segment-total-multiplier="waterfallProps.segmentTotalMultiplier"
                :segment-hit-count="waterfallProps.segmentHitCount"
                :segment-overdrive-results="waterfallProps.segmentOverdriveResults"
              />
            </n-collapse-item>

            <n-collapse-item name="panel-marginal">
              <template #header>
                <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  三阶属性面板 &amp; 词条边际收益排行
                </span>
              </template>
              <StagePanelAndMarginalSection
                :team-resolution="teamResolution"
                :active-actor="activeActor"
                :marginal-gains="marginalGains"
              />
            </n-collapse-item>
          </n-collapse>
        </div>
      </div>
    </div>
  </section>
</template>
