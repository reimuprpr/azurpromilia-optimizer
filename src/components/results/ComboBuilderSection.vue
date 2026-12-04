<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  NButton,
  NCheckbox,
  NEmpty,
  NInputNumber,
  NSelect,
  NTag,
  type SelectGroupOption,
  type SelectOption,
} from 'naive-ui';
import { getHero, getPet } from '@/data/loader';
import {
  NINE_ELEMENTS,
  type ComboEntry,
  type ComboEntryResult,
  type ComboResult,
  type ElementName,
  type OverdriveTriggerMeta,
  type SkillOverrideInput,
  type SkillSegmentResult,
  type SpecialComboAction,
  type TeamConfig,
} from '@/engine';
import type { HeroSkillResultItem, PetSkillResultItem } from '@/stores/calculatorStore';

type StandaloneOdAction =
  | 'overdriveBurst'
  | 'fireOverdriveBurn'
  | 'lightMarkPeriodic'
  | 'lightOverdriveTrue';

const props = defineProps<{
  teamConfig: TeamConfig;
  comboEntries: ComboEntry[];
  comboResult: ComboResult;
  heroSkillResults: HeroSkillResultItem[];
  petSkillResults: PetSkillResultItem[];
  skillOverrides: Record<string, SkillOverrideInput>;
  selectedSkillId: string;
  selectedSegmentId: string | null;
  activeActor: 'hero' | 'pet';
}>();

const emit = defineEmits<{
  'update:comboEntries': [val: ComboEntry[]];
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
  addStandaloneOverdrive: [
    payload: {
      action: StandaloneOdAction;
      opts?: { element?: ElementName; stacks?: number; count?: number };
    },
  ];
}>();

const SPECIAL_ACTION_LABELS: Record<SpecialComboAction, string> = {
  overdriveBurst: '超限主爆发',
  fireOverdriveBurn: '火超限 · 烈焰 6跳灼烧',
  lightMarkPeriodic: '光印记 · 平和 5s周期伤',
  lightOverdriveTrue: '光超限 · 暴晒 真伤追击',
  counterParry: '精准反制削韧 (免等级压制)',
  coop2p: '2人星携 · 裂界轰鸣',
  coop3p: '3人星携 · 星辉裁决',
};

const STANDALONE_OD_ACTIONS: Array<{ value: StandaloneOdAction; label: string }> = [
  { value: 'overdriveBurst', label: '超限主爆发' },
  { value: 'fireOverdriveBurn', label: '火超限 6 跳灼烧' },
  { value: 'lightMarkPeriodic', label: '光印记 5s 周期' },
  { value: 'lightOverdriveTrue', label: '光超限真伤追击' },
];

const ELEMENT_BADGE_CLASSES: Record<ElementName, string> = {
  火: 'border-rose-400/70 bg-rose-500/15 text-rose-700 dark:text-rose-300',
  风: 'border-emerald-400/70 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  地: 'border-amber-500/70 bg-amber-500/15 text-amber-800 dark:text-amber-300',
  木: 'border-lime-500/70 bg-lime-500/15 text-lime-800 dark:text-lime-300',
  冰: 'border-cyan-400/70 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  水: 'border-sky-400/70 bg-sky-500/15 text-sky-700 dark:text-sky-300',
  雷: 'border-violet-400/70 bg-violet-500/15 text-violet-700 dark:text-violet-300',
  光: 'border-yellow-400/80 bg-yellow-400/20 text-yellow-800 dark:text-yellow-200',
  暗: 'border-purple-400/70 bg-purple-500/15 text-purple-700 dark:text-purple-300',
  无: 'border-slate-400/60 bg-slate-500/10 text-slate-600 dark:text-slate-300',
};

const selectedAddKey = ref<string>('');
const draftCoopAccum = ref<number>(100000);

// Standalone 9-element overdrive adder state
const standaloneOverdriveExpanded = ref<boolean>(false);
const standaloneAction = ref<StandaloneOdAction>('overdriveBurst');
const standaloneElement = ref<ElementName>('火');
const standaloneStacks = ref<number>(5);
const standaloneCount = ref<number>(1);

function getDefaultHeroElement(): ElementName {
  const hero = getHero(props.teamConfig.mainDps.heroId);
  const first = hero?.elementNames.find((e) => e !== '无') as ElementName | undefined;
  return first ?? '火';
}

watch(
  () => props.teamConfig.mainDps.heroId,
  () => {
    selectedAddKey.value = '';
    standaloneElement.value = getDefaultHeroElement();
  },
  { immediate: true },
);

function getSegmentMultPct(seg: SkillSegmentResult): number {
  const groups = seg.result.perGroupResults;
  if (groups && groups.length > 0) {
    return groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0) * 100;
  }
  return seg.segment.totalMultiplier * 100;
}

const addOptions = computed<Array<SelectGroupOption | SelectOption>>(() => {
  const heroName = getHero(props.teamConfig.mainDps.heroId)?.name ?? '主C';
  const petName = props.teamConfig.mainDps.pet
    ? (getPet(props.teamConfig.mainDps.pet.petId)?.name ?? '奇波')
    : '奇波';

  const groups: Array<SelectGroupOption | SelectOption> = [];

  for (const s of props.heroSkillResults) {
    const children: SelectOption[] = [];
    const segMap = new Map(s.segments.map((seg) => [seg.segment.id, seg]));

    for (const ss of s.segmentSummarySets) {
      let multPct = ss.totalMultiplier * 100;
      const memberMult = ss.segmentIds.reduce((sum, id) => {
        const m = segMap.get(id);
        return sum + (m ? getSegmentMultPct(m) : 0);
      }, 0);
      if (memberMult > 0) multPct = memberMult;

      children.push({
        label: `[全套] ${s.skillName} · ${ss.label} (${multPct.toFixed(1)}%)`,
        value: `summary:${s.skillId}:${ss.id}`,
      });
    }

    if (s.segments.length > 0) {
      for (const seg of s.segments) {
        const multPct = getSegmentMultPct(seg);
        const odHint = seg.segment.overdriveTrigger
          ? ` · ⚡${seg.segment.overdriveTrigger.elementOptions.map((o) => o.element).join('/')}超限`
          : '';
        children.push({
          label: `${s.skillName} · ${seg.segment.label} (${multPct.toFixed(1)}%${odHint})`,
          value: `seg:${s.skillId}:${seg.segment.id}`,
        });
      }
    } else {
      children.push({
        label: `${s.skillName} (Lv.${s.level})`,
        value: `hero:${s.skillId}`,
      });
    }

    groups.push({
      type: 'group',
      label: `[${heroName}] ${s.skillName} (Lv.${s.level})`,
      key: `group-hero-${s.skillId}`,
      children,
    });
  }

  if (props.petSkillResults.length > 0) {
    groups.push({
      type: 'group',
      label: `[伴战奇波] ${petName}`,
      key: 'group-pet',
      children: props.petSkillResults.map((s) => ({
        label: `[奇波] ${s.skillName} (Lv.${s.level})`,
        value: `pet:${s.skillId}`,
      })),
    });
  }

  groups.push({
    type: 'group',
    label: '特殊动作（反制 / 多人星携）',
    key: 'group-special',
    children: (['counterParry', 'coop2p', 'coop3p'] as const).map((k) => ({
      label: `[特殊动作] ${SPECIAL_ACTION_LABELS[k]}`,
      value: `special:${k}`,
    })),
  });

  return groups;
});

const selectedSpecialKind = computed<SpecialComboAction | null>(() =>
  selectedAddKey.value.startsWith('special:')
    ? (selectedAddKey.value.replace('special:', '') as SpecialComboAction)
    : null,
);

const quickAddLabel = computed(() => {
  if (props.activeActor === 'pet') {
    const petSkill = props.petSkillResults.find((s) => s.skillId === props.selectedSkillId) ?? props.petSkillResults[0];
    return petSkill ? `+ ${petSkill.skillName}` : '+ 当前奇波技能';
  }
  const heroSkill = props.heroSkillResults.find((s) => s.skillId === props.selectedSkillId) ?? props.heroSkillResults[0];
  if (!heroSkill) return '+ 当前选中';
  if (props.selectedSegmentId) {
    const seg = heroSkill.segments.find((s) => s.segment.id === props.selectedSegmentId);
    if (seg) return `+ ${seg.segment.label}`;
  }
  if (heroSkill.segmentSummarySets.length > 0) {
    const defSet = heroSkill.segmentSummarySets.find((ss) => ss.isDefaultForm) ?? heroSkill.segmentSummarySets[0];
    return `+ ${defSet.label}`;
  }
  if (heroSkill.segments.length > 0) {
    return `+ ${heroSkill.segments[0].segment.label}`;
  }
  return `+ ${heroSkill.skillName}`;
});

function resolveMatchedSegmentForEntry(entry: ComboEntry): SkillSegmentResult | null {
  if (entry.actor !== 'hero' || entry.specialAction) return null;
  const heroSkill = props.heroSkillResults.find((s) => s.skillId === entry.skillId);
  if (!heroSkill || heroSkill.segments.length === 0) return null;
  if (entry.segmentId) {
    return heroSkill.segments.find((s) => s.segment.id === entry.segmentId) ?? null;
  }
  if (entry.groupIndices && entry.groupIndices.length > 0) {
    const req = new Set(entry.groupIndices);
    return (
      heroSkill.segments.find(
        (s) =>
          s.segment.groupIndices.length === req.size &&
          s.segment.groupIndices.every((gi) => req.has(gi)),
      ) ??
      heroSkill.segments.find((s) => s.segment.groupIndices.some((gi) => req.has(gi))) ??
      null
    );
  }
  if (heroSkill.segments.length === 1) return heroSkill.segments[0];
  return (
    heroSkill.segments.find((s) =>
      ['skill', 'ultimate', 'coop'].includes(s.segment.id),
    ) ?? null
  );
}

function getTriggerForEntry(entry: ComboEntry): OverdriveTriggerMeta | undefined {
  return resolveMatchedSegmentForEntry(entry)?.segment.overdriveTrigger;
}

function getEntryDisplayName(entry: ComboEntry): string {
  if (entry.specialAction) {
    const base = SPECIAL_ACTION_LABELS[entry.specialAction] ?? entry.specialAction;
    if (entry.specialAction === 'overdriveBurst') {
      return `${entry.specialElement ?? '火'}超限主爆发 (${entry.specialStacks ?? 5}层)`;
    }
    if (
      entry.specialAction === 'fireOverdriveBurn' ||
      entry.specialAction === 'lightMarkPeriodic' ||
      entry.specialAction === 'lightOverdriveTrue'
    ) {
      return `${base} (${entry.specialStacks ?? 5}层)`;
    }
    return base;
  }
  if (entry.actor === 'pet') {
    const petSkill = props.petSkillResults.find((s) => s.skillId === entry.skillId);
    return `[奇波] ${petSkill?.skillName ?? entry.skillId}`;
  }
  const heroSkill = props.heroSkillResults.find((s) => s.skillId === entry.skillId);
  const baseName = heroSkill?.skillName ?? entry.skillId;
  if (entry.segmentLabel) {
    return `${baseName} · ${entry.segmentLabel}`;
  }
  if (entry.segmentId && heroSkill) {
    const seg = heroSkill.segments.find((s) => s.segment.id === entry.segmentId);
    if (seg) return `${baseName} · ${seg.segment.label}`;
  }
  return baseName;
}

function isWholeMultiSegmentLegacyEntry(entry: ComboEntry): boolean {
  if (entry.actor !== 'hero' || entry.specialAction || entry.segmentId || entry.segmentLabel) return false;
  if (entry.groupIndices && entry.groupIndices.length > 0) return false;
  const heroSkill = props.heroSkillResults.find((s) => s.skillId === entry.skillId);
  return Boolean(heroSkill && heroSkill.segments.length > 1);
}

function getEntryOverdriveExpected(res: ComboEntryResult): number {
  const count = Math.max(0, res.entry.count);
  if (
    res.entry.specialAction === 'overdriveBurst' ||
    res.entry.specialAction === 'fireOverdriveBurn' ||
    res.entry.specialAction === 'lightMarkPeriodic' ||
    res.entry.specialAction === 'lightOverdriveTrue'
  ) {
    return res.totalExpected;
  }
  let extra = 0;
  if (res.single.triggeredOverdrive && res.single.triggeredOverdrive.length > 0) {
    extra += count * res.single.triggeredOverdrive.reduce((s, o) => s + o.totalExpected, 0);
  } else if (res.single.perGroupResults && res.single.perGroupResults.length > 0 && !res.entry.segmentId) {
    const hitMult =
      !res.entry.groupHitCounts && res.entry.override?.hitCount && res.single.perGroupResults.length === 1
        ? res.entry.override.hitCount
        : 1;
    for (const g of res.single.perGroupResults) {
      if (g.track === 'overdrive' || g.track === 'true') {
        extra += count * hitMult * g.expected;
      }
    }
  } else if (res.single.track === 'overdrive' || res.single.track === 'true') {
    return res.totalExpected;
  }
  return extra;
}

const overdriveAndTrueExpected = computed(() =>
  props.comboResult.entries.reduce((sum, r) => sum + getEntryOverdriveExpected(r), 0),
);

const directExpected = computed(() =>
  Math.max(0, props.comboResult.totalExpected - overdriveAndTrueExpected.value),
);

function addSegmentWithDefaults(skillId: string, segmentId: string) {
  const skillItem = props.heroSkillResults.find((s) => s.skillId === skillId);
  const seg = skillItem?.segments.find((s) => s.segment.id === segmentId);
  const hasTrigger = Boolean(seg?.segment.overdriveTrigger);
  emit('addSegmentToCombo', {
    skillId,
    segmentId,
    opts: {
      count: 1,
      includeTriggeredOverdrive: hasTrigger,
    },
  });
}

function addSelectedToCombo() {
  const key = selectedAddKey.value;
  if (!key) {
    addCurrentSelectionQuick();
    return;
  }

  if (key.startsWith('summary:')) {
    const [, skillId, summarySetId] = key.split(':');
    emit('addSummarySetToCombo', { skillId, summarySetId });
    return;
  }

  if (key.startsWith('seg:')) {
    const [, skillId, segmentId] = key.split(':');
    addSegmentWithDefaults(skillId, segmentId);
    return;
  }

  const uid = `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  if (key.startsWith('special:')) {
    const sp = key.replace('special:', '') as SpecialComboAction;
    const newEntry: ComboEntry = {
      id: uid,
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: sp,
      skillLevel: 1,
      count: 1,
      specialAction: sp,
      ...(sp === 'coop2p' || sp === 'coop3p' ? { customMult: draftCoopAccum.value } : {}),
    };
    emit('update:comboEntries', [...props.comboEntries, newEntry]);
    return;
  }

  const [actorPart, skillId] = key.split(':') as ['hero' | 'pet', string];
  const sourceList = actorPart === 'pet' ? props.petSkillResults : props.heroSkillResults;
  const matched = sourceList.find((s) => s.skillId === skillId);
  const newEntry: ComboEntry = {
    id: uid,
    actor: actorPart,
    memberRole: 'mainDps',
    skillId,
    skillLevel: matched?.level ?? 1,
    count: 1,
    override: props.skillOverrides[skillId],
  };
  emit('update:comboEntries', [...props.comboEntries, newEntry]);
}

function addCurrentSelectionQuick() {
  if (props.activeActor === 'pet') {
    const matched = props.petSkillResults.find((s) => s.skillId === props.selectedSkillId) ?? props.petSkillResults[0];
    if (!matched) return;
    emit('update:comboEntries', [
      ...props.comboEntries,
      {
        id: `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        actor: 'pet',
        memberRole: 'mainDps',
        skillId: matched.skillId,
        skillLevel: matched.level,
        count: 1,
        override: props.skillOverrides[matched.skillId],
      },
    ]);
    return;
  }

  const heroSkill = props.heroSkillResults.find((s) => s.skillId === props.selectedSkillId) ?? props.heroSkillResults[0];
  if (!heroSkill) return;

  if (props.selectedSegmentId && heroSkill.segments.some((s) => s.segment.id === props.selectedSegmentId)) {
    addSegmentWithDefaults(heroSkill.skillId, props.selectedSegmentId);
    return;
  }
  if (heroSkill.segmentSummarySets.length > 0) {
    const defSet = heroSkill.segmentSummarySets.find((ss) => ss.isDefaultForm) ?? heroSkill.segmentSummarySets[0];
    emit('addSummarySetToCombo', { skillId: heroSkill.skillId, summarySetId: defSet.id });
    return;
  }
  if (heroSkill.segments.length > 0) {
    addSegmentWithDefaults(heroSkill.skillId, heroSkill.segments[0].segment.id);
    return;
  }
  emit('update:comboEntries', [
    ...props.comboEntries,
    {
      id: `combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: heroSkill.skillId,
      skillLevel: heroSkill.level,
      count: 1,
      override: props.skillOverrides[heroSkill.skillId],
    },
  ]);
}

function selectStandaloneAction(act: StandaloneOdAction) {
  standaloneAction.value = act;
  if (act === 'fireOverdriveBurn') {
    standaloneElement.value = '火';
  } else if (act === 'lightMarkPeriodic' || act === 'lightOverdriveTrue') {
    standaloneElement.value = '光';
  }
}

function selectStandaloneElement(el: ElementName) {
  standaloneElement.value = el;
  if (standaloneAction.value === 'fireOverdriveBurn' && el !== '火') {
    standaloneAction.value = 'overdriveBurst';
  } else if (
    (standaloneAction.value === 'lightMarkPeriodic' || standaloneAction.value === 'lightOverdriveTrue') &&
    el !== '光'
  ) {
    standaloneAction.value = 'overdriveBurst';
  }
}

function addStandaloneOverdrive() {
  emit('addStandaloneOverdrive', {
    action: standaloneAction.value,
    opts: {
      element: standaloneElement.value,
      stacks: standaloneStacks.value,
      count: standaloneCount.value,
    },
  });
}

function updateEntryById(entryId: string, patch: Partial<ComboEntry>) {
  const next = props.comboEntries.map((e) => (e.id === entryId ? { ...e, ...patch } : e));
  emit('update:comboEntries', next);
}

function removeEntryById(entryId: string) {
  emit(
    'update:comboEntries',
    props.comboEntries.filter((e) => e.id !== entryId),
  );
}

function clearCombo() {
  emit('update:comboEntries', []);
}

function getEntryTriggerElementSelectOptions(trigger: OverdriveTriggerMeta) {
  if (trigger.multiElementMode === 'simultaneous') {
    const allLabel = `全触发 (${trigger.elementOptions.map((o) => o.element).join('+')})`;
    return [
      { label: allLabel, value: '__ALL__' },
      ...trigger.elementOptions.map((o) => ({ label: `仅${o.element}超限`, value: o.element })),
    ];
  }
  return trigger.elementOptions.map((o) => ({ label: `${o.element}超限`, value: o.element }));
}

function getEntryStackOptions(trigger: OverdriveTriggerMeta) {
  const unit = trigger.elementOptions.some((o) => o.consumptionMode === 'per-mark') ? '枚' : '层';
  return Array.from({ length: trigger.maxMarkStacks }, (_, idx) => ({
    label: `${idx + 1}${unit}`,
    value: idx + 1,
  }));
}

function formatNum(val: number): string {
  return Math.round(val).toLocaleString('zh-CN');
}
</script>

<template>
  <div class="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/70 p-2.5 space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex items-center gap-2">
        <h3 class="text-xs font-semibold text-slate-900 dark:text-slate-100">
          自定义连招汇总构建器
        </h3>
        <n-tag size="tiny" round class="tabular-nums">{{ comboEntries.length }} 项</n-tag>
      </div>
      <div class="flex items-center gap-1.5">
        <n-button size="tiny" secondary type="info" @click="addCurrentSelectionQuick">
          {{ quickAddLabel }}
        </n-button>
        <n-button v-if="comboEntries.length > 0" size="tiny" quaternary type="error" @click="clearCombo">
          清空
        </n-button>
      </div>
    </div>

    <!-- Total Combo Damage Banner -->
    <div class="space-y-1.5">
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white/90 dark:bg-slate-950/60 px-2 py-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">连招总不暴</div>
          <div class="text-sm font-semibold tabular-nums text-slate-800 dark:text-slate-200">
            {{ formatNum(comboResult.totalNonCrit) }}
          </div>
        </div>
        <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white/90 dark:bg-slate-950/60 px-2 py-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">连招总暴击</div>
          <div class="text-sm font-semibold tabular-nums text-amber-600 dark:text-amber-400">
            {{ formatNum(comboResult.totalCrit) }}
          </div>
        </div>
        <div class="rounded-lg border border-sky-300 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-2 py-1.5">
          <div class="text-[11px] text-sky-700 dark:text-sky-300 font-medium">连招总期望</div>
          <div class="text-sm font-bold tabular-nums text-sky-700 dark:text-sky-300">
            {{ formatNum(comboResult.totalExpected) }}
          </div>
        </div>
        <div class="rounded-lg border border-slate-200 dark:border-slate-700/70 bg-white/90 dark:bg-slate-950/60 px-2 py-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">总削韧值</div>
          <div class="text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-300">
            {{ formatNum(comboResult.totalPoiseDamage) }}
          </div>
        </div>
      </div>

      <!-- Direct vs Overdrive/True Breakdown Chip Strip -->
      <div
        v-if="overdriveAndTrueExpected > 0"
        class="flex flex-wrap items-center gap-1.5 text-[11px]"
      >
        <span class="inline-flex items-center gap-1 rounded-md border border-sky-300/75 dark:border-sky-800/80 bg-sky-50/80 dark:bg-sky-950/40 px-2 py-0.5 tabular-nums text-sky-800 dark:text-sky-200">
          直伤期望 <strong>{{ formatNum(directExpected) }}</strong>
        </span>
        <span class="inline-flex items-center gap-1 rounded-md border border-amber-300/80 dark:border-amber-700/75 bg-amber-50/85 dark:bg-amber-950/40 px-2 py-0.5 tabular-nums text-amber-900 dark:text-amber-200">
          超限/真伤期望 <strong>{{ formatNum(overdriveAndTrueExpected) }}</strong>
          <span class="opacity-75">
            ({{ ((overdriveAndTrueExpected / Math.max(1, comboResult.totalExpected)) * 100).toFixed(1) }}%)
          </span>
        </span>
      </div>
    </div>

    <!-- Req 2: Skill -> Move Segment / SummarySet / Special Action Selector -->
    <div class="flex flex-wrap items-center gap-1.5">
      <n-select
        v-model:value="selectedAddKey"
        size="tiny"
        class="flex-1 min-w-[210px]"
        filterable
        clearable
        placeholder="选择招式分段（如 A1 / 特殊重击 / 普攻全套）..."
        :options="addOptions"
        aria-label="选择技能招式分段加入连招"
      />
      <n-input-number
        v-if="selectedSpecialKind === 'coop2p' || selectedSpecialKind === 'coop3p'"
        v-model:value="draftCoopAccum"
        size="tiny"
        class="w-28 tabular-nums"
        :min="1"
        :step="10000"
        aria-label="服务端累计基础伤害"
      />
      <n-button size="tiny" type="primary" @click="addSelectedToCombo">
        加入连招
      </n-button>
    </div>

    <!-- Req 3: Dedicated 9-Element Standalone Overdrive Adder (collapsible disclosure to keep combo entries above the fold) -->
    <div class="rounded-lg border border-amber-300/75 dark:border-amber-700/60 bg-amber-50/50 dark:bg-amber-950/20 overflow-hidden">
      <button
        type="button"
        class="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/40 transition-colors cursor-pointer"
        :aria-expanded="standaloneOverdriveExpanded"
        @click="standaloneOverdriveExpanded = !standaloneOverdriveExpanded"
      >
        <span>⚡ 添加独立 9 属性超限伤害 / 灼烧 / 周期伤</span>
        <span class="text-[10px] font-normal opacity-80">
          {{ standaloneOverdriveExpanded ? '收起 ▴' : '展开 ▾' }}
        </span>
      </button>

      <div v-if="standaloneOverdriveExpanded" class="px-2 pb-2 pt-1 border-t border-amber-300/50 dark:border-amber-800/50 space-y-2">
        <div class="flex flex-wrap items-center justify-between gap-1.5">
          <div class="flex flex-wrap items-center gap-1" role="group" aria-label="超限伤害类型">
            <button
              v-for="act in STANDALONE_OD_ACTIONS"
              :key="act.value"
              type="button"
              class="rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer"
              :class="
                standaloneAction === act.value
                  ? 'border-amber-500 bg-amber-500 text-white dark:bg-amber-600'
                  : 'border-amber-300/70 bg-white/80 text-slate-700 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-amber-950/50'
              "
              @click="selectStandaloneAction(act.value)"
            >
              {{ act.label }}
            </button>
          </div>
        </div>

        <!-- All 9 Elements Picker -->
        <div class="flex flex-wrap items-center gap-1" role="group" aria-label="选择超限属性（9属性）">
          <button
            v-for="el in NINE_ELEMENTS"
            :key="el"
            type="button"
            class="rounded border px-2 py-0.5 text-[11px] font-semibold transition-all cursor-pointer"
            :class="
              standaloneElement === el
                ? `${ELEMENT_BADGE_CLASSES[el]} ring-1 ring-amber-500 dark:ring-amber-400 shadow-sm`
                : 'border-slate-200 bg-white/75 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-300'
            "
            :aria-pressed="standaloneElement === el"
            @click="selectStandaloneElement(el)"
          >
            {{ el }}
          </button>
        </div>

        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-2">
            <div class="flex items-center gap-1">
              <span class="text-[11px] text-slate-600 dark:text-slate-300">层数</span>
              <n-input-number
                v-model:value="standaloneStacks"
                size="tiny"
                class="w-[88px] tabular-nums"
                :min="1"
                :max="5"
                aria-label="超限印记层数"
              >
                <template #suffix><span class="text-[10px]">层</span></template>
              </n-input-number>
            </div>
            <div class="flex items-center gap-1">
              <span class="text-[11px] text-slate-600 dark:text-slate-300">次数</span>
              <n-input-number
                v-model:value="standaloneCount"
                size="tiny"
                class="w-[84px] tabular-nums"
                :min="1"
                :max="99"
                aria-label="超限触发次数"
              />
            </div>
          </div>
          <n-button size="tiny" type="warning" secondary @click="addStandaloneOverdrive">
            + 添加{{ standaloneElement }}超限
          </n-button>
        </div>
      </div>
    </div>

    <!-- Combo Entries List -->
    <n-empty
      v-if="comboEntries.length === 0"
      size="small"
      description="连招序列为空，请添加招式分段或超限伤害以汇总"
    />

    <div v-else class="space-y-1.5">
      <div
        v-for="res in comboResult.entries"
        :key="res.entry.id"
        class="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-white/85 dark:bg-slate-900/75 px-2.5 py-1.5 space-y-1.5 text-xs"
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
            <span class="font-medium text-slate-900 dark:text-slate-100 truncate">
              {{ getEntryDisplayName(res.entry) }}
            </span>

            <n-tag
              v-if="isWholeMultiSegmentLegacyEntry(res.entry)"
              size="tiny"
              :bordered="false"
            >
              整招
            </n-tag>

            <!-- Standalone Overdrive Controls -->
            <template v-if="res.entry.specialAction === 'overdriveBurst'">
              <n-select
                size="tiny"
                class="w-[84px]"
                :value="res.entry.specialElement ?? '火'"
                :options="NINE_ELEMENTS.map((e) => ({ label: e, value: e }))"
                aria-label="连招超限元素"
                @update:value="(v) => updateEntryById(res.entry.id, { specialElement: v })"
              />
            </template>
            <n-input-number
              v-if="
                res.entry.specialAction === 'overdriveBurst' ||
                res.entry.specialAction === 'fireOverdriveBurn' ||
                res.entry.specialAction === 'lightMarkPeriodic' ||
                res.entry.specialAction === 'lightOverdriveTrue'
              "
              size="tiny"
              class="w-[88px] tabular-nums"
              :min="1"
              :max="5"
              :value="res.entry.specialStacks ?? 5"
              aria-label="连招印记层数"
              @update:value="(v) => v !== null && updateEntryById(res.entry.id, { specialStacks: v })"
            />

            <!-- Inline Triggered Overdrive Controls for Hero Skill/Segment Entries -->
            <template v-if="getTriggerForEntry(res.entry)">
              <n-checkbox
                size="small"
                :checked="Boolean(res.entry.includeTriggeredOverdrive)"
                @update:checked="(checked) => {
                  const trig = getTriggerForEntry(res.entry)!;
                  updateEntryById(res.entry.id, {
                    includeTriggeredOverdrive: checked,
                    ...(checked && res.entry.overdriveMarkStacks === undefined
                      ? { overdriveMarkStacks: trig.defaultMarkStacks }
                      : {}),
                  });
                }"
              >
                <span class="text-[11px] text-amber-800 dark:text-amber-300 font-medium">含超限</span>
              </n-checkbox>

              <template v-if="res.entry.includeTriggeredOverdrive">
                <n-select
                  v-if="getTriggerForEntry(res.entry)!.multiElementMode !== 'single'"
                  size="tiny"
                  :class="getTriggerForEntry(res.entry)!.multiElementMode === 'simultaneous' ? 'w-[120px]' : 'w-[92px]'"
                  :value="
                    getTriggerForEntry(res.entry)!.multiElementMode === 'simultaneous'
                      ? (res.entry.overdriveElement ?? '__ALL__')
                      : (res.entry.overdriveElement ?? getTriggerForEntry(res.entry)!.element)
                  "
                  :options="getEntryTriggerElementSelectOptions(getTriggerForEntry(res.entry)!)"
                  aria-label="触发超限元素选择"
                  @update:value="(v) => updateEntryById(res.entry.id, {
                    overdriveElement: v === '__ALL__' ? undefined : (v as ElementName),
                  })"
                />

                <n-select
                  v-if="getTriggerForEntry(res.entry)!.maxMarkStacks > 1"
                  size="tiny"
                  class="w-[84px] tabular-nums"
                  :value="res.entry.overdriveMarkStacks ?? getTriggerForEntry(res.entry)!.defaultMarkStacks"
                  :options="getEntryStackOptions(getTriggerForEntry(res.entry)!)"
                  aria-label="触发超限印记层数"
                  @update:value="(v) => updateEntryById(res.entry.id, { overdriveMarkStacks: v })"
                />
                <span
                  v-else
                  class="rounded bg-amber-100/80 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] tabular-nums text-amber-900 dark:text-amber-200"
                >
                  {{ getTriggerForEntry(res.entry)!.elementOptions.length === 1 ? getTriggerForEntry(res.entry)!.element : '' }}1层
                </span>
              </template>
            </template>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <div class="flex items-center gap-1">
              <span class="text-[11px] text-slate-500">×</span>
              <n-input-number
                size="tiny"
                class="w-[84px] tabular-nums"
                :min="0"
                :max="99"
                :value="res.entry.count"
                aria-label="释放次数"
                @update:value="(v) => v !== null && updateEntryById(res.entry.id, { count: v })"
              />
            </div>
            <div class="text-right tabular-nums min-w-[90px]">
              <div class="font-semibold text-sky-700 dark:text-sky-300">
                {{ formatNum(res.totalExpected) }}
              </div>
              <div class="text-[10px] text-slate-500 dark:text-slate-400">
                {{ formatNum(res.totalNonCrit) }} / {{ formatNum(res.totalCrit) }}
              </div>
            </div>
            <n-button size="tiny" quaternary type="error" @click="removeEntryById(res.entry.id)">
              删
            </n-button>
          </div>
        </div>

        <!-- Triggered Overdrive Sub-breakdown on Row -->
        <div
          v-if="res.single.triggeredOverdrive && res.single.triggeredOverdrive.length > 0"
          class="flex flex-wrap items-center justify-between gap-2 rounded bg-amber-50/75 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/50 px-2 py-0.5 text-[11px] tabular-nums"
        >
          <span class="text-slate-600 dark:text-slate-300">
            直伤期望 {{ formatNum(res.totalExpected - getEntryOverdriveExpected(res)) }}
          </span>
          <span class="text-amber-800 dark:text-amber-200 font-medium">
            ⚡ {{ res.single.triggeredOverdrive.map((o) => `${o.element}超限${o.stacks}层${o.triggerCount > 1 ? `×${o.triggerCount}` : ''}${o.followupKind === 'fireOverdriveBurn' ? '+灼烧' : o.followupKind === 'lightOverdriveTrue' ? '+真伤' : ''}`).join(' + ') }}：+{{ formatNum(getEntryOverdriveExpected(res)) }}
          </span>
        </div>

        <!-- Per-entry damage share bar -->
        <div class="flex items-center gap-2 text-[11px]">
          <div class="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              class="h-full rounded-full bg-sky-500 dark:bg-sky-400 transition-all"
              :style="{ width: `${Math.min(100, Math.max(0, res.sharePct))}%` }"
            />
          </div>
          <span class="w-12 text-right tabular-nums text-slate-600 dark:text-slate-400">
            {{ res.sharePct.toFixed(1) }}%
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
