import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import { dataset, getHero, getOverrides } from '@/data/loader';
import {
  evaluateCombo,
  evaluateComboEntryDamage,
  resolveTeamEnvironment,
  type ComboEntry,
  type EquipQualityTier,
  type HeroBuildConfig,
  type TeamConfig,
} from '@/engine';
import {
  prepareOptimizerTeamConfig,
  type LoadoutBucket,
  type LockedSlots,
  type OptimizerCandidate,
  type OptimizerConfig,
  type OptimizerResult,
  type OptimizerWorkerRequest,
  type OptimizerWorkerResponse,
  type RarityFilter,
  type SortMetric,
  type TargetMode,
} from '@/optimizer';
import { useCalculatorStore } from './calculatorStore';
import { cloneDeep, generateId, usePresetStore } from './presetStore';
import type { CompareSnapshot } from './types';

export interface OptimizerProgressState {
  evaluated: number;
  total: number;
  elapsedMs: number;
  percent: number;
}

const BUCKET_LABELS: Record<LoadoutBucket, string> = {
  '4pc': '4件套',
  '2+2': '2+2套装',
  '2pc': '2件套+强散',
  rainbow: '纯强散',
};

function getSetMaxStacks(setId: string): number {
  const catalogSets =
    (getOverrides().buffCatalog.equipmentSets as Array<{
      setId: string;
      fourPiece?: { structured?: Record<string, unknown> };
    }>) ?? [];
  const entry = catalogSets.find((s) => s.setId === setId);
  const st = entry?.fourPiece?.structured;
  if (!st) return 1;
  if (typeof st.maxStacks === 'number') return st.maxStacks;
  if (Array.isArray(st.effects)) {
    for (const ef of st.effects as Array<Record<string, unknown>>) {
      if (typeof ef.maxStacks === 'number') return ef.maxStacks;
    }
  }
  return 1;
}

export const useOptimizerStore = defineStore('optimizer', () => {
  const calcStore = useCalculatorStore();
  const presetStore = usePresetStore();

  // Slot lock state (default: weapon + soul locked -> fast <500ms 4-armor search)
  const lockedSlots = ref<LockedSlots>({
    1: true,
    2: false,
    3: false,
    4: false,
    5: false,
    soul: true,
  });

  // Endgame assumption controls
  const quality = ref<EquipQualityTier>(5);
  const enhanceLevel = ref<number>(15);
  const useMaxStar = ref<boolean>(true);
  const soulLevel = ref<number>(100);
  const soulStage = ref<number>(5);
  const rarityFilter = ref<RarityFilter>('5star');
  const conditionalSetStacks = ref<Record<string, number>>({});
  const assumeConditionalAffixes = ref<boolean>(false);

  // Objective & constraints
  const targetMode = ref<TargetMode>('combo');
  const sortMetric = ref<SortMetric>('expected');
  const singleSegmentIncludeOverdrive = ref<boolean>(false);
  const minCritRatePct = ref<number | null>(null);
  const minHp = ref<number | null>(null);
  const minDef = ref<number | null>(null);
  const minOverdrive = ref<number | null>(null);
  const topN = ref<number>(10);
  const maxWeaponSoulPairs = ref<number>(28);

  // Execution state
  const isRunning = ref<boolean>(false);
  const wasCancelled = ref<boolean>(false);
  const activeRequestId = ref<string | null>(null);
  const progress = ref<OptimizerProgressState>({
    evaluated: 0,
    total: 0,
    elapsedMs: 0,
    percent: 0,
  });
  const result = ref<OptimizerResult | null>(null);
  const errorMessage = ref<string>('');
  const lastConfig = ref<OptimizerConfig | null>(null);

  let worker: Worker | null = null;

  function ensureWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    if (worker) return worker;

    worker = new Worker(new URL('../optimizer/optimizer.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<OptimizerWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.requestId !== activeRequestId.value) {
        return;
      }

      if (msg.type === 'progress') {
        const pct = msg.total > 0 ? Math.min(100, Math.round((msg.evaluated / msg.total) * 100)) : 0;
        progress.value = {
          evaluated: msg.evaluated,
          total: msg.total,
          elapsedMs: msg.elapsedMs,
          percent: pct,
        };
      } else if (msg.type === 'done') {
        result.value = msg.result;
        isRunning.value = false;
        wasCancelled.value = false;
        activeRequestId.value = null;
        progress.value = {
          evaluated: msg.result.stats.evaluatedCount,
          total: msg.result.stats.evaluatedCount,
          elapsedMs: msg.result.stats.elapsedMs,
          percent: 100,
        };
      } else if (msg.type === 'cancelled') {
        isRunning.value = false;
        wasCancelled.value = true;
        activeRequestId.value = null;
      } else if (msg.type === 'error') {
        errorMessage.value = msg.message || '优化器计算发生未知错误';
        isRunning.value = false;
        wasCancelled.value = false;
        activeRequestId.value = null;
      }
    };

    worker.onerror = (err: ErrorEvent) => {
      errorMessage.value = err.message || 'Web Worker 运行异常';
      isRunning.value = false;
      activeRequestId.value = null;
    };

    return worker;
  }

  function resolveSingleEntryFromCalc(): ComboEntry | undefined {
    const selected = calcStore.selectedSkillItem;
    if (selected) {
      if (calcStore.activeActor === 'hero' && calcStore.selectedSegmentItem) {
        const segEntry = calcStore.buildComboEntryFromSegment(
          selected.skillId,
          calcStore.selectedSegmentItem.segment.id,
          {
            count: 1,
            includeTriggeredOverdrive: singleSegmentIncludeOverdrive.value,
          },
        );
        if (segEntry) {
          return {
            ...segEntry,
            id: `opt-single-${selected.skillId}-${segEntry.segmentId}`,
          };
        }
      }
      return {
        id: `opt-single-${selected.skillId}`,
        actor: calcStore.activeActor,
        memberRole: 'mainDps',
        skillId: selected.skillId,
        skillLevel: selected.level,
        count: 1,
        override: calcStore.skillOverrides[selected.skillId]
          ? cloneDeep(calcStore.skillOverrides[selected.skillId])
          : undefined,
      };
    }
    const firstHero = calcStore.heroSkillResults[0];
    if (!firstHero) return undefined;
    return {
      id: `opt-single-${firstHero.skillId}`,
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: firstHero.skillId,
      skillLevel: firstHero.level,
      count: 1,
      override: calcStore.skillOverrides[firstHero.skillId]
        ? cloneDeep(calcStore.skillOverrides[firstHero.skillId])
        : undefined,
    };
  }

  function buildOptimizerConfig(): OptimizerConfig {
    const resolvedCombo = cloneDeep(calcStore.resolvedComboEntries);
    const singleEntry = resolveSingleEntryFromCalc();
    const effectiveMode: TargetMode =
      targetMode.value === 'combo' && resolvedCombo.length > 0 ? 'combo' : 'single';

    const cleanConditionalStacks: Record<string, number> = {};
    for (const [setId, val] of Object.entries(conditionalSetStacks.value)) {
      if (typeof val === 'number' && Number.isFinite(val)) {
        cleanConditionalStacks[setId] = Math.max(0, Math.trunc(val));
      }
    }

    const cfg: OptimizerConfig = {
      teamConfig: cloneDeep(calcStore.teamConfig),
      enemyConfig: cloneDeep(calcStore.enemyConfig),
      lockedSlots: cloneDeep(lockedSlots.value),
      quality: quality.value,
      enhanceLevel: Math.max(0, Math.min(15, Math.trunc(enhanceLevel.value))),
      useMaxStar: Boolean(useMaxStar.value),
      soulLevel: Math.max(1, Math.min(100, Math.trunc(soulLevel.value))),
      soulStage: Math.max(1, Math.min(5, Math.trunc(soulStage.value))),
      rarityFilter: rarityFilter.value,
      conditionalSetStacks:
        Object.keys(cleanConditionalStacks).length > 0 ? cleanConditionalStacks : undefined,
      assumeConditionalAffixes: Boolean(assumeConditionalAffixes.value),
      assumeConditionalSoulPassives: !lockedSlots.value.soul,
      targetMode: effectiveMode,
      singleEntry: effectiveMode === 'single' ? singleEntry : undefined,
      comboEntries: effectiveMode === 'combo' ? resolvedCombo : undefined,
      sortMetric: sortMetric.value,
      minCritRate:
        minCritRatePct.value !== null && minCritRatePct.value > 0
          ? Math.max(0, Math.min(1, minCritRatePct.value / 100))
          : undefined,
      minHp: minHp.value !== null && minHp.value > 0 ? minHp.value : undefined,
      minDef: minDef.value !== null && minDef.value > 0 ? minDef.value : undefined,
      minOverdrive:
        minOverdrive.value !== null && minOverdrive.value > 0 ? minOverdrive.value : undefined,
      topN: Math.max(1, Math.min(50, Math.trunc(topN.value))),
      maxWeaponSoulPairs: Math.max(4, Math.min(80, Math.trunc(maxWeaponSoulPairs.value))),
    };

    return cfg;
  }

  function runOptimization(): void {
    const w = ensureWorker();
    if (!w) {
      errorMessage.value = '当前环境不支持 Web Worker';
      return;
    }

    if (activeRequestId.value) {
      const cancelMsg: OptimizerWorkerRequest = {
        type: 'cancel',
        requestId: activeRequestId.value,
      };
      w.postMessage(cancelMsg);
    }

    const reqId = generateId('opt');
    const cfg = buildOptimizerConfig();
    lastConfig.value = cfg;
    activeRequestId.value = reqId;
    isRunning.value = true;
    wasCancelled.value = false;
    errorMessage.value = '';
    progress.value = {
      evaluated: 0,
      total: 0,
      elapsedMs: 0,
      percent: 0,
    };

    const startMsg: OptimizerWorkerRequest = {
      type: 'start',
      requestId: reqId,
      config: cfg,
    };
    w.postMessage(startMsg);
  }

  function cancelOptimization(): void {
    if (worker && activeRequestId.value) {
      const msg: OptimizerWorkerRequest = {
        type: 'cancel',
        requestId: activeRequestId.value,
      };
      worker.postMessage(msg);
    }
    isRunning.value = false;
    wasCancelled.value = true;
    activeRequestId.value = null;
  }

  function lockOnlyFourArmor(): void {
    lockedSlots.value = {
      1: true,
      2: false,
      3: false,
      4: false,
      5: false,
      soul: true,
    };
  }

  function unlockAllSixSlots(): void {
    lockedSlots.value = {
      1: false,
      2: false,
      3: false,
      4: false,
      5: false,
      soul: false,
    };
  }

  function toggleSlotLock(slot: keyof LockedSlots): void {
    lockedSlots.value = {
      ...lockedSlots.value,
      [slot]: !lockedSlots.value[slot],
    };
  }

  function setConditionalSetStack(setId: string, stacks: number | null): void {
    const next = { ...conditionalSetStacks.value };
    if (stacks === null) {
      delete next[setId];
    } else {
      next[setId] = Math.max(0, Math.trunc(stacks));
    }
    conditionalSetStacks.value = next;
  }

  function resetConditionalSetStacks(): void {
    conditionalSetStacks.value = {};
  }

  function applyCandidate(candidate: OptimizerCandidate): void {
    calcStore.applyMainDpsLoadout(candidate.equips, candidate.soul);

    // Sync active 4pc set buffs & candidate soul passive on mainDps to match optimizer assumptions
    const nextChecked = calcStore.teamConfig.checkedBuffs.map((b) => ({ ...b }));
    for (const [setId, count] of Object.entries(candidate.activeSetCounts)) {
      if (count < 4) continue;
      const overrideVal = conditionalSetStacks.value[setId];
      if (overrideVal === 0) continue;
      const maxS = getSetMaxStacks(setId);
      const stacks = overrideVal ?? maxS;
      const existing = nextChecked.find(
        (b) =>
          (b.id === setId || b.id === `set-${setId}` || b.id === `set-4pc-${setId}`) &&
          (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
      if (existing) {
        existing.enabled = true;
        existing.stacks = stacks;
      } else {
        nextChecked.push({
          id: `set-${setId}`,
          enabled: true,
          stacks,
          sourceRole: 'mainDps',
        });
      }
    }

    if (candidate.soul && !lockedSlots.value.soul) {
      const sId = candidate.soul.soulId;
      const existingSoul = nextChecked.find(
        (b) =>
          (b.id === `soul-${sId}` || b.id === sId) &&
          (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
      if (existingSoul) {
        existingSoul.enabled = true;
      } else {
        nextChecked.push({
          id: `soul-${sId}`,
          enabled: true,
          sourceRole: 'mainDps',
        });
      }
    }

    calcStore.teamConfig.checkedBuffs = nextChecked;
  }

  function buildCandidateCompareSnapshot(
    candidate: OptimizerCandidate,
    customLabel?: string,
  ): CompareSnapshot {
    const baseCfg = lastConfig.value ?? buildOptimizerConfig();
    const candidateMainDps: HeroBuildConfig = {
      ...cloneDeep(baseCfg.teamConfig.mainDps),
      equips: cloneDeep(candidate.equips),
      soul: candidate.soul ? cloneDeep(candidate.soul) : null,
    };

    const effectiveTeam: TeamConfig = prepareOptimizerTeamConfig({
      ...baseCfg,
      teamConfig: {
        ...cloneDeep(baseCfg.teamConfig),
        mainDps: candidateMainDps,
      },
    });
    const enemy = cloneDeep(baseCfg.enemyConfig);
    const teamRes = resolveTeamEnvironment(effectiveTeam, enemy);
    const heroData = getHero(effectiveTeam.mainDps.heroId);
    const heroName = heroData?.name ?? effectiveTeam.mainDps.heroId;
    const panel = teamRes.heroes.mainDps!;

    const rawSelected = baseCfg.singleEntry ?? resolveSingleEntryFromCalc();
    const isHeroSkillCompatible =
      !rawSelected ||
      rawSelected.specialAction ||
      (rawSelected.actor === 'hero' &&
        heroData?.skills.some((s) => s.id === rawSelected.skillId)) ||
      (rawSelected.actor === 'pet' && Boolean(effectiveTeam.mainDps.pet));
    const fallbackHeroSkill = heroData?.skills.find(
      (s) => !s.id.endsWith('61') && !s.id.endsWith('62'),
    );
    const selectedEntry: ComboEntry | undefined = isHeroSkillCompatible
      ? rawSelected
      : fallbackHeroSkill
        ? {
            id: `opt-cmp-${fallbackHeroSkill.id}`,
            actor: 'hero',
            memberRole: 'mainDps',
            skillId: fallbackHeroSkill.id,
            skillLevel: 11,
            count: 1,
          }
        : undefined;

    const matchedSkillTitle = selectedEntry
      ? heroData?.skills.find((s) => s.id === selectedEntry.skillId)?.title
      : undefined;
    const baseSkillName = selectedEntry?.specialAction
      ? (calcStore.selectedSkillItem?.skillName ?? selectedEntry.specialAction)
      : (matchedSkillTitle ?? calcStore.selectedSkillItem?.skillName ?? '单招预览');
    const selectedSkillName = selectedEntry?.segmentLabel
      ? `${baseSkillName} · ${selectedEntry.segmentLabel}`
      : baseSkillName;
    const selectedSkillResult = selectedEntry
      ? evaluateComboEntryDamage(selectedEntry, effectiveTeam, teamRes, enemy)
      : null;

    const comboList =
      baseCfg.comboEntries && baseCfg.comboEntries.length > 0
        ? baseCfg.comboEntries
        : calcStore.resolvedComboEntries;
    const comboRes =
      comboList.length > 0
        ? evaluateCombo(comboList, effectiveTeam, enemy, teamRes)
        : null;

    const bucketLabel = BUCKET_LABELS[candidate.bucket] ?? candidate.bucket;
    const defaultLabel = `优化·${bucketLabel} (${candidate.setSummary})`;

    return {
      id: generateId('cmp'),
      label: customLabel?.trim() || defaultLabel,
      capturedAt: new Date().toISOString(),
      heroId: effectiveTeam.mainDps.heroId,
      heroName,
      teamConfig: effectiveTeam,
      enemyConfig: enemy,
      panel: cloneDeep(panel),
      selectedSkillName,
      selectedSkillResult: selectedSkillResult ? cloneDeep(selectedSkillResult) : null,
      comboResult: comboRes ? cloneDeep(comboRes) : null,
      activeSetCounts: { ...teamRes.mainDpsSetCounts },
      activeAffixLevels: { ...teamRes.mainDpsAffixLevels },
    };
  }

  function sendCandidateToCompare(
    candidate: OptimizerCandidate,
    slot: 'A' | 'B',
    customLabel?: string,
  ): CompareSnapshot {
    const snap = buildCandidateCompareSnapshot(candidate, customLabel);
    presetStore.setCompareSlot(slot, snap);
    return snap;
  }

  const allEquipSetsWithMaxStacks = computed(() =>
    dataset.equipSets.map((s) => ({
      id: s.id,
      name: s.name,
      maxStacks: getSetMaxStacks(s.id),
      fourPcDesc: s.effects.find((ef) => ef.pieces === 4)?.description ?? '',
    })),
  );

  return {
    lockedSlots,
    quality,
    enhanceLevel,
    useMaxStar,
    soulLevel,
    soulStage,
    rarityFilter,
    conditionalSetStacks,
    assumeConditionalAffixes,
    targetMode,
    sortMetric,
    singleSegmentIncludeOverdrive,
    minCritRatePct,
    minHp,
    minDef,
    minOverdrive,
    topN,
    maxWeaponSoulPairs,
    isRunning,
    wasCancelled,
    activeRequestId,
    progress,
    result,
    errorMessage,
    lastConfig,
    allEquipSetsWithMaxStacks,
    buildOptimizerConfig,
    runOptimization,
    cancelOptimization,
    lockOnlyFourArmor,
    unlockAllSixSlots,
    toggleSlotLock,
    setConditionalSetStack,
    resetConditionalSetStacks,
    applyCandidate,
    buildCandidateCompareSnapshot,
    sendCandidateToCompare,
  };
});
