<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NAlert,
  NButton,
  NCollapse,
  NCollapseItem,
  NInputNumber,
  NProgress,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  useMessage,
} from 'naive-ui';
import { getEquip, getHero, getPet, getSoul } from '@/data/loader';
import {
  resolveComboEntryOverdrivePlan,
  type ComboEntry,
  type EquipSlot,
  type SpecialComboAction,
} from '@/engine';
import type { LoadoutBucket, LockedSlots, OptimizerCandidate } from '@/optimizer';
import { useCalculatorStore, type HeroSkillResultItem } from '@/stores/calculatorStore';
import { useOptimizerStore } from '@/stores/optimizerStore';
import CandidateListPane from './CandidateListPane.vue';

const emit = defineEmits<{
  applied: [];
  compared: [payload: { slot: 'A' | 'B'; label: string }];
}>();

const optStore = useOptimizerStore();
const calcStore = useCalculatorStore();
const message = useMessage();

const activeBucketTab = ref<'overall' | '4pc' | '2+2' | 'rainbow'>('overall');

const mainHeroName = computed(
  () => getHero(calcStore.teamConfig.mainDps.heroId)?.name ?? calcStore.teamConfig.mainDps.heroId,
);

const slotLockCards = computed(() => {
  const mainDps = calcStore.teamConfig.mainDps;
  const equipSlots: Array<{ key: EquipSlot; label: string }> = [
    { key: 1, label: '武器' },
    { key: 2, label: '上装' },
    { key: 3, label: '下装' },
    { key: 4, label: '耳环' },
    { key: 5, label: '戒指' },
  ];

  const list: Array<{
    key: keyof LockedSlots;
    label: string;
    locked: boolean;
    currentName: string;
  }> = equipSlots.map((s) => {
    const cfg = mainDps.equips[s.key];
    const eq = cfg ? getEquip(cfg.equipId) : undefined;
    return {
      key: s.key,
      label: s.label,
      locked: Boolean(optStore.lockedSlots[s.key]),
      currentName: eq ? eq.name : '未装备',
    };
  });

  const soulData = mainDps.soul ? getSoul(mainDps.soul.soulId) : undefined;
  list.push({
    key: 'soul',
    label: '灵子',
    locked: Boolean(optStore.lockedSlots.soul),
    currentName: soulData ? soulData.name : '未装备',
  });

  return list;
});

const unlockedCount = computed(
  () => slotLockCards.value.filter((c) => !c.locked).length,
);

const bothWeaponAndSoulUnlocked = computed(
  () => !optStore.lockedSlots[1] && !optStore.lockedSlots.soul,
);

const qualityOptions = [
  { label: '5★ 传奇 (2.0×)', value: 5 },
  { label: '4★ 史诗 (1.9×)', value: 4 },
  { label: '3★ 精良 (1.8×)', value: 3 },
  { label: '2★ 进阶 (1.7×)', value: 2 },
  { label: '1★ 新手 (1.6×)', value: 1 },
];

const singleSkillLabel = computed(() => {
  const sk = calcStore.selectedSkillItem;
  if (!sk) return '当前单招';
  if (calcStore.activeActor === 'pet') return `[奇波] ${sk.skillName}`;
  const seg = calcStore.selectedSegmentItem;
  return seg ? `${sk.skillName} · ${seg.segment.label}` : sk.skillName;
});

const selectedSingleSegmentHasOverdrive = computed(() =>
  calcStore.activeActor === 'hero' &&
  Boolean(calcStore.selectedSegmentItem?.segment.overdriveTrigger),
);

const selectedSingleSegmentMultPct = computed(() => {
  const seg = calcStore.selectedSegmentItem;
  if (!seg) return 0;
  const groups = seg.result.perGroupResults;
  if (groups && groups.length > 0) {
    return groups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0) * 100;
  }
  return seg.segment.totalMultiplier * 100;
});

const selectedHeroSkillFirstOverdriveSeg = computed(() => {
  if (calcStore.activeActor !== 'hero' || calcStore.selectedSegmentItem) return null;
  const sk = calcStore.selectedSkillItem as HeroSkillResultItem | null;
  if (!sk || !Array.isArray(sk.segments)) return null;
  return sk.segments.find((s) => Boolean(s.segment.overdriveTrigger)) ?? null;
});

const selectedSingleSegmentOverdriveText = computed(() => {
  const seg = calcStore.selectedSegmentItem;
  if (!seg?.overdriveResults || seg.overdriveResults.length === 0) return '';
  return seg.overdriveResults
    .map((o) => `${o.element}超限 ${o.stacks}层${o.triggerCount > 1 ? `×${o.triggerCount}` : ''}`)
    .join(' + ');
});

const SPECIAL_CHIP_LABELS: Record<SpecialComboAction, string> = {
  overdriveBurst: '超限主爆发',
  fireOverdriveBurn: '火超限 6 跳灼烧',
  lightMarkPeriodic: '光印记 5s 周期',
  lightOverdriveTrue: '光超限真伤追击',
  counterParry: '精准反制削韧',
  coop2p: '2人星携·裂界轰鸣',
  coop3p: '3人星携·星辉裁决',
};

function formatComboEntryChip(entry: ComboEntry): {
  id: string;
  label: string;
  odBadge: string;
  count: number;
  isStandaloneOd: boolean;
} {
  if (entry.specialAction) {
    let label = SPECIAL_CHIP_LABELS[entry.specialAction] ?? entry.specialAction;
    if (entry.specialAction === 'overdriveBurst') {
      label = `${entry.specialElement ?? '火'}超限 (${entry.specialStacks ?? 5}层)`;
    } else if (
      entry.specialAction === 'fireOverdriveBurn' ||
      entry.specialAction === 'lightMarkPeriodic' ||
      entry.specialAction === 'lightOverdriveTrue'
    ) {
      label = `${label} (${entry.specialStacks ?? 5}层)`;
    }
    return {
      id: entry.id,
      label,
      odBadge: '',
      count: entry.count,
      isStandaloneOd:
        entry.specialAction === 'overdriveBurst' ||
        entry.specialAction === 'fireOverdriveBurn' ||
        entry.specialAction === 'lightMarkPeriodic' ||
        entry.specialAction === 'lightOverdriveTrue',
    };
  }

  if (entry.actor === 'pet') {
    const pet = calcStore.teamConfig.mainDps.pet
      ? getPet(calcStore.teamConfig.mainDps.pet.petId)
      : undefined;
    const petSkillName =
      calcStore.petSkillResults.find((s) => s.skillId === entry.skillId)?.skillName ??
      pet?.battleSkills.find((s) => s.id === entry.skillId)?.title ??
      entry.skillId;
    return {
      id: entry.id,
      label: `[奇波] ${petSkillName}`,
      odBadge: '',
      count: entry.count,
      isStandaloneOd: false,
    };
  }

  const hero = getHero(calcStore.teamConfig.mainDps.heroId);
  const heroSkill = calcStore.heroSkillResults.find((s) => s.skillId === entry.skillId);
  const skillName =
    heroSkill?.skillName ??
    hero?.skills.find((s) => s.id === entry.skillId)?.title ??
    entry.skillId;
  const segName =
    entry.segmentLabel ??
    (entry.segmentId
      ? heroSkill?.segments.find((s) => s.segment.id === entry.segmentId)?.segment.label
      : undefined);
  const label = segName ? `${skillName} · ${segName}` : skillName;

  let odBadge = '';
  if (entry.includeTriggeredOverdrive) {
    const plan = resolveComboEntryOverdrivePlan(
      calcStore.teamConfig.mainDps.heroId,
      entry,
      calcStore.teamConfig.mainDps.constellation,
    );
    if (plan.length > 0) {
      odBadge = `+${plan.map((p) => `${p.element}超限${p.stacks}层${p.count > 1 ? `×${p.count}` : ''}`).join('+')}`;
    }
  }

  return {
    id: entry.id,
    label,
    odBadge,
    count: entry.count,
    isStandaloneOd: false,
  };
}

const comboPreviewChips = computed(() =>
  calcStore.resolvedComboEntries.map(formatComboEntryChip),
);

const comboCountLabel = computed(
  () => `${calcStore.resolvedComboEntries.length} 招连招`,
);

const BUCKET_TAG_MAP: Record<
  LoadoutBucket,
  { label: string; type: 'success' | 'info' | 'warning' | 'default' }
> = {
  '4pc': { label: '推荐 4 件套', type: 'success' },
  '2+2': { label: '推荐 2+2 套装', type: 'info' },
  '2pc': { label: '推荐 2 件套+强散', type: 'warning' },
  rainbow: { label: '推荐纯强散', type: 'default' },
};

function fmtInt(v: number): string {
  return Math.round(v).toLocaleString('zh-CN');
}

function handleApplyCandidate(cand: OptimizerCandidate): void {
  optStore.applyCandidate(cand);
  message.success(`已穿戴配装：${cand.setSummary}`);
  emit('applied');
}

function handleSendCandidateToCompare(payload: {
  candidate: OptimizerCandidate;
  slot: 'A' | 'B';
}): void {
  const snap = optStore.sendCandidateToCompare(payload.candidate, payload.slot);
  message.success(`已存入对比槽 ${payload.slot}：${snap.label}`);
  emit('compared', { slot: payload.slot, label: snap.label });
}

function handleSaveBaselineToCompare(slot: 'A' | 'B'): void {
  const snap = calcStore.sendToCompare(slot, `${mainHeroName.value} · 当前基线配装`);
  message.success(`已将当前基线存入对比槽 ${slot}：${snap.label}`);
  emit('compared', { slot, label: snap.label });
}

const prunedSlotSummary = computed(() => {
  const stats = optStore.result?.stats;
  if (!stats) return '';
  const p = stats.prunedCandidatesPerSlot;
  return `候选池：武${p['1'] ?? 1} / 上${p['2'] ?? 1} / 下${p['3'] ?? 1} / 耳${p['4'] ?? 1} / 戒${p['5'] ?? 1} / 灵${p['soul'] ?? 1}`;
});
</script>

<template>
  <div class="grid grid-cols-1 xl:grid-cols-12 gap-3 items-start">
    <!-- Left Panel: Locks, Assumptions, Objectives & Run -->
    <aside class="xl:col-span-4 space-y-3 min-w-0" aria-label="毕业寻优配置面板">
      <!-- 1. 6-Slot Lock Matrix -->
      <section class="calc-card p-3 space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <h2 class="text-xs font-bold text-slate-800 dark:text-slate-100 m-0">
              6 槽位锁定矩阵
            </h2>
            <n-tag size="tiny" type="info" :bordered="false" class="tabular-nums">
              已解锁 {{ unlockedCount }} 槽
            </n-tag>
          </div>
          <div class="flex items-center gap-1">
            <n-button size="tiny" secondary type="primary" @click="optStore.lockOnlyFourArmor()">
              仅寻优 4 防具饰品
            </n-button>
            <n-button size="tiny" secondary @click="optStore.unlockAllSixSlots()">
              解锁全 6 槽
            </n-button>
          </div>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-1.5">
          <button
            v-for="card in slotLockCards"
            :key="String(card.key)"
            type="button"
            :aria-pressed="!card.locked"
            class="text-left rounded-lg border px-2.5 py-2 transition-colors"
            :class="
              card.locked
                ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 hover:border-slate-300 dark:hover:border-slate-700'
                : 'border-cyan-500/60 bg-cyan-500/10 dark:bg-cyan-500/15'
            "
            @click="optStore.toggleSlotLock(card.key)"
          >
            <div class="flex items-center justify-between gap-1">
              <span class="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                {{ card.label }}
              </span>
              <n-tag
                size="tiny"
                :type="card.locked ? 'default' : 'info'"
                :bordered="false"
              >
                {{ card.locked ? '🔒 锁定' : '🔍 搜索' }}
              </n-tag>
            </div>
            <div class="mt-1 text-xs font-medium truncate text-slate-800 dark:text-slate-100">
              {{ card.locked ? card.currentName : '全图鉴自动寻优' }}
            </div>
          </button>
        </div>
      </section>

      <!-- 2. Endgame Assumptions -->
      <section class="calc-card p-3 space-y-2.5">
        <div class="flex items-center justify-between">
          <h2 class="text-xs font-bold text-slate-800 dark:text-slate-100 m-0">
            统一毕业假设（未锁定槽位）
          </h2>
          <n-radio-group v-model:value="optStore.rarityFilter" size="small">
            <n-radio-button value="5star">仅 5★</n-radio-button>
            <n-radio-button value="4and5star">含 4★与5★</n-radio-button>
          </n-radio-group>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">装备品级</div>
            <n-select
              v-model:value="optStore.quality"
              :options="qualityOptions"
              size="tiny"
              aria-label="装备品级"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">强化等级 (0~15)</div>
            <n-input-number
              v-model:value="optStore.enhanceLevel"
              :min="0"
              :max="15"
              size="tiny"
              class="w-[84px] tabular-nums"
              aria-label="强化等级"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">灵子等级 (1~100)</div>
            <n-input-number
              v-model:value="optStore.soulLevel"
              :min="1"
              :max="100"
              size="tiny"
              class="w-[84px] tabular-nums"
              aria-label="灵子等级"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[11px] text-slate-500 dark:text-slate-400">灵子叠影阶数 (1~5)</div>
            <n-input-number
              v-model:value="optStore.soulStage"
              :min="1"
              :max="5"
              size="tiny"
              class="w-[84px] tabular-nums"
              aria-label="灵子阶数"
            />
          </div>
        </div>

        <div class="grid grid-cols-2 gap-2 text-xs">
          <div class="calc-inset px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-600 dark:text-slate-300">满星词条 (maxStar)</span>
            <n-switch v-model:value="optStore.useMaxStar" size="small" />
          </div>
          <div class="calc-inset px-2.5 py-1.5 flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-600 dark:text-slate-300">条件词条自动满层</span>
            <n-switch v-model:value="optStore.assumeConditionalAffixes" size="small" />
          </div>
        </div>

        <div v-if="bothWeaponAndSoulUnlocked" class="calc-inset p-2 flex items-center justify-between gap-2">
          <span class="text-[11px] text-slate-600 dark:text-slate-300">6 槽预筛 Top-K (武器×灵子)</span>
          <n-input-number
            v-model:value="optStore.maxWeaponSoulPairs"
            :min="6"
            :max="60"
            size="tiny"
            class="w-[84px] tabular-nums"
          />
        </div>

        <!-- Conditional 4pc Set Stack Overrides -->
        <n-collapse display-directive="show">
          <n-collapse-item name="setStacks" title="条件 4 件套层数设定（0 = 禁用该4件套）">
            <div class="space-y-1.5">
              <div class="flex justify-end">
                <n-button size="tiny" quaternary @click="optStore.resetConditionalSetStacks()">
                  全部恢复默认满层
                </n-button>
              </div>
              <div
                v-for="s in optStore.allEquipSetsWithMaxStacks"
                :key="s.id"
                class="calc-inset px-2 py-1.5 flex items-center justify-between gap-2"
              >
                <div class="min-w-0">
                  <div class="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    {{ s.name }}
                    <span class="text-[10px] font-normal text-slate-400">
                      (默认 {{ s.maxStacks }} 层)
                    </span>
                  </div>
                  <div class="text-[10px] text-slate-500 dark:text-slate-400 truncate" :title="s.fourPcDesc">
                    {{ s.fourPcDesc }}
                  </div>
                </div>
                <n-input-number
                  :value="optStore.conditionalSetStacks[s.id] ?? null"
                  :min="0"
                  :max="s.maxStacks"
                  clearable
                  placeholder="满"
                  size="tiny"
                  class="w-[84px] shrink-0 tabular-nums"
                  @update:value="(v) => optStore.setConditionalSetStack(s.id, v)"
                />
              </div>
            </div>
          </n-collapse-item>
        </n-collapse>
      </section>

      <!-- 3. Objective, Constraints & Run Controls -->
      <section class="calc-card p-3 space-y-2.5">
        <h2 class="text-xs font-bold text-slate-800 dark:text-slate-100 m-0">
          目标函数与保底约束
        </h2>

        <div class="space-y-1.5">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">寻优目标</div>
          <n-radio-group v-model:value="optStore.targetMode" size="small" class="w-full">
            <n-radio-button value="combo">连招总伤 ({{ comboCountLabel }})</n-radio-button>
            <n-radio-button value="single">单招寻优</n-radio-button>
          </n-radio-group>

          <!-- Active Single Target Preview & Overdrive Switch -->
          <div v-if="optStore.targetMode === 'single'" class="calc-inset p-2 space-y-1.5">
            <div class="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <span class="text-slate-500 dark:text-slate-400">当前单招目标</span>
              <span class="font-semibold text-cyan-700 dark:text-cyan-300">
                {{ singleSkillLabel }}
              </span>
            </div>

            <div
              v-if="calcStore.selectedSegmentItem"
              class="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
            >
              <n-tag size="tiny" :bordered="false" type="info">
                {{ selectedSingleSegmentMultPct.toFixed(1) }}% ·
                {{ calcStore.selectedSegmentItem.segment.hitCount }} hit
              </n-tag>
              <n-tag
                v-if="selectedSingleSegmentOverdriveText"
                size="tiny"
                :bordered="false"
                type="warning"
              >
                ⚡ {{ selectedSingleSegmentOverdriveText }}
              </n-tag>
            </div>
            <div
              v-else-if="selectedHeroSkillFirstOverdriveSeg"
              class="flex flex-wrap items-center justify-between gap-1.5 text-[10px] text-amber-700 dark:text-amber-300"
            >
              <span>当前选中整招；选定触发超限的分段后可开启超限联合寻优</span>
              <n-button
                size="tiny"
                secondary
                type="warning"
                @click="calcStore.setSelectedSegment(selectedHeroSkillFirstOverdriveSeg.segment.id)"
              >
                选定 {{ selectedHeroSkillFirstOverdriveSeg.segment.label }}
              </n-button>
            </div>

            <div
              v-if="selectedSingleSegmentHasOverdrive"
              class="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/70"
            >
              <span class="text-[11px] text-amber-800 dark:text-amber-300 font-medium">
                单招寻优包含触发超限伤害
              </span>
              <n-switch
                v-model:value="optStore.singleSegmentIncludeOverdrive"
                size="small"
                aria-label="单招寻优包含触发超限伤害"
              />
            </div>
          </div>

          <!-- Active Combo Target Preview Chips -->
          <div v-else class="calc-inset p-2 space-y-1.5">
            <div class="flex items-center justify-between text-[11px]">
              <span class="text-slate-500 dark:text-slate-400">当前连招明细预览</span>
              <span class="tabular-nums text-slate-600 dark:text-slate-300">{{ comboCountLabel }}</span>
            </div>
            <div v-if="comboPreviewChips.length === 0" class="text-[11px] text-amber-600 dark:text-amber-400">
              连招为空，寻优将自动使用单招：{{ singleSkillLabel }}
            </div>
            <div v-else class="flex flex-wrap gap-1">
              <span
                v-for="chip in comboPreviewChips"
                :key="chip.id"
                class="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] tabular-nums"
                :class="
                  chip.isStandaloneOd
                    ? 'border-amber-400/70 bg-amber-50/80 text-amber-900 dark:border-amber-700/70 dark:bg-amber-950/40 dark:text-amber-200'
                    : 'border-slate-200 bg-white/80 text-slate-800 dark:border-slate-700 dark:bg-slate-900/70 dark:text-slate-200'
                "
              >
                <span>{{ chip.label }}</span>
                <span
                  v-if="chip.odBadge"
                  class="rounded bg-amber-500/20 px-1 text-[10px] font-medium text-amber-800 dark:text-amber-300"
                >
                  {{ chip.odBadge }}
                </span>
                <span class="text-slate-500 dark:text-slate-400">×{{ chip.count }}</span>
              </span>
            </div>
          </div>
        </div>

        <div class="space-y-1">
          <div class="text-[11px] text-slate-500 dark:text-slate-400">排序指标</div>
          <n-radio-group v-model:value="optStore.sortMetric" size="small">
            <n-radio-button value="expected">期望</n-radio-button>
            <n-radio-button value="crit">暴击</n-radio-button>
            <n-radio-button value="nonCrit">不暴</n-radio-button>
          </n-radio-group>
        </div>

        <div class="grid grid-cols-2 gap-2">
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[10px] text-slate-500 dark:text-slate-400">保底有效暴击率 (%)</div>
            <n-input-number
              v-model:value="optStore.minCritRatePct"
              :min="0"
              :max="100"
              :step="5"
              clearable
              placeholder="不限"
              size="tiny"
              class="w-full tabular-nums"
              aria-label="保底暴击率"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[10px] text-slate-500 dark:text-slate-400">每榜返回数量 (Top-N)</div>
            <n-input-number
              v-model:value="optStore.topN"
              :min="1"
              :max="30"
              size="tiny"
              class="w-full tabular-nums"
              aria-label="每榜返回数量"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[10px] text-slate-500 dark:text-slate-400">最低三阶生命</div>
            <n-input-number
              v-model:value="optStore.minHp"
              :min="0"
              :step="1000"
              clearable
              placeholder="不限"
              size="tiny"
              class="w-full tabular-nums"
              aria-label="最低生命"
            />
          </div>
          <div class="calc-inset p-2 space-y-1">
            <div class="text-[10px] text-slate-500 dark:text-slate-400">最低三阶防御</div>
            <n-input-number
              v-model:value="optStore.minDef"
              :min="0"
              :step="100"
              clearable
              placeholder="不限"
              size="tiny"
              class="w-full tabular-nums"
              aria-label="最低防御"
            />
          </div>
        </div>

        <div class="calc-inset p-2 flex items-center justify-between gap-2">
          <span class="text-[11px] text-slate-500 dark:text-slate-400">最低三阶超限强度</span>
          <n-input-number
            v-model:value="optStore.minOverdrive"
            :min="0"
            :step="100"
            clearable
            placeholder="不限"
            size="tiny"
            class="w-28 tabular-nums"
            aria-label="最低超限强度"
          />
        </div>

        <div class="flex items-center gap-2 pt-1">
          <n-button
            type="primary"
            size="medium"
            class="flex-1 font-semibold"
            :loading="optStore.isRunning"
            :disabled="optStore.isRunning"
            @click="optStore.runOptimization()"
          >
            {{ optStore.isRunning ? '正在 Worker 求解...' : '开始毕业寻优' }}
          </n-button>
          <n-button
            v-if="optStore.isRunning"
            type="error"
            size="medium"
            secondary
            @click="optStore.cancelOptimization()"
          >
            中止计算
          </n-button>
        </div>
      </section>
    </aside>

    <!-- Right Panel: Progress, Recommendation & 4-Bucket Rankings -->
    <section class="xl:col-span-8 space-y-3 min-w-0" aria-label="毕业寻优结果榜单">
      <n-alert
        v-if="optStore.errorMessage"
        type="error"
        :title="optStore.errorMessage"
        closable
        @close="optStore.errorMessage = ''"
      />

      <!-- Live Worker Progress -->
      <div
        v-if="optStore.isRunning || optStore.wasCancelled || optStore.result"
        class="calc-card p-3 space-y-1.5"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span class="font-medium text-slate-700 dark:text-slate-200 tabular-nums">
            {{
              optStore.isRunning
                ? 'Web Worker 后台寻优中：'
                : optStore.wasCancelled
                  ? '已中止计算：'
                  : '寻优完成：'
            }}
            已评估
            <strong>{{ optStore.progress.evaluated.toLocaleString('zh-CN') }}</strong>
            <template v-if="optStore.progress.total > 0">
              / {{ optStore.progress.total.toLocaleString('zh-CN') }}
            </template>
            组合 · {{ optStore.progress.elapsedMs.toFixed(1) }} ms
          </span>
          <div class="flex items-center gap-1.5">
            <n-tag
              v-if="optStore.wasCancelled && !optStore.isRunning"
              size="tiny"
              type="warning"
              :bordered="false"
            >
              已中止（下方保留上次结果）
            </n-tag>
            <template v-else-if="!optStore.isRunning && optStore.result">
              <n-tag v-if="optStore.result.stats.truncated" size="tiny" type="warning" :bordered="false">
                6槽 Top-K 预筛模式
              </n-tag>
              <span v-if="prunedSlotSummary" class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {{ prunedSlotSummary }}
              </span>
            </template>
          </div>
        </div>
        <n-progress
          type="line"
          :percentage="optStore.progress.percent"
          :status="optStore.isRunning ? 'info' : optStore.wasCancelled ? 'warning' : 'success'"
          :processing="optStore.isRunning"
          :height="8"
          :show-indicator="false"
        />
      </div>

      <!-- Empty Guidance Before First Run -->
      <div v-if="!optStore.result && !optStore.isRunning" class="calc-card p-8 text-center space-y-2.5">
        <div class="flex justify-center gap-1.5">
          <n-tag size="small" type="info" :bordered="false">全图鉴穷举 / Top-K 分支定界</n-tag>
          <n-tag size="small" type="success" :bordered="false">套装 vs 强散四分栏对比</n-tag>
        </div>
        <h3 class="text-base font-bold text-slate-800 dark:text-slate-100 m-0">
          为「{{ mainHeroName }}」寻找当前小队与 Buff 环境下的理论毕业配装
        </h3>
        <p class="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto m-0 leading-relaxed">
          求解器会先冻结当前工作台的 2 名队友二阶面板、全部已勾选团队 Buff / 88 项转化拐 / 印记超限与敌人环境，在 Web Worker 中严格按 float32 引擎计算并对比「最优 4 件套」「最优 2+2」与「最优纯强散」。
        </p>
        <div class="pt-1">
          <n-button type="primary" @click="optStore.runOptimization()">
            立即开始毕业寻优
          </n-button>
        </div>
      </div>

      <!-- Recommendation Banner & 4-Bucket Tabs -->
      <template v-if="optStore.result">
        <div class="calc-card p-3.5 border-cyan-500/35 bg-gradient-to-r from-cyan-500/10 via-transparent to-amber-500/10 space-y-2">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <n-tag
                :type="BUCKET_TAG_MAP[optStore.result.recommendation.winnerBucket].type"
                size="small"
                :bordered="false"
              >
                {{ BUCKET_TAG_MAP[optStore.result.recommendation.winnerBucket].label }}
              </n-tag>
              <span class="text-sm font-bold text-slate-900 dark:text-slate-100">
                {{ optStore.result.recommendation.summaryText }}
              </span>
            </div>
            <div class="flex items-center gap-1.5">
              <n-button size="tiny" secondary type="info" @click="handleSaveBaselineToCompare('A')">
                当前配装存为 A
              </n-button>
              <n-button size="tiny" secondary type="warning" @click="handleSaveBaselineToCompare('B')">
                当前配装存为 B
              </n-button>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
            <span>
              当前配装基线：<strong>{{ fmtInt(optStore.result.baselineScore) }}</strong>
              ({{ optStore.result.baselineLoadout.setSummary }})
            </span>
            <span v-if="optStore.result.overall[0]">
              全图鉴榜首：
              <strong class="text-cyan-600 dark:text-cyan-300">
                {{ fmtInt(optStore.result.overall[0].score) }}
              </strong>
              ({{ optStore.result.overall[0].setSummary }})
            </span>
          </div>
        </div>

        <div class="calc-card p-3">
          <n-tabs v-model:value="activeBucketTab" type="line" animated size="small">
            <n-tab-pane name="overall" :tab="`全图鉴总榜 (${optStore.result.overall.length})`">
              <CandidateListPane
                :candidates="optStore.result.overall"
                :sort-metric="optStore.lastConfig?.sortMetric ?? optStore.sortMetric"
                @apply="handleApplyCandidate"
                @compare="handleSendCandidateToCompare"
              />
            </n-tab-pane>

            <n-tab-pane name="4pc" :tab="`最优 4 件套 (${optStore.result.best4pc.length})`">
              <CandidateListPane
                :candidates="optStore.result.best4pc"
                :sort-metric="optStore.lastConfig?.sortMetric ?? optStore.sortMetric"
                empty-hint="当前保底约束或套装禁用条件下没有满足要求的 4 件套组合。"
                @apply="handleApplyCandidate"
                @compare="handleSendCandidateToCompare"
              />
            </n-tab-pane>

            <n-tab-pane name="2+2" :tab="`最优 2+2 (${optStore.result.best2plus2.length})`">
              <CandidateListPane
                :candidates="optStore.result.best2plus2"
                :sort-metric="optStore.lastConfig?.sortMetric ?? optStore.sortMetric"
                empty-hint="当前保底约束下没有满足要求的 2+2 套装组合。"
                @apply="handleApplyCandidate"
                @compare="handleSendCandidateToCompare"
              />
            </n-tab-pane>

            <n-tab-pane name="rainbow" :tab="`最优纯强散 (${optStore.result.bestRainbow.length})`">
              <CandidateListPane
                :candidates="optStore.result.bestRainbow"
                :sort-metric="optStore.lastConfig?.sortMetric ?? optStore.sortMetric"
                empty-hint="当前保底约束下没有满足要求的纯强散（0 套装）组合，可尝试含 4★ 装备或放宽暴击率阈值。"
                @apply="handleApplyCandidate"
                @compare="handleSendCandidateToCompare"
              />
            </n-tab-pane>
          </n-tabs>
        </div>
      </template>
    </section>
  </div>
</template>
