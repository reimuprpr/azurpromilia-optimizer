<script setup lang="ts">
import { computed } from 'vue';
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

const waterfallProps = computed(() => {
  const skillItem = selectedSkillItem.value;
  if (!skillItem) return null;
  const seg = selectedSegmentItem.value;
  if (seg) {
    const groups = seg.result.perGroupResults;
    const totalMult =
      groups && groups.length > 0
        ? groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0)
        : seg.segment.totalMultiplier;
    return {
      skillName: skillItem.skillName,
      track: seg.result.track,
      breakdown: seg.result.breakdown,
      segmentLabel: seg.segment.label,
      segmentTotalMultiplier: totalMult,
      segmentHitCount: seg.segment.hitCount,
      segmentOverdriveResults: seg.overdriveResults,
    };
  }
  return {
    skillName: skillItem.skillName,
    track: skillItem.result.track,
    breakdown: skillItem.result.breakdown,
  };
});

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
}
</script>

<template>
  <section
    aria-label="伤害结果与乘区拆解"
    class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-3 shadow-sm space-y-3"
  >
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

    <!-- Single Skill Damage Cards with Grouped Move Segments -->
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
      :skill-overrides="skillOverrides"
      :team-config="teamConfig"
      :enemy-config="enemyConfig"
      @update:selected-skill-id="(v) => emit('update:selectedSkillId', v)"
      @update:selected-segment-id="(v) => emit('update:selectedSegmentId', v)"
      @update:skill-level="(p) => emit('update:skillLevel', p)"
      @update:skill-override="(p) => emit('update:skillOverride', p)"
      @set-segment-overdrive-config="(p) => emit('setSegmentOverdriveConfig', p)"
      @add-segment-to-combo="(p) => emit('addSegmentToCombo', p)"
      @add-summary-set-to-combo="handleAddSummarySetToCombo"
      @add-pet-skill-to-combo="handleAddPetSkillToCombo"
    />

    <!-- Custom Combo Builder -->
    <ComboBuilderSection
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
      @add-segment-to-combo="(p) => emit('addSegmentToCombo', p)"
      @add-summary-set-to-combo="handleAddSummarySetToCombo"
      @add-standalone-overdrive="(p) => emit('addStandaloneOverdrive', p)"
    />

    <!-- Collapsible Breakdown Waterfall & Stage Panels / Marginal Gains -->
    <n-collapse :default-expanded-names="['breakdown']">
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
              @click.stop="emit('update:selectedSegmentId', null)"
            >
              返回整招
            </button>
          </div>
        </template>
        <MultiplierWaterfallSection
          :skill-name="waterfallProps.skillName"
          :track="waterfallProps.track"
          :breakdown="waterfallProps.breakdown"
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
  </section>
</template>
