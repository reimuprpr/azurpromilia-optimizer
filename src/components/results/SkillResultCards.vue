<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NInputNumber, NRadioButton, NRadioGroup, NTag, NTooltip } from 'naive-ui';
import {
  getOverrides,
  getSkillConditionalBranches,
  type SkillConditionalBranch,
  type SkillConditionalChoiceOption,
} from '@/data/loader';
import {
  evaluateSkillConditionalBranchState,
  type DamageGroupResult,
  type DamageResult,
  type ElementName,
  type EnemyConfig,
  type SkillConditionalBranchState,
  type SkillOverrideInput,
  type SkillSegmentResult,
  type SkillSegmentSummarySetResult,
  type TeamConfig,
} from '@/engine';
import type { HeroSkillResultItem, PetSkillResultItem } from '@/stores/calculatorStore';

export type DisplaySkillResultItem = HeroSkillResultItem | PetSkillResultItem;

const props = defineProps<{
  activeActor: 'hero' | 'pet';
  items: DisplaySkillResultItem[];
  selectedSkillId: string;
  selectedSegmentId: string | null;
  selectedGroupIndex?: number | null;
  skillOverrides: Record<string, SkillOverrideInput>;
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
}>();

const emit = defineEmits<{
  'update:selectedSkillId': [val: string];
  'update:selectedSegmentId': [val: string | null];
  selectHitGroup: [payload: { skillId: string; segmentId: string | null; groupIndex: number }];
  inspectSegment: [payload: { skillId: string; segmentId: string | null }];
  'update:skillLevel': [payload: { actor: 'hero' | 'pet'; skillId: string; level: number }];
  'update:skillOverride': [payload: { skillId: string; override: SkillOverrideInput | undefined }];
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
  addSummarySetToCombo: [payload: { skillId: string; summarySetId: string }];
  addPetSkillToCombo: [payload: { skillId: string }];
}>();

const expandedOverrideIds = ref<Record<string, boolean>>({});
const expandedGroupIds = ref<Record<string, boolean>>({});
const expandedSegmentLists = ref<Record<string, boolean>>({});
const activeSkillFilter = ref<string>('all');

watch(
  () => [props.teamConfig.mainDps.heroId, props.activeActor],
  () => {
    activeSkillFilter.value = 'all';
    expandedSegmentLists.value = {};
  },
);

const visibleItems = computed<DisplaySkillResultItem[]>(() => {
  if (activeSkillFilter.value === 'all') return props.items;
  const matched = props.items.filter((it) => it.skillId === activeSkillFilter.value);
  return matched.length > 0 ? matched : props.items;
});

function isCollapsibleSegmentList(item: HeroSkillResultItem): boolean {
  return item.segments.length > 4 && activeSkillFilter.value === 'all';
}

function isSegmentListExpanded(item: HeroSkillResultItem): boolean {
  if (!isCollapsibleSegmentList(item)) return true;
  const explicit = expandedSegmentLists.value[item.skillId];
  if (explicit !== undefined) return explicit;
  return props.selectedSkillId === item.skillId && Boolean(props.selectedSegmentId);
}

function toggleSegmentListExpand(item: HeroSkillResultItem): void {
  expandedSegmentLists.value = {
    ...expandedSegmentLists.value,
    [item.skillId]: !isSegmentListExpanded(item),
  };
}

function selectSkillFilter(skillId: string): void {
  activeSkillFilter.value = skillId;
  if (skillId !== 'all') {
    const target = props.items.find((it) => it.skillId === skillId);
    if (target) {
      handleCardClick(target);
    }
  }
}

const TRACK_LABELS: Record<string, { label: string; type: 'info' | 'warning' | 'success' | 'default' }> = {
  normal: { label: '常规直伤', type: 'info' },
  overdrive: { label: '超限轨道', type: 'warning' },
  true: { label: '真实伤害', type: 'success' },
  'counter-break': { label: '反制削韧', type: 'default' },
};

function isHeroItem(item: DisplaySkillResultItem): item is HeroSkillResultItem {
  return 'segments' in item && Array.isArray(item.segments);
}

const xiaerSpec = computed(() => {
  return getOverrides().skillOverrides.xiaerHeavy2Hit3 as {
    heroId: string;
    skillId: string;
    levels: Array<{
      level: number;
      heavy2Hit3_lt2Marks: number;
      heavy2Hit3_ge2Marks_no8sTag: number;
      heavy2Hit3_ge2Marks_with8sTag: number;
    }>;
  } | undefined;
});

function getSkillBranchStates(skillId: string): SkillConditionalBranchState[] {
  if (props.activeActor !== 'hero') return [];
  const heroId = props.teamConfig.mainDps.heroId;
  const branches = getSkillConditionalBranches(skillId).filter((b) => b.heroId === heroId);
  if (branches.length === 0) return [];
  return branches.map((b) =>
    evaluateSkillConditionalBranchState(
      b,
      props.teamConfig,
      props.teamConfig.mainDps,
      props.skillOverrides[skillId],
    ),
  );
}

function getChoiceOptionLabel(
  choice: SkillConditionalChoiceOption,
  level: number,
): string {
  if (choice.xiaerHeavy2Tier && xiaerSpec.value) {
    const lvSpec =
      xiaerSpec.value.levels.find((l) => l.level === level) ?? xiaerSpec.value.levels[11];
    if (lvSpec) {
      if (choice.xiaerHeavy2Tier === 'lt2Marks') {
        return `<2印记 (${Math.round(lvSpec.heavy2Hit3_lt2Marks * 100)}%)`;
      }
      if (choice.xiaerHeavy2Tier === 'ge2Marks_no8sTag') {
        return `≥2无标记 (${Math.round(lvSpec.heavy2Hit3_ge2Marks_no8sTag * 100)}%)`;
      }
      if (choice.xiaerHeavy2Tier === 'ge2Marks_with8sTag') {
        return `≥2+8s标记 (${Math.round(lvSpec.heavy2Hit3_ge2Marks_with8sTag * 100)}%)`;
      }
    }
  }
  return choice.label;
}

function setBranchOverride(
  skillId: string,
  branch: SkillConditionalBranch,
  value: string,
): void {
  const prev = props.skillOverrides[skillId] ?? {};
  const nextBranches: Record<string, 'auto' | 'on' | 'off' | string> = {
    ...(prev.conditionalBranches ?? {}),
  };
  if (value === 'auto') {
    delete nextBranches[branch.id];
  } else {
    nextBranches[branch.id] = value;
  }

  const patch: Partial<SkillOverrideInput> = {
    conditionalBranches: Object.keys(nextBranches).length > 0 ? nextBranches : undefined,
  };

  if (branch.choices?.some((c) => c.xiaerHeavy2Tier)) {
    const matchedChoice = branch.choices.find((c) => c.value === value);
    patch.xiaerHeavy2Tier =
      value === 'auto' ? undefined : matchedChoice?.xiaerHeavy2Tier;
  }

  patchOverride(skillId, patch);
}

function hasCustomOverride(skillId: string): boolean {
  const ov = props.skillOverrides[skillId];
  if (!ov) return false;
  const hasCondBranch =
    ov.conditionalBranches !== undefined &&
    Object.values(ov.conditionalBranches).some((v) => v !== 'auto');
  return (
    ov.hitCount !== undefined ||
    ov.totalMultiplier !== undefined ||
    ov.xiaerHeavy2Tier !== undefined ||
    hasCondBranch ||
    (ov.groupMultipliers !== undefined && Object.keys(ov.groupMultipliers).length > 0)
  );
}

function toggleOverrideExpand(skillId: string) {
  expandedOverrideIds.value = {
    ...expandedOverrideIds.value,
    [skillId]: !expandedOverrideIds.value[skillId],
  };
}

function toggleGroupsExpand(skillId: string) {
  expandedGroupIds.value = {
    ...expandedGroupIds.value,
    [skillId]: !expandedGroupIds.value[skillId],
  };
}

function patchOverride(skillId: string, patch: Partial<SkillOverrideInput>) {
  const prev = props.skillOverrides[skillId] ?? {};
  const next: SkillOverrideInput = { ...prev, ...patch };
  if (next.hitCount === undefined) delete next.hitCount;
  if (next.totalMultiplier === undefined) delete next.totalMultiplier;
  if (next.xiaerHeavy2Tier === undefined) delete next.xiaerHeavy2Tier;
  if (
    !next.conditionalBranches ||
    Object.keys(next.conditionalBranches).length === 0
  ) {
    delete next.conditionalBranches;
  }
  const hasAny =
    next.hitCount !== undefined ||
    next.totalMultiplier !== undefined ||
    next.xiaerHeavy2Tier !== undefined ||
    next.skillLevel !== undefined ||
    (next.conditionalBranches && Object.keys(next.conditionalBranches).length > 0) ||
    (next.groupMultipliers && Object.keys(next.groupMultipliers).length > 0);
  emit('update:skillOverride', {
    skillId,
    override: hasAny ? next : undefined,
  });
}

function handleCardClick(item: DisplaySkillResultItem) {
  emit('update:selectedSkillId', item.skillId);
  if (props.activeActor === 'hero' && isHeroItem(item) && item.segments.length === 1) {
    emit('update:selectedSegmentId', item.segments[0].segment.id);
  } else {
    emit('update:selectedSegmentId', null);
  }
}

function handleSegmentClick(skillId: string, segmentId: string) {
  emit('update:selectedSkillId', skillId);
  emit('update:selectedSegmentId', segmentId);
}

function handleAddSegment(skillId: string, seg: SkillSegmentResult) {
  const hasTrigger = Boolean(seg.segment.overdriveTrigger);
  emit('addSegmentToCombo', {
    skillId,
    segmentId: seg.segment.id,
    opts: {
      count: 1,
      includeTriggeredOverdrive: hasTrigger,
      ...(hasTrigger && seg.selectedOverdriveStacks !== undefined
        ? { overdriveMarkStacks: seg.selectedOverdriveStacks }
        : {}),
      ...(hasTrigger &&
      seg.segment.overdriveTrigger?.multiElementMode === 'exclusive' &&
      seg.selectedOverdriveElement
        ? { overdriveElement: seg.selectedOverdriveElement }
        : {}),
    },
  });
}

function getSegmentMultPct(seg: SkillSegmentResult): number {
  const groups = seg.result.perGroupResults;
  if (groups && groups.length > 0) {
    return groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0) * 100;
  }
  return seg.segment.totalMultiplier * 100;
}

function getSegmentHitCount(seg: SkillSegmentResult): number {
  const groups = seg.result.perGroupResults;
  if (groups && groups.length > 0) {
    return groups.reduce((acc, g) => acc + (g.hitCount ?? 1), 0);
  }
  return seg.segment.hitCount;
}

function getSummarySetMultPct(item: HeroSkillResultItem, ss: SkillSegmentSummarySetResult): number {
  const segMap = new Map(item.segments.map((s) => [s.segment.id, s]));
  let total = 0;
  for (const sid of ss.segmentIds) {
    const seg = segMap.get(sid);
    if (seg) total += getSegmentMultPct(seg);
  }
  return total > 0 ? total : ss.totalMultiplier * 100;
}

function getActivePerGroupInfo(item: DisplaySkillResultItem): {
  segmentId: string | null;
  segmentLabel: string | null;
  groups: DamageGroupResult[];
  hasElemZoneDiff: boolean;
} {
  let segmentId: string | null = null;
  let segmentLabel: string | null = null;
  let groups: DamageGroupResult[] = item.result.perGroupResults ?? [];

  if (isHeroItem(item) && item.segments.length > 0) {
    const matched =
      props.selectedSkillId === item.skillId && props.selectedSegmentId
        ? item.segments.find((s) => s.segment.id === props.selectedSegmentId)
        : undefined;
    const activeSeg = matched ?? item.segments[0];
    if (activeSeg?.result.perGroupResults && activeSeg.result.perGroupResults.length > 0) {
      segmentId = activeSeg.segment.id;
      segmentLabel = activeSeg.segment.label;
      groups = activeSeg.result.perGroupResults;
    }
  }

  const firstElemZone = groups[0]?.breakdown.elemZone ?? 1;
  const hasElemZoneDiff =
    groups.length > 1 &&
    groups.some((g) => Math.abs(g.breakdown.elemZone - firstElemZone) > 0.001);

  return { segmentId, segmentLabel, groups, hasElemZoneDiff };
}

function getFooterResult(item: DisplaySkillResultItem): DamageResult {
  if (!isHeroItem(item) || item.segments.length === 0) return item.result;
  if (props.selectedSkillId === item.skillId && props.selectedSegmentId) {
    const match = item.segments.find((s) => s.segment.id === props.selectedSegmentId);
    if (match) return match.result;
  }
  return item.segments[0].result;
}

function getStackUnit(seg: SkillSegmentResult): string {
  const opts = seg.segment.overdriveTrigger?.elementOptions ?? [];
  return opts.some((o) => o.consumptionMode === 'per-mark') ? '枚' : '层';
}

function formatNum(val: number): string {
  return Math.round(val).toLocaleString('zh-CN');
}
</script>

<template>
  <div class="space-y-2">
    <!-- Quick Skill Filter Pills (Hero skills) -->
    <div
      v-if="activeActor === 'hero' && items.length > 1"
      class="flex flex-wrap items-center gap-1"
      role="group"
      aria-label="按技能快捷筛选"
    >
      <button
        type="button"
        class="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer"
        :class="
          activeSkillFilter === 'all'
            ? 'border-sky-500 bg-sky-500/15 text-sky-800 dark:border-cyan-400 dark:bg-cyan-500/20 dark:text-cyan-200'
            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-800/50 dark:text-slate-300 dark:hover:border-slate-600'
        "
        :aria-pressed="activeSkillFilter === 'all'"
        @click="selectSkillFilter('all')"
      >
        全部 ({{ items.length }})
      </button>
      <button
        v-for="sk in items"
        :key="`filter-${sk.skillId}`"
        type="button"
        class="rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1"
        :class="
          activeSkillFilter === sk.skillId
            ? 'border-sky-500 bg-sky-500/15 text-sky-800 dark:border-cyan-400 dark:bg-cyan-500/20 dark:text-cyan-200'
            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-800/50 dark:text-slate-300 dark:hover:border-slate-600'
        "
        :title="sk.skillName"
        :aria-pressed="activeSkillFilter === sk.skillId"
        @click="selectSkillFilter(sk.skillId)"
      >
        <span>{{ isHeroItem(sk) && sk.skillType ? sk.skillType : sk.skillName }}</span>
        <span
          v-if="isHeroItem(sk) && sk.segments.length > 1"
          class="text-[10px] opacity-70 tabular-nums"
        >
          {{ sk.segments.length }}段
        </span>
      </button>
    </div>

    <div
      v-for="item in visibleItems"
      :key="item.skillId"
      role="button"
      tabindex="0"
      :aria-pressed="selectedSkillId === item.skillId"
      class="rounded-xl border p-2.5 transition-colors cursor-pointer min-w-0"
      :class="
        selectedSkillId === item.skillId
          ? 'border-sky-500 bg-sky-50/60 dark:border-sky-500 dark:bg-sky-950/30 shadow-sm'
          : 'border-slate-200 bg-slate-50/70 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-800/45 dark:hover:border-slate-600'
      "
      @click="handleCardClick(item)"
      @keydown.enter="handleCardClick(item)"
      @keydown.space.prevent="handleCardClick(item)"
    >
      <!-- Top Row: Skill Title, Badges, Inline Level -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5 min-w-0">
          <n-tag
            v-if="isHeroItem(item) && item.skillType"
            size="tiny"
            :bordered="false"
            type="info"
          >
            {{ item.skillType }}
          </n-tag>
          <span class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {{ item.skillName }}
          </span>
          <n-tag
            size="tiny"
            :type="TRACK_LABELS[getFooterResult(item).track]?.type ?? 'default'"
          >
            {{ TRACK_LABELS[getFooterResult(item).track]?.label ?? getFooterResult(item).track }}
          </n-tag>

          <n-tag
            v-if="isHeroItem(item) && item.hasOverdriveTrigger"
            size="tiny"
            type="warning"
            :bordered="false"
          >
            ⚡ 含超限触发
          </n-tag>

          <!-- Clickable Pending / Partial Badge -->
          <button
            v-if="item.verificationStatus === 'pending' || item.verificationStatus === 'partial'"
            type="button"
            class="inline-flex items-center gap-1 rounded border border-amber-400 bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-200 dark:border-amber-600 dark:bg-amber-950/80 dark:text-amber-300 dark:hover:bg-amber-900/70 cursor-pointer"
            :aria-expanded="Boolean(expandedOverrideIds[item.skillId])"
            @click.stop="toggleOverrideExpand(item.skillId)"
          >
            <span>{{ item.verificationStatus === 'pending' ? '待核 · 点击改写' : '部分待核 · 改写' }}</span>
          </button>

          <button
            v-else-if="hasCustomOverride(item.skillId)"
            type="button"
            class="inline-flex items-center rounded border border-sky-400 bg-sky-100 px-1.5 py-0.5 text-[11px] text-sky-800 dark:border-sky-600 dark:bg-sky-950/70 dark:text-sky-300 cursor-pointer"
            @click.stop="toggleOverrideExpand(item.skillId)"
          >
            已覆写倍率/段数
          </button>
        </div>

        <div class="flex items-center gap-1.5 shrink-0" @click.stop>
          <n-button
            v-if="!isHeroItem(item) || item.segments.length === 0"
            size="tiny"
            secondary
            type="primary"
            @click="emit('addPetSkillToCombo', { skillId: item.skillId })"
          >
            + 连招
          </n-button>
          <span class="text-[11px] text-slate-600 dark:text-slate-400">Lv</span>
          <n-input-number
            size="tiny"
            class="w-[84px] tabular-nums"
            :min="1"
            :max="activeActor === 'hero' ? 12 : 5"
            :value="item.level"
            :aria-label="`${item.skillName} 技能等级`"
            @update:value="(v) => v !== null && emit('update:skillLevel', {
              actor: activeActor,
              skillId: item.skillId,
              level: v,
            })"
          />
        </div>
      </div>

      <!-- Data-Driven Skill Conditional Branches Bar (Marks / Constellation / Multi-Tier) -->
      <div
        v-if="getSkillBranchStates(item.skillId).length > 0"
        class="mt-2 space-y-1.5"
        @click.stop
      >
        <div
          v-for="st in getSkillBranchStates(item.skillId)"
          :key="st.branch.id"
          class="rounded-lg border p-2 space-y-1.5 transition-colors"
          :class="
            st.active
              ? 'border-emerald-400/75 bg-emerald-50/55 dark:border-emerald-700/70 dark:bg-emerald-950/30'
              : 'border-amber-300/80 bg-amber-50/60 dark:border-amber-700/70 dark:bg-amber-950/30'
          "
        >
          <div class="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
            <div class="flex flex-wrap items-center gap-1.5 min-w-0">
              <span class="font-medium text-slate-900 dark:text-slate-100">
                {{ st.branch.label }}
              </span>
              <n-tag
                size="tiny"
                :type="st.active ? 'success' : 'default'"
                :bordered="false"
              >
                {{ st.active ? '已触发' : '未触发' }}
              </n-tag>
              <n-tooltip v-if="st.branch.description || st.branch.sourceText">
                <template #trigger>
                  <span
                    class="text-[10px] text-amber-700 dark:text-amber-300 underline decoration-dotted cursor-help"
                    :title="st.branch.description || st.branch.sourceText"
                  >
                    说明
                  </span>
                </template>
                {{ st.branch.description || st.branch.sourceText }}
              </n-tooltip>
            </div>
            <span class="text-[10px] text-slate-600 dark:text-slate-300 tabular-nums">
              {{ st.statusText }}
            </span>
          </div>

          <n-radio-group
            v-if="st.mode === 'toggle'"
            size="small"
            :value="st.overrideValue"
            @update:value="(val) => setBranchOverride(item.skillId, st.branch, String(val))"
          >
            <n-radio-button value="auto" class="text-[11px]">
              自动 ({{ st.autoTriggered ? '触发' : '未触发' }})
            </n-radio-button>
            <n-radio-button value="on" class="text-[11px]">
              强制触发
            </n-radio-button>
            <n-radio-button value="off" class="text-[11px]">
              强制关闭
            </n-radio-button>
          </n-radio-group>

          <n-radio-group
            v-else
            size="small"
            :value="st.overrideValue"
            @update:value="(val) => setBranchOverride(item.skillId, st.branch, String(val))"
          >
            <n-radio-button value="auto" class="text-[11px]">
              自动
            </n-radio-button>
            <n-radio-button
              v-for="ch in st.branch.choices ?? []"
              :key="ch.value"
              :value="ch.value"
              class="text-[11px]"
            >
              {{ getChoiceOptionLabel(ch, item.level) }}
            </n-radio-button>
          </n-radio-group>
        </div>
      </div>

      <!-- HERO SEGMENTS VIEW -->
      <template v-if="isHeroItem(item) && item.segments.length > 0">
        <!-- Mutually-Exclusive Form Summary Sets (e.g. 普攻全套 vs 强化重击全套) -->
        <div
          v-if="item.segmentSummarySets.length > 0"
          class="mt-2 space-y-1"
          @click.stop
        >
          <div class="text-[10px] font-medium text-slate-500 dark:text-slate-400">
            互斥形态全套汇总（不跨形态混加）
          </div>
          <div class="grid grid-cols-1 gap-1">
            <div
              v-for="ss in item.segmentSummarySets"
              :key="ss.id"
              class="rounded-lg border px-2 py-1.5 space-y-1"
              :class="
                ss.isDefaultForm
                  ? 'border-sky-300/80 bg-white/90 dark:border-sky-800/80 dark:bg-slate-900/80'
                  : 'border-violet-300/80 bg-violet-50/50 dark:border-violet-800/70 dark:bg-violet-950/25'
              "
            >
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {{ ss.label }}
                  </span>
                  <n-tag
                    size="tiny"
                    :bordered="false"
                    :type="ss.isDefaultForm ? 'info' : 'warning'"
                    class="tabular-nums"
                  >
                    {{ getSummarySetMultPct(item, ss).toFixed(1) }}%
                  </n-tag>
                  <n-tooltip v-if="ss.notes">
                    <template #trigger>
                      <span
                        class="text-[10px] text-amber-700 dark:text-amber-300 underline decoration-dotted cursor-help"
                        :title="ss.notes"
                      >
                        说明
                      </span>
                    </template>
                    {{ ss.notes }}
                  </n-tooltip>
                </div>
                <n-button
                  size="tiny"
                  secondary
                  type="primary"
                  @click="emit('addSummarySetToCombo', { skillId: item.skillId, summarySetId: ss.id })"
                >
                  + 连招
                </n-button>
              </div>
              <div class="grid grid-cols-3 gap-2 text-[11px] tabular-nums">
                <div>
                  <span class="text-slate-500 dark:text-slate-400">不暴 </span>
                  <strong class="text-slate-800 dark:text-slate-200">{{ formatNum(ss.nonCrit) }}</strong>
                </div>
                <div>
                  <span class="text-slate-500 dark:text-slate-400">暴击 </span>
                  <strong class="text-amber-600 dark:text-amber-400">{{ formatNum(ss.crit) }}</strong>
                </div>
                <div>
                  <span class="text-sky-700 dark:text-sky-300">期望 </span>
                  <strong class="text-sky-700 dark:text-sky-300">{{ formatNum(ss.expected) }}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Single-Segment Prominent Card View (e.g. 星决技) -->
        <div v-if="item.segments.length === 1" class="mt-2 space-y-1.5">
          <div
            v-for="seg in item.segments"
            :key="seg.segment.id"
            role="button"
            tabindex="0"
            :aria-pressed="selectedSkillId === item.skillId && selectedSegmentId === seg.segment.id"
            class="rounded-lg border px-2.5 py-2 transition-colors cursor-pointer space-y-1.5"
            :class="
              selectedSkillId === item.skillId && selectedSegmentId === seg.segment.id
                ? 'border-cyan-500 bg-cyan-50/80 dark:border-cyan-400 dark:bg-cyan-950/40 shadow-sm'
                : 'border-slate-200/90 bg-white/85 hover:border-slate-300 dark:border-slate-700/80 dark:bg-slate-900/75 dark:hover:border-slate-600'
            "
            @click.stop="handleSegmentClick(item.skillId, seg.segment.id)"
            @keydown.enter.stop="handleSegmentClick(item.skillId, seg.segment.id)"
            @keydown.space.prevent.stop="handleSegmentClick(item.skillId, seg.segment.id)"
          >
            <div class="flex flex-wrap items-center justify-between gap-1.5">
              <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                <span class="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {{ seg.segment.label }}
                </span>
                <span class="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-slate-700 dark:text-slate-200">
                  {{ getSegmentMultPct(seg).toFixed(1) }}%
                </span>
                <n-tooltip v-if="seg.segment.hitCountConfidence === 'estimated'">
                  <template #trigger>
                    <span
                      class="rounded border border-slate-300/80 dark:border-slate-600/80 bg-slate-100/70 dark:bg-slate-800/70 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-500 dark:text-slate-400 cursor-help"
                      :title="seg.segment.notes || '多段命中段数由同组总倍率估算拆分'"
                    >
                      约{{ getSegmentHitCount(seg) }} hit
                    </span>
                  </template>
                  {{ seg.segment.notes || '多段命中段数由同组总倍率估算拆分' }}
                </n-tooltip>
                <n-tooltip v-else-if="seg.segment.notes">
                  <template #trigger>
                    <span
                      class="rounded bg-slate-100/80 dark:bg-slate-800/80 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:text-slate-300 cursor-help"
                      :title="seg.segment.notes"
                    >
                      {{ getSegmentHitCount(seg) }} hit
                    </span>
                  </template>
                  {{ seg.segment.notes }}
                </n-tooltip>
                <span
                  v-else
                  class="rounded bg-slate-100/80 dark:bg-slate-800/80 px-1.5 py-0.5 text-[10px] tabular-nums text-slate-600 dark:text-slate-300"
                >
                  {{ getSegmentHitCount(seg) }} hit
                </span>
                <n-tag size="tiny" :bordered="false">
                  {{ seg.segment.elements.join('/') }}
                </n-tag>
                <span
                  v-if="seg.segment.overdriveTrigger && seg.overdriveResults"
                  class="rounded border border-amber-400/70 bg-amber-100/80 dark:border-amber-600/70 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 dark:text-amber-200"
                >
                  ⚡ {{ seg.overdriveResults.map((o) => `${o.element}超限×${o.triggerCount}`).join(' + ') }}
                </span>
              </div>

              <div class="flex items-center gap-1 shrink-0" @click.stop>
                <button
                  type="button"
                  class="rounded border border-slate-300/80 dark:border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-600 hover:text-sky-700 hover:border-sky-400 dark:text-slate-300 dark:hover:text-cyan-300 cursor-pointer"
                  @click="emit('inspectSegment', { skillId: item.skillId, segmentId: seg.segment.id })"
                >
                  拆解
                </button>
                <n-button
                  size="tiny"
                  secondary
                  type="primary"
                  :aria-label="`将 ${item.skillName} ${seg.segment.label} 加入连招`"
                  @click="handleAddSegment(item.skillId, seg)"
                >
                  + 连招
                </n-button>
              </div>
            </div>

            <div v-if="!seg.segment.hasNativeGroups" class="text-[11px] text-amber-700 dark:text-amber-300">
              无原生直伤倍率组（仅削韧/条件机制，可按需使用手动倍率估算）
            </div>
            <div v-else class="grid grid-cols-3 gap-2">
              <div class="rounded-lg bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-700/60 px-2 py-1.5">
                <div class="text-[10px] text-slate-500 dark:text-slate-400">不暴</div>
                <div class="text-sm sm:text-base font-semibold tabular-nums text-slate-800 dark:text-slate-200">
                  {{ formatNum(seg.result.nonCrit) }}
                </div>
              </div>
              <div class="rounded-lg bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-700/60 px-2 py-1.5">
                <div class="text-[10px] text-slate-500 dark:text-slate-400">暴击</div>
                <div class="text-sm sm:text-base font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                  {{ formatNum(seg.result.crit) }}
                </div>
              </div>
              <div class="rounded-lg bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/70 px-2 py-1.5">
                <div class="text-[10px] text-sky-700 dark:text-sky-300 font-medium">直伤期望</div>
                <div class="text-sm sm:text-base font-bold tabular-nums text-sky-700 dark:text-sky-300">
                  {{ formatNum(seg.result.expected) }}
                </div>
              </div>
            </div>

            <!-- Attached Overdrive Damage & Controls -->
            <div
              v-if="seg.segment.overdriveTrigger && seg.overdriveResults && seg.overdriveResults.length > 0"
              class="rounded-md border border-amber-300/75 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 px-2 py-1.5 space-y-1 text-[11px]"
              @click.stop
            >
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-semibold text-amber-900 dark:text-amber-200">触发超限伤害</span>
                  <div
                    v-if="seg.segment.overdriveTrigger.multiElementMode === 'exclusive'"
                    class="inline-flex items-center rounded border border-amber-300 dark:border-amber-700 overflow-hidden"
                    role="group"
                    :aria-label="`${seg.segment.label} 消耗印记属性`"
                  >
                    <button
                      v-for="opt in seg.segment.overdriveTrigger.elementOptions"
                      :key="opt.element"
                      type="button"
                      class="px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer"
                      :class="
                        (seg.selectedOverdriveElement ?? seg.segment.overdriveTrigger.element) === opt.element
                          ? 'bg-amber-500 text-white dark:bg-amber-600'
                          : 'bg-white/80 text-slate-700 hover:bg-amber-100 dark:bg-slate-900/80 dark:text-slate-300 dark:hover:bg-amber-950/60'
                      "
                      @click="emit('setSegmentOverdriveConfig', {
                        skillId: item.skillId,
                        segmentId: seg.segment.id,
                        opts: { element: opt.element },
                      })"
                    >
                      {{ opt.element }}
                    </button>
                  </div>
                  <div
                    v-if="seg.segment.overdriveTrigger.maxMarkStacks > 1"
                    class="inline-flex items-center gap-1"
                  >
                    <span class="text-[10px] text-amber-800 dark:text-amber-300">印记</span>
                    <div
                      class="inline-flex items-center rounded border border-amber-300 dark:border-amber-700 overflow-hidden"
                      role="group"
                      :aria-label="`${seg.segment.label} 消耗印记数量`"
                    >
                      <button
                        v-for="st in seg.segment.overdriveTrigger.maxMarkStacks"
                        :key="st"
                        type="button"
                        class="px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition-colors cursor-pointer"
                        :class="
                          (seg.selectedOverdriveStacks ?? seg.segment.overdriveTrigger.defaultMarkStacks) === st
                            ? 'bg-amber-500 text-white dark:bg-amber-600'
                            : 'bg-white/80 text-slate-700 hover:bg-amber-100 dark:bg-slate-900/80 dark:text-slate-300 dark:hover:bg-amber-950/60'
                        "
                        @click="emit('setSegmentOverdriveConfig', {
                          skillId: item.skillId,
                          segmentId: seg.segment.id,
                          opts: { stacks: st },
                        })"
                      >
                        {{ st }}{{ getStackUnit(seg) }}
                      </button>
                    </div>
                  </div>
                  <span
                    v-else
                    class="rounded bg-amber-200/70 dark:bg-amber-900/60 px-1.5 py-0.5 text-[10px] tabular-nums text-amber-900 dark:text-amber-200"
                    :title="seg.segment.overdriveTrigger.sourceText"
                  >
                    固定 1{{ getStackUnit(seg) }}
                  </span>
                </div>
                <div
                  v-if="seg.combinedWithOverdrive"
                  class="tabular-nums font-bold text-amber-900 dark:text-amber-200"
                >
                  含超限总期望 {{ formatNum(seg.combinedWithOverdrive.expected) }}
                </div>
              </div>
              <div
                v-for="(od, odIdx) in seg.overdriveResults"
                :key="`${od.element}-${odIdx}`"
                class="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-slate-700 dark:text-slate-200"
              >
                <span class="font-medium text-amber-800 dark:text-amber-300">
                  {{ od.element }}超限 ({{ od.stacks }}层{{ od.triggerCount > 1 ? ` ×${od.triggerCount}` : '' }})
                </span>
                <div class="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                  <span>不暴 {{ formatNum(od.burstResult.nonCrit * od.triggerCount) }}</span>
                  <span class="text-amber-600 dark:text-amber-400">会心 {{ formatNum(od.burstResult.crit * od.triggerCount) }}</span>
                  <span class="font-semibold text-sky-700 dark:text-sky-300">期望 {{ formatNum(od.burstResult.expected * od.triggerCount) }}</span>
                  <span
                    v-if="od.followupResult"
                    class="text-rose-700 dark:text-rose-300 font-medium"
                  >
                    + {{ od.followupKind === 'fireOverdriveBurn' ? '火灼烧6跳' : '光30%真伤' }} {{ formatNum(od.followupResult.expected * od.triggerCount) }}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Multi-Segment Compact Collapsible Table View -->
        <div v-else class="mt-2 space-y-1" @click.stop>
          <div class="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
            <button
              v-if="isCollapsibleSegmentList(item)"
              type="button"
              class="flex-1 flex items-center justify-between gap-2 rounded-md border border-slate-200/90 dark:border-slate-700/80 bg-white/75 dark:bg-slate-900/60 px-2 py-1 text-[11px] font-medium text-slate-700 hover:border-sky-400 dark:text-slate-200 dark:hover:border-cyan-500 transition-colors cursor-pointer"
              :aria-expanded="isSegmentListExpanded(item)"
              @click="toggleSegmentListExpand(item)"
            >
              <span>招式分段明细（{{ item.segments.length }} 段 · 点击展开可单段拆解/加连招）</span>
              <span class="shrink-0 text-sky-700 dark:text-cyan-400 tabular-nums">
                {{ isSegmentListExpanded(item) ? '收起 ▴' : `展开 ${item.segments.length} 段 ▾` }}
              </span>
            </button>
            <template v-else>
              <span>招式分段列表（点击任意分段可选中/拆解）</span>
              <span class="tabular-nums">{{ item.segments.length }} 段</span>
            </template>
          </div>

          <div
            v-if="isSegmentListExpanded(item)"
            class="rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white/85 dark:bg-slate-900/75 divide-y divide-slate-200/75 dark:divide-slate-800/90 overflow-hidden"
          >
            <!-- Compact Table Header -->
            <div class="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50/90 dark:bg-slate-800/60 text-[10px] font-medium text-slate-500 dark:text-slate-400">
              <span>分段 / 倍率</span>
              <div class="flex items-center gap-2 shrink-0">
                <span class="hidden sm:inline w-14 text-right">不暴</span>
                <span class="w-14 text-right">暴击</span>
                <span class="w-14 text-right text-sky-700 dark:text-sky-300">期望</span>
                <span class="w-[74px] text-right">操作</span>
              </div>
            </div>

            <!-- Compact Segment Rows -->
            <div
              v-for="seg in item.segments"
              :key="seg.segment.id"
              role="button"
              tabindex="0"
              :aria-pressed="selectedSkillId === item.skillId && selectedSegmentId === seg.segment.id"
              class="px-2 py-1.5 transition-colors cursor-pointer space-y-1.5"
              :class="
                selectedSkillId === item.skillId && selectedSegmentId === seg.segment.id
                  ? 'bg-cyan-50/85 dark:bg-cyan-950/40'
                  : 'hover:bg-slate-50/90 dark:hover:bg-slate-800/50'
              "
              @click.stop="handleSegmentClick(item.skillId, seg.segment.id)"
              @keydown.enter.stop="handleSegmentClick(item.skillId, seg.segment.id)"
              @keydown.space.prevent.stop="handleSegmentClick(item.skillId, seg.segment.id)"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="min-w-0 flex-1">
                  <div class="flex flex-wrap items-center gap-1">
                    <span class="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {{ seg.segment.label }}
                    </span>
                    <span class="rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.2 text-[10px] font-medium tabular-nums text-slate-700 dark:text-slate-200">
                      {{ getSegmentMultPct(seg).toFixed(1) }}%
                    </span>
                    <n-tooltip v-if="seg.segment.hitCountConfidence === 'estimated'">
                      <template #trigger>
                        <span
                          class="rounded border border-slate-300/80 dark:border-slate-600/80 px-1 text-[10px] tabular-nums text-slate-500 dark:text-slate-400 cursor-help"
                          :title="seg.segment.notes || '多段命中段数由同组总倍率估算拆分'"
                        >
                          约{{ getSegmentHitCount(seg) }}h
                        </span>
                      </template>
                      {{ seg.segment.notes || '多段命中段数由同组总倍率估算拆分' }}
                    </n-tooltip>
                    <n-tooltip v-else-if="seg.segment.notes">
                      <template #trigger>
                        <span
                          class="rounded bg-slate-100/80 dark:bg-slate-800/80 px-1 text-[10px] tabular-nums text-slate-600 dark:text-slate-300 cursor-help"
                          :title="seg.segment.notes"
                        >
                          {{ getSegmentHitCount(seg) }}h
                        </span>
                      </template>
                      {{ seg.segment.notes }}
                    </n-tooltip>
                    <span
                      v-else
                      class="rounded bg-slate-100/80 dark:bg-slate-800/80 px-1 text-[10px] tabular-nums text-slate-600 dark:text-slate-300"
                    >
                      {{ getSegmentHitCount(seg) }}h
                    </span>
                    <n-tag size="tiny" :bordered="false">
                      {{ seg.segment.elements.join('/') }}
                    </n-tag>
                    <span
                      v-if="seg.segment.overdriveTrigger && seg.overdriveResults"
                      class="rounded border border-amber-400/70 bg-amber-100/80 dark:border-amber-600/70 dark:bg-amber-950/60 px-1 text-[10px] font-medium text-amber-900 dark:text-amber-200"
                    >
                      ⚡{{ seg.overdriveResults.map((o) => `${o.element}×${o.triggerCount}`).join('+') }}
                    </span>
                  </div>
                </div>

                <div v-if="!seg.segment.hasNativeGroups" class="flex items-center gap-1.5 shrink-0" @click.stop>
                  <span class="text-[10px] text-amber-700 dark:text-amber-300">无原生直伤</span>
                  <n-button
                    size="tiny"
                    secondary
                    type="primary"
                    :aria-label="`将 ${item.skillName} ${seg.segment.label} 加入连招`"
                    @click="handleAddSegment(item.skillId, seg)"
                  >
                    + 连招
                  </n-button>
                </div>
                <div v-else class="flex items-center gap-2 shrink-0 text-xs tabular-nums">
                  <span class="hidden sm:inline w-14 text-right text-slate-700 dark:text-slate-300">
                    {{ formatNum(seg.result.nonCrit) }}
                  </span>
                  <span class="w-14 text-right text-amber-600 dark:text-amber-400">
                    {{ formatNum(seg.result.crit) }}
                  </span>
                  <span class="w-14 text-right font-bold text-sky-700 dark:text-sky-300">
                    {{ formatNum(seg.result.expected) }}
                  </span>
                  <div class="w-[74px] flex items-center justify-end gap-1" @click.stop>
                    <button
                      type="button"
                      class="rounded border border-slate-300/80 dark:border-slate-700 px-1 py-0.5 text-[10px] text-slate-500 hover:text-sky-700 hover:border-sky-400 dark:text-slate-400 dark:hover:text-cyan-300 cursor-pointer"
                      :title="`查看 ${seg.segment.label} 乘区拆解`"
                      @click="emit('inspectSegment', { skillId: item.skillId, segmentId: seg.segment.id })"
                    >
                      拆
                    </button>
                    <button
                      type="button"
                      class="rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300 dark:hover:bg-cyan-500/25 cursor-pointer"
                      :aria-label="`将 ${item.skillName} ${seg.segment.label} 加入连招`"
                      @click="handleAddSegment(item.skillId, seg)"
                    >
                      +连招
                    </button>
                  </div>
                </div>
              </div>

              <!-- Attached Overdrive Damage & Controls (only for segments with overdriveTrigger) -->
              <div
                v-if="seg.segment.overdriveTrigger && seg.overdriveResults && seg.overdriveResults.length > 0"
                class="rounded-md border border-amber-300/75 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 px-2 py-1 space-y-1 text-[11px]"
                @click.stop
              >
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="font-semibold text-amber-900 dark:text-amber-200">触发超限</span>
                    <div
                      v-if="seg.segment.overdriveTrigger.multiElementMode === 'exclusive'"
                      class="inline-flex items-center rounded border border-amber-300 dark:border-amber-700 overflow-hidden"
                      role="group"
                      :aria-label="`${seg.segment.label} 消耗印记属性`"
                    >
                      <button
                        v-for="opt in seg.segment.overdriveTrigger.elementOptions"
                        :key="opt.element"
                        type="button"
                        class="px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer"
                        :class="
                          (seg.selectedOverdriveElement ?? seg.segment.overdriveTrigger.element) === opt.element
                            ? 'bg-amber-500 text-white dark:bg-amber-600'
                            : 'bg-white/80 text-slate-700 hover:bg-amber-100 dark:bg-slate-900/80 dark:text-slate-300 dark:hover:bg-amber-950/60'
                        "
                        @click="emit('setSegmentOverdriveConfig', {
                          skillId: item.skillId,
                          segmentId: seg.segment.id,
                          opts: { element: opt.element },
                        })"
                      >
                        {{ opt.element }}
                      </button>
                    </div>
                    <div
                      v-if="seg.segment.overdriveTrigger.maxMarkStacks > 1"
                      class="inline-flex items-center gap-1"
                    >
                      <span class="text-[10px] text-amber-800 dark:text-amber-300">印记</span>
                      <div
                        class="inline-flex items-center rounded border border-amber-300 dark:border-amber-700 overflow-hidden"
                        role="group"
                        :aria-label="`${seg.segment.label} 消耗印记数量`"
                      >
                        <button
                          v-for="st in seg.segment.overdriveTrigger.maxMarkStacks"
                          :key="st"
                          type="button"
                          class="px-1.5 py-0.5 text-[10px] font-medium tabular-nums transition-colors cursor-pointer"
                          :class="
                            (seg.selectedOverdriveStacks ?? seg.segment.overdriveTrigger.defaultMarkStacks) === st
                              ? 'bg-amber-500 text-white dark:bg-amber-600'
                              : 'bg-white/80 text-slate-700 hover:bg-amber-100 dark:bg-slate-900/80 dark:text-slate-300 dark:hover:bg-amber-950/60'
                          "
                          @click="emit('setSegmentOverdriveConfig', {
                            skillId: item.skillId,
                            segmentId: seg.segment.id,
                            opts: { stacks: st },
                          })"
                        >
                          {{ st }}{{ getStackUnit(seg) }}
                        </button>
                      </div>
                    </div>
                    <span
                      v-else
                      class="rounded bg-amber-200/70 dark:bg-amber-900/60 px-1.5 py-0.5 text-[10px] tabular-nums text-amber-900 dark:text-amber-200"
                      :title="seg.segment.overdriveTrigger.sourceText"
                    >
                      固定 1{{ getStackUnit(seg) }}
                    </span>
                    <n-tooltip v-if="seg.segment.overdriveTrigger.conditionalNote || seg.segment.overdriveTrigger.confidence === 'inferred'">
                      <template #trigger>
                        <span
                          class="rounded border border-amber-400/60 px-1 text-[10px] text-amber-800 dark:text-amber-300 cursor-help"
                          :title="seg.segment.overdriveTrigger.conditionalNote || seg.segment.overdriveTrigger.notes || seg.segment.overdriveTrigger.sourceText"
                        >
                          {{ seg.segment.overdriveTrigger.confidence === 'inferred' ? '推测' : '条件' }}
                        </span>
                      </template>
                      {{ seg.segment.overdriveTrigger.conditionalNote || seg.segment.overdriveTrigger.notes || seg.segment.overdriveTrigger.sourceText }}
                    </n-tooltip>
                  </div>
                  <div
                    v-if="seg.combinedWithOverdrive"
                    class="tabular-nums font-bold text-amber-900 dark:text-amber-200"
                  >
                    含超限期望 {{ formatNum(seg.combinedWithOverdrive.expected) }}
                  </div>
                </div>
                <div
                  v-for="(od, odIdx) in seg.overdriveResults"
                  :key="`${od.element}-${odIdx}`"
                  class="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[10px] tabular-nums text-slate-700 dark:text-slate-200"
                >
                  <span class="font-medium text-amber-800 dark:text-amber-300">
                    {{ od.element }}超限 ({{ od.stacks }}层{{ od.triggerCount > 1 ? ` ×${od.triggerCount}` : '' }})
                  </span>
                  <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>不暴 {{ formatNum(od.burstResult.nonCrit * od.triggerCount) }}</span>
                    <span class="text-amber-600 dark:text-amber-400">会心 {{ formatNum(od.burstResult.crit * od.triggerCount) }}</span>
                    <span class="font-semibold text-sky-700 dark:text-sky-300">期望 {{ formatNum(od.burstResult.expected * od.triggerCount) }}</span>
                    <span
                      v-if="od.followupResult"
                      class="text-rose-700 dark:text-rose-300 font-medium"
                    >
                      + {{ od.followupKind === 'fireOverdriveBurn' ? '火灼烧6跳' : '光30%真伤' }} {{ formatNum(od.followupResult.expected * od.triggerCount) }}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="item.segmentNotes && isSegmentListExpanded(item)"
            class="rounded-md border border-slate-200 dark:border-slate-700/80 bg-slate-100/70 dark:bg-slate-800/50 px-2 py-1 text-[11px] text-slate-600 dark:text-slate-300"
          >
            注：{{ item.segmentNotes }}
          </div>
        </div>
      </template>

      <!-- PET SKILLS / FALLBACK WITHOUT SEGMENTS -->
      <div v-else class="mt-2 grid grid-cols-3 gap-2">
        <div class="rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-700/60 px-2 py-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">不暴</div>
          <div class="text-sm sm:text-base font-semibold tabular-nums text-slate-800 dark:text-slate-200">
            {{ formatNum(item.result.nonCrit) }}
          </div>
        </div>
        <div class="rounded-lg bg-white/80 dark:bg-slate-900/70 border border-slate-200/70 dark:border-slate-700/60 px-2 py-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">暴击</div>
          <div class="text-sm sm:text-base font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {{ formatNum(item.result.crit) }}
          </div>
        </div>
        <div class="rounded-lg bg-white/90 dark:bg-slate-900/90 border border-sky-200 dark:border-sky-800/70 px-2 py-1.5">
          <div class="text-[11px] text-sky-700 dark:text-sky-300 font-medium">期望伤害</div>
          <div class="text-sm sm:text-base font-bold tabular-nums text-sky-700 dark:text-sky-300">
            {{ formatNum(item.result.expected) }}
          </div>
        </div>
      </div>

      <!-- Shield Split & Poise & Raw Per-Hit Toggle -->
      <div class="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-0.5 tabular-nums">
          <span v-if="enemyConfig.shield > 0">
            期望破盾 <strong class="text-cyan-700 dark:text-cyan-300">{{ formatNum(getFooterResult(item).shieldDamageExpected) }}</strong>
            / 溢出血量 <strong class="text-rose-700 dark:text-rose-300">{{ formatNum(getFooterResult(item).hpDamageExpected) }}</strong>
          </span>
          <span v-if="getFooterResult(item).poiseDamage > 0">
            削韧值 <strong class="text-amber-700 dark:text-amber-300">{{ formatNum(getFooterResult(item).poiseDamage) }}</strong>
          </span>
          <span class="tabular-nums">
            暴率 {{ (getFooterResult(item).breakdown.effectiveCritRate * 100).toFixed(1) }}% · 暴伤 {{ (getFooterResult(item).breakdown.effectiveCritDmg * 100).toFixed(1) }}%
          </span>
        </div>

        <div class="flex items-center gap-2" @click.stop>
          <button
            v-if="getActivePerGroupInfo(item).groups.length > 0"
            type="button"
            class="text-[11px] text-sky-700 hover:underline dark:text-sky-400 cursor-pointer"
            @click="toggleGroupsExpand(item.skillId)"
          >
            {{
              expandedGroupIds[item.skillId]
                ? '收起逐 hit 明细'
                : `查看逐 hit 明细 (${getActivePerGroupInfo(item).groups.length}组)`
            }}
          </button>
          <button
            v-if="item.verificationStatus !== 'pending' && item.verificationStatus !== 'partial'"
            type="button"
            class="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
            @click="toggleOverrideExpand(item.skillId)"
          >
            {{ expandedOverrideIds[item.skillId] ? '收起改写' : '改写倍率' }}
          </button>
        </div>
      </div>

      <!-- Inline Pending/Override Editor -->
      <div
        v-if="expandedOverrideIds[item.skillId]"
        class="mt-2 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-white/90 dark:bg-slate-900/90 p-2 space-y-2"
        @click.stop
      >
        <div class="flex items-center justify-between gap-2 text-xs">
          <span class="font-medium text-amber-800 dark:text-amber-300">
            临时技能倍率 / 段数覆写
          </span>
          <n-button
            size="tiny"
            quaternary
            type="warning"
            @click="emit('update:skillOverride', { skillId: item.skillId, override: undefined })"
          >
            恢复默认
          </n-button>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-600 dark:text-slate-400">单段倍率覆写 (%)</span>
            <n-input-number
              size="tiny"
              class="w-28 tabular-nums"
              clearable
              :min="0"
              :step="10"
              :value="skillOverrides[item.skillId]?.totalMultiplier !== undefined ? Number((skillOverrides[item.skillId]!.totalMultiplier! * 100).toFixed(2)) : null"
              placeholder="默认"
              @update:value="(v) => patchOverride(item.skillId, { totalMultiplier: v === null ? undefined : v / 100 })"
            />
          </div>
          <div class="flex items-center justify-between gap-2">
            <span class="text-slate-600 dark:text-slate-400">单组命中段数 (hitCount)</span>
            <n-input-number
              size="tiny"
              class="w-28 tabular-nums"
              clearable
              :min="1"
              :max="50"
              :value="skillOverrides[item.skillId]?.hitCount ?? null"
              placeholder="1"
              @update:value="(v) => patchOverride(item.skillId, { hitCount: v === null ? undefined : v })"
            />
          </div>
        </div>
        <div class="text-[11px] text-slate-500 dark:text-slate-400">
          注：多段技能填入“单段倍率覆写”将替换各动作组倍率；仅单组技能时生效命中段数乘数。
        </div>
      </div>

      <!-- Collapsed-by-default Active-Segment Per-Hit Breakdown -->
      <div
        v-if="expandedGroupIds[item.skillId] && getActivePerGroupInfo(item).groups.length > 0"
        class="mt-2 max-h-56 calc-scroll-pane rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white/80 dark:bg-slate-900/80 divide-y divide-slate-200/70 dark:divide-slate-800 text-[11px]"
        @click.stop
      >
        <div
          v-if="getActivePerGroupInfo(item).segmentLabel"
          class="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50/90 dark:bg-slate-800/60 text-[10px] text-slate-500 dark:text-slate-400"
        >
          <span>当前分段：{{ getActivePerGroupInfo(item).segmentLabel }}（点击任意 hit 查看完整乘区）</span>
          <span>倍率 / 不暴 / 暴击 / 期望</span>
        </div>
        <button
          v-for="g in getActivePerGroupInfo(item).groups"
          :key="g.groupIndex"
          type="button"
          class="w-full flex items-center justify-between gap-2 px-2 py-1 text-left transition-colors cursor-pointer"
          :class="
            selectedSkillId === item.skillId && selectedGroupIndex === g.groupIndex
              ? 'bg-cyan-50/90 dark:bg-cyan-950/45'
              : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
          "
          :title="`点击在乘区拆解瀑布条查看 #${g.groupIndex} ${g.label}`"
          @click="emit('selectHitGroup', {
            skillId: item.skillId,
            segmentId: getActivePerGroupInfo(item).segmentId,
            groupIndex: g.groupIndex,
          })"
        >
          <div class="flex flex-wrap items-center gap-1 min-w-0">
            <span class="text-slate-400 tabular-nums">#{{ g.groupIndex }}</span>
            <span class="truncate text-slate-800 dark:text-slate-200">{{ g.label }}</span>
            <n-tag size="tiny" :bordered="false">{{ g.element }}</n-tag>
            <span
              v-if="(g.hitCount ?? 1) > 1"
              class="rounded bg-slate-100 dark:bg-slate-800 px-1 text-[10px] font-medium tabular-nums text-slate-600 dark:text-slate-300"
            >
              ×{{ g.hitCount }}
            </span>
            <span
              v-if="g.breakdown.counterCoeff !== 0"
              class="rounded px-1 text-[10px] font-semibold tabular-nums"
              :class="
                g.breakdown.counterCoeff > 0
                  ? 'bg-emerald-100/80 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-rose-100/80 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
              "
            >
              {{
                g.breakdown.counterCoeff > 0
                  ? `顺克+${Math.round(g.breakdown.counterCoeff * 100)}%`
                  : `逆克${Math.round(g.breakdown.counterCoeff * 100)}%`
              }}
            </span>
            <span
              v-if="getActivePerGroupInfo(item).hasElemZoneDiff"
              class="rounded bg-sky-100/70 dark:bg-sky-950/60 px-1 text-[10px] tabular-nums text-sky-700 dark:text-sky-300"
              :title="`属性增伤 ${(g.breakdown.attackerElemDmg3 * 100).toFixed(1)}% − 敌抗 ${(g.breakdown.targetElemRes3 * 100).toFixed(1)}%`"
            >
              属区×{{ g.breakdown.elemZone.toFixed(2) }}
            </span>
          </div>
          <div class="flex items-center gap-2 shrink-0 tabular-nums">
            <span
              class="text-slate-600 dark:text-slate-400"
              :title="
                (g.hitCount ?? 1) > 1
                  ? `单hit ${(g.breakdown.skillMult * 100).toFixed(1)}% × ${g.hitCount} = ${(g.breakdown.skillMult * (g.hitCount ?? 1) * 100).toFixed(1)}%`
                  : undefined
              "
            >
              {{ (g.breakdown.skillMult * (g.hitCount ?? 1) * 100).toFixed(1) }}%
            </span>
            <span class="text-slate-700 dark:text-slate-300">{{ formatNum(g.nonCrit) }}</span>
            <span class="text-amber-600 dark:text-amber-400">{{ formatNum(g.crit) }}</span>
            <span class="font-semibold text-sky-700 dark:text-sky-300">{{ formatNum(g.expected) }}</span>
          </div>
        </button>
      </div>
    </div>
  </div>
</template>
