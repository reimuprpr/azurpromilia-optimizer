import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { solveGearOptimization } from '@/optimizer';
import { useCalculatorStore } from '../calculatorStore';
import { useOptimizerStore } from '../optimizerStore';
import { reconcileComboEntryAgainstSegments, usePresetStore } from '../presetStore';

describe('presetStore & calculatorStore integration', () => {
  beforeEach(() => {
    const storeMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storeMap.get(k) ?? null,
        setItem: (k: string, v: string) => storeMap.set(k, v),
        removeItem: (k: string) => storeMap.delete(k),
        clear: () => storeMap.clear(),
      },
    });
    setActivePinia(createPinia());
  });

  it('initializes starter Xiaer preset with real engine damage, conversions, and bug-mode delta', () => {
    const calc = useCalculatorStore();
    expect(calc.teamConfig.mainDps.heroId).toBe('109002');
    expect(calc.heroSkillResults).toHaveLength(4);
    expect(calc.petSkillResults.length).toBeGreaterThan(0);
    expect(calc.comboResult.totalExpected).toBeGreaterThan(10000);
    expect(calc.marginalGains.length).toBeGreaterThanOrEqual(6);
    expect(calc.teamResolution.conversions.length).toBeGreaterThanOrEqual(4);

    // Switching bugMode from 'live' to 'fixed' updates Black/White & Luluka C6 conversion values
    const liveExpected = calc.comboResult.totalExpected;
    calc.setBugMode('fixed');
    const fixedExpected = calc.comboResult.totalExpected;
    expect(fixedExpected).not.toBe(liveExpected);
  });

  it('supports preset CRUD, deletion guard, and schema-validated JSON import/export', () => {
    const presetStore = usePresetStore();
    expect(presetStore.presets).toHaveLength(1);
    expect(presetStore.deletePreset(presetStore.activePresetId)).toBe(false);

    const dup = presetStore.duplicateActivePreset('测试副本');
    expect(presetStore.presets).toHaveLength(2);
    expect(presetStore.activePreset.name).toBe('测试副本');

    expect(presetStore.renamePreset(dup.id, '重命名方案')).toBe(true);
    expect(presetStore.activePreset.name).toBe('重命名方案');

    const jsonText = presetStore.exportPresetJson();
    expect(jsonText).toContain('promilia-calc-preset');

    const invalidRes = presetStore.importPresetJson('{bad json');
    expect(invalidRes.ok).toBe(false);

    const badHeroRes = presetStore.importPresetJson(
      JSON.stringify({
        schemaVersion: 1,
        preset: {
          name: '无效',
          teamConfig: {
            mainDps: { heroId: '999999', level: 100, rank: 12, affinityLevel: 10, constellation: 0, equips: {}, soul: null, pet: null, starGiftNodes: 60 },
            teammate1: null,
            teammate2: null,
            checkedBuffs: [],
            customBuffs: [],
            tuning: { marks: {}, overdriveActive: {} },
            bugMode: 'live',
          },
          enemyConfig: { enemyId: null, level: 80, isBroken: false, levelSuppressionEnabled: false, partMultiplier: 1, worldConflictModifier: 1, shield: 0 },
        },
      }),
    );
    expect(badHeroRes.ok).toBe(false);
    if (!badHeroRes.ok) {
      expect(badHeroRes.error).toContain('999999');
    }

    const okImport = presetStore.importPresetJson(jsonText);
    expect(okImport.ok).toBe(true);
    expect(presetStore.presets).toHaveLength(3);

    expect(presetStore.deletePreset(presetStore.activePresetId)).toBe(true);
    expect(presetStore.presets).toHaveLength(2);
  });

  it('handles hero switching, pet switching, loadout apply, and compare snapshot roundtrip', () => {
    const presetStore = usePresetStore();
    const calc = useCalculatorStore();

    const snapA = calc.sendToCompare('A', '夏儿原配');
    expect(presetStore.compareSlotA?.heroId).toBe('109002');
    expect(snapA.comboResult?.totalExpected).toBeGreaterThan(0);

    // Default compare label avoids duplicate heroName prefix
    const autoSnap = calc.captureCompareSnapshot();
    expect(autoSnap.label).toBe('夏儿 · 光水常规配队');

    // Stepping Luluka constellation down 6 -> 0 -> 6 keeps her crit-dmg conversion active
    expect(calc.teamResolution.conversions.some((c) => c.id === 'conv-hero-luluka-passive-critdmg-g6')).toBe(true);
    calc.updateMemberConstellation('teammate1', 0);
    expect(calc.teamResolution.conversions.some((c) => c.id === 'conv-hero-luluka-passive-critdmg-base')).toBe(true);
    expect(calc.teamResolution.conversions.some((c) => c.id === 'conv-hero-luluka-passive-critdmg-g6')).toBe(false);
    calc.updateMemberConstellation('teammate1', 6);
    expect(calc.teamResolution.conversions.some((c) => c.id === 'conv-hero-luluka-passive-critdmg-g6')).toBe(true);

    // Switch mainDps to 兰香子 (101014)
    calc.setHeroId('mainDps', '101014');
    expect(calc.teamConfig.mainDps.heroId).toBe('101014');
    expect(calc.heroSkillResults.every((s) => s.skillId.startsWith('101014'))).toBe(true);
    expect(calc.comboResult.totalExpected).toBeGreaterThan(0);

    // Apply compare slot A back to restore 夏儿
    expect(calc.applyCompareSnapshot('A')).toBe(true);
    expect(calc.teamConfig.mainDps.heroId).toBe('109002');

    // Apply loadout action
    calc.applyMainDpsLoadout({}, null);
    expect(calc.teamConfig.mainDps.soul).toBeNull();
    expect(Object.keys(calc.teamConfig.mainDps.equips)).toHaveLength(0);

    // Remove pet and switch back actor
    calc.setActiveActor('pet');
    expect(calc.activeActor).toBe('pet');
    calc.setPetId('mainDps', null);
    expect(calc.teamConfig.mainDps.pet).toBeNull();
    expect(calc.activeActor).toBe('hero');
  });

  it('builds structuredClone-safe optimizer config, captures candidate compare snapshots, and applies winner loadout', () => {
    const presetStore = usePresetStore();
    const calc = useCalculatorStore();
    const opt = useOptimizerStore();

    // Configure constraints & conditional stack overrides
    opt.minCritRatePct = 50;
    opt.targetMode = 'combo';
    opt.sortMetric = 'expected';
    opt.setConditionalSetStack('10', 1);

    const cfg = opt.buildOptimizerConfig();
    expect(cfg.minCritRate).toBe(0.5);
    expect(cfg.targetMode).toBe('combo');
    expect(cfg.comboEntries?.length).toBeGreaterThan(0);
    expect(cfg.conditionalSetStacks?.['10']).toBe(1);

    // Must be structuredClone-safe (no Vue Proxy objects) for Web Worker postMessage
    const cloned = structuredClone(cfg);
    expect(cloned.teamConfig.mainDps.heroId).toBe('109002');

    // Run real solver synchronously on constrained subset & verify compare snapshot + applyCandidate
    const optResult = solveGearOptimization({
      ...cloned,
      lockedSlots: { 1: true, 2: false, 3: false, 4: false, 5: false, soul: true },
      topN: 3,
    });
    expect(optResult.overall.length).toBeGreaterThan(0);

    const winner = optResult.overall[0];
    const snapB = opt.sendCandidateToCompare(winner, 'B');
    expect(presetStore.compareSlotB?.id).toBe(snapB.id);
    // resolveTeamEnvironment vs FrozenTeamEnv can differ by <= 1-2 ULP on rounding boundaries
    expect(Math.abs((snapB.comboResult?.totalExpected ?? 0) - winner.expected)).toBeLessThanOrEqual(2);
    expect(snapB.panel.stage3Preview['1']).toBeCloseTo(winner.stage3Preview['1'], 2);

    opt.applyCandidate(winner);
    expect(calc.teamConfig.mainDps.equips[2]?.equipId).toBe(winner.equips[2]?.equipId);
    expect(calc.comboResult.totalExpected).toBe(snapB.comboResult?.totalExpected);

    opt.cancelOptimization();
    expect(opt.isRunning).toBe(false);
    expect(opt.wasCancelled).toBe(true);
  });

  it('supports hero segment selection, segment/standalone overdrive combo building, and segment optimizer target', () => {
    const presetStore = usePresetStore();
    const calc = useCalculatorStore();
    const opt = useOptimizerStore();

    // Switch to 涂山小玉 (101010)
    calc.setHeroId('mainDps', '101010');
    const normalItem = calc.heroSkillResults.find((s) => s.skillId === '10101001')!;
    expect(normalItem.segments.length).toBeGreaterThanOrEqual(14);
    expect(normalItem.segmentSummarySets.map((ss) => ss.id)).toEqual(['normal_combo', 'enhanced_combo']);
    expect(normalItem.hasOverdriveTrigger).toBe(true);

    // Select 特殊重击 segment & configure Wind overdrive stacks
    calc.setSelectedSegment('special_heavy');
    expect(calc.selectedSegmentId).toBe('special_heavy');
    expect(calc.selectedSegmentItem?.segment.label).toBe('特殊重击');

    // Optimizer single-target resolves to that individual segment
    opt.targetMode = 'single';
    opt.singleSegmentIncludeOverdrive = true;
    const singleCfg = opt.buildOptimizerConfig();
    expect(singleCfg.targetMode).toBe('single');
    expect(singleCfg.singleEntry?.segmentId).toBe('special_heavy');
    expect(singleCfg.singleEntry?.groupIndices).toEqual([30, 31]);
    expect(singleCfg.singleEntry?.includeTriggeredOverdrive).toBe(true);

    // Add individual segment (A1) & triggered overdrive segment (特殊重击) & standalone Fire overdrive
    const prevLen = calc.comboEntries.length;
    const addedA1 = calc.addSegmentComboEntry('10101001', 'a1', { count: 2 });
    const addedSh = calc.addSegmentComboEntry('10101001', 'special_heavy', {
      includeTriggeredOverdrive: true,
      overdriveMarkStacks: 1,
    });
    const addedFireOd = calc.addStandaloneOverdriveComboEntry('overdriveBurst', {
      element: '火',
      stacks: 4,
      count: 1,
    });
    expect(addedA1?.segmentId).toBe('a1');
    expect(addedSh?.includeTriggeredOverdrive).toBe(true);
    expect(addedFireOd.specialElement).toBe('火');
    expect(calc.comboEntries.length).toBe(prevLen + 3);

    // Preset export/import preserves segment combo fields
    const exported = presetStore.exportPresetJson();
    const reimported = presetStore.importPresetJson(exported);
    expect(reimported.ok).toBe(true);
    if (reimported.ok) {
      expect(reimported.preset.selectedSegmentId).toBe('special_heavy');
      expect(
        reimported.preset.comboEntries.some(
          (e) => e.segmentId === 'special_heavy' && e.includeTriggeredOverdrive === true,
        ),
      ).toBe(true);
    }
  });

  it('prunes stale checkedBuffs on disableTeammate, hero switch, pet removal, and equip/soul clear while preserving global foods', () => {
    const calc = useCalculatorStore();
    // Add a global combat food buff (no sourceRole)
    calc.teamConfig.checkedBuffs.push({ id: 'food-301001', enabled: true });

    // Starter preset has teammate1 set-15 / soul-10032 and teammate2 set-16 / soul-10083
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'set-15' && b.sourceRole === 'teammate1')).toBe(true);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'soul-10032' && b.sourceRole === 'teammate1')).toBe(true);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'set-16' && b.sourceRole === 'teammate2')).toBe(true);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'soul-10083' && b.sourceRole === 'teammate2')).toBe(true);

    calc.disableTeammate('teammate1');
    calc.disableTeammate('teammate2');
    expect(calc.teamConfig.checkedBuffs.some((b) => b.sourceRole === 'teammate1')).toBe(false);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.sourceRole === 'teammate2')).toBe(false);

    // Clearing mainDps equips & soul prunes set-9 and soul-10071
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'set-9' && b.sourceRole === 'mainDps')).toBe(true);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'soul-10071' && b.sourceRole === 'mainDps')).toBe(true);
    calc.setMemberEquips('mainDps', {});
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'set-9' && b.sourceRole === 'mainDps')).toBe(false);
    calc.setMemberSoul('mainDps', null);
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'soul-10071' && b.sourceRole === 'mainDps')).toBe(false);

    // Switching hero clears old hero buffs & clears hardcoded Xiaer skill override
    calc.setHeroId('mainDps', '101008');
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id.startsWith('hb-109002-'))).toBe(false);
    expect(calc.skillOverrides['10900201']).toBeUndefined();

    // Global food buff remains intact
    expect(calc.teamConfig.checkedBuffs.some((b) => b.id === 'food-301001' && b.enabled)).toBe(true);
  });

  it('syncs constellation hb-* unlocks, c1/c4 maxStacks upgrades, and mutuallyExclusiveGroup switching', () => {
    const calc = useCalculatorStore();

    // 1. Peipei (101008): C0 -> C1 -> C2 -> C4 -> C6 -> C0
    calc.setHeroId('mainDps', '101008');
    calc.updateMemberConstellation('mainDps', 0);
    const hasEnabled = (id: string) =>
      calc.teamConfig.checkedBuffs.some(
        (b) => b.id === id && b.enabled && (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
    expect(hasEnabled('hb-101008-c1')).toBe(false);
    expect(hasEnabled('hb-101008-c6-mult')).toBe(false);

    calc.updateMemberConstellation('mainDps', 1);
    expect(hasEnabled('hb-101008-c1')).toBe(true);
    calc.updateMemberConstellation('mainDps', 6);
    expect(hasEnabled('hb-101008-c2')).toBe(true);
    expect(hasEnabled('hb-101008-c4')).toBe(true);
    expect(hasEnabled('hb-101008-c6-mult')).toBe(true);
    calc.updateMemberConstellation('mainDps', 0);
    expect(hasEnabled('hb-101008-c1')).toBe(false);
    expect(hasEnabled('hb-101008-c6-mult')).toBe(false);

    // 2. Ruby (103002): c4MaxStacks 6 -> 9 -> 6
    calc.setHeroId('mainDps', '103002');
    calc.updateMemberConstellation('mainDps', 0);
    const getStacks = (id: string) =>
      calc.teamConfig.checkedBuffs.find(
        (b) => b.id === id && b.enabled && (!b.sourceRole || b.sourceRole === 'mainDps'),
      )?.stacks;
    expect(getStacks('hb-103002-t1')).toBe(6);
    calc.updateMemberConstellation('mainDps', 4);
    expect(getStacks('hb-103002-t1')).toBe(9);
    calc.updateMemberConstellation('mainDps', 0);
    expect(getStacks('hb-103002-t1')).toBe(6);

    // 3. Misha (107002): c1MaxStacks 1 -> 2 -> 1
    calc.setHeroId('mainDps', '107002');
    calc.updateMemberConstellation('mainDps', 0);
    calc.updateMemberConstellation('mainDps', 1);
    expect(getStacks('hb-107002-na-def')).toBe(2);
    calc.updateMemberConstellation('mainDps', 0);
    expect(getStacks('hb-107002-na-def')).toBe(1);

    // 4. Starfarer (199001): mutuallyExclusiveGroup C2 vs C6
    calc.setHeroId('mainDps', '199001');
    calc.updateMemberConstellation('mainDps', 2);
    expect(hasEnabled('hb-199001-c2')).toBe(true);
    expect(hasEnabled('hb-199001-c6')).toBe(false);
    calc.updateMemberConstellation('mainDps', 6);
    expect(hasEnabled('hb-199001-c6')).toBe(true);
    expect(hasEnabled('hb-199001-c2')).toBe(false);
    calc.updateMemberConstellation('mainDps', 2);
    expect(hasEnabled('hb-199001-c2')).toBe(true);
    expect(hasEnabled('hb-199001-c6')).toBe(false);
  });

  it('reconciles Peipei 10100813 per-hit order & totals (0 vs >=2 marks), counter ratio, and multi-element marginalGains', () => {
    const calc = useCalculatorStore();
    calc.disableTeammate('teammate1');
    calc.disableTeammate('teammate2');
    calc.setHeroId('mainDps', '101008');
    calc.setPetId('mainDps', null);
    calc.setMemberEquips('mainDps', {});
    calc.setMemberSoul('mainDps', null);
    calc.updateMemberConstellation('mainDps', 0);
    calc.teamConfig.checkedBuffs = [];
    calc.teamConfig.tuning = { marks: {}, overdriveActive: {} };
    calc.updateSkillLevel({ actor: 'hero', skillId: '10100813', level: 12 });
    calc.selectedSkillId = '10100813';
    calc.selectedSegmentId = 'ultimate';
    calc.comboEntries = [];

    const sumByElem = (groups: NonNullable<typeof ult0.result.perGroupResults>) => {
      let earth = 0;
      let light = 0;
      for (const g of groups) {
        const pct = g.breakdown.skillMult * (g.hitCount ?? 1) * 100;
        if (g.element === '地') earth += pct;
        if (g.element === '光') light += pct;
      }
      return { earth, light, total: earth + light };
    };

    // 0 marks: [6(×7), 1, 2, 4, 5] -> 1995.0% Earth + 787.5% Light = 2782.5%
    const ult0 = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    const groups0 = ult0.segments[0].result.perGroupResults!;
    expect(groups0.map((g) => g.groupIndex)).toEqual([6, 1, 2, 4, 5]);
    expect(groups0[0].hitCount).toBe(7);
    expect(ult0.result.perGroupResults!.map((g) => g.groupIndex)).toEqual([6, 1, 2, 4, 5]);
    const sums0 = sumByElem(groups0);
    expect(sums0.earth).toBeCloseTo(1995.0, 2);
    expect(sums0.light).toBeCloseTo(787.5, 2);
    expect(sums0.total).toBeCloseTo(2782.5, 2);

    // On default 310690 (Dark boss), #4 光 gets ×1.25 counter vs #5 地 ×1.00
    const hit4Dark = groups0.find((g) => g.groupIndex === 4)!;
    const hit5Dark = groups0.find((g) => g.groupIndex === 5)!;
    expect(hit4Dark.breakdown.counterZone).toBe(1.25);
    expect(hit5Dark.breakdown.counterZone).toBe(1.0);
    expect(hit4Dark.nonCrit).toBe(2385);
    expect(hit5Dark.nonCrit).toBe(1908);

    // >=2 地 marks: #3 replaces #2 -> 2593.5% Earth + 787.5% Light = 3381.0%
    calc.teamConfig.tuning = { marks: { 地: 2 }, overdriveActive: {} };
    const ultGeo2 = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    const groupsGeo2 = ultGeo2.segments[0].result.perGroupResults!;
    expect(groupsGeo2.map((g) => g.groupIndex)).toEqual([6, 1, 3, 4, 5]);
    const sumsGeo2 = sumByElem(groupsGeo2);
    expect(sumsGeo2.earth).toBeCloseTo(2593.5, 2);
    expect(sumsGeo2.light).toBeCloseTo(787.5, 2);
    expect(sumsGeo2.total).toBeCloseTo(3381.0, 2);

    // >=2 光 marks (0 地 marks): also triggers 2593.5% Earth + 787.5% Light
    calc.teamConfig.tuning = { marks: { 光: 2 }, overdriveActive: {} };
    const ultLight2 = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    expect(ultLight2.segments[0].result.perGroupResults!.map((g) => g.groupIndex)).toEqual([6, 1, 3, 4, 5]);

    // Manual override 'off' disables detonation despite >=2 marks
    calc.updateSkillOverride({
      skillId: '10100813',
      override: { conditionalBranches: { 'branch-10100813-earth-detonate': 'off' } },
    });
    const ultForcedOff = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    expect(ultForcedOff.segments[0].result.perGroupResults!.map((g) => g.groupIndex)).toEqual([6, 1, 2, 4, 5]);

    // Multi-element marginalGains reports BOTH 地属伤 +10% and 光属伤 +10%
    calc.updateSkillOverride({ skillId: '10100813', override: undefined });
    calc.teamConfig.tuning = { marks: {}, overdriveActive: {} };
    const earthGain = calc.marginalGains.find((m) => m.label.startsWith('地属伤'));
    const lightGain = calc.marginalGains.find((m) => m.label.startsWith('光属伤'));
    expect(earthGain).toBeDefined();
    expect(lightGain).toBeDefined();
    expect(earthGain!.relativeGainPct).toBeGreaterThan(lightGain!.relativeGainPct);

    // On neutral dummy (no enemy element), #4 光 === #5 地
    calc.enemyConfig = { ...calc.enemyConfig, enemyId: null, elementsOverride: undefined };
    const ultNeutral = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    const g4Neutral = ultNeutral.segments[0].result.perGroupResults!.find((g) => g.groupIndex === 4)!;
    const g5Neutral = ultNeutral.segments[0].result.perGroupResults!.find((g) => g.groupIndex === 5)!;
    expect(g4Neutral.nonCrit).toBe(g5Neutral.nonCrit);
  });

  it('heals stale imported & persisted presets (pruning dead checkedBuffs, reconciling comboEntries, preserving summary sets)', () => {
    const presetStore = usePresetStore();
    const calc = useCalculatorStore();

    // 1. Import a legacy Peipei preset shaped like 佩佩常规配队.json
    const legacyPayload = {
      format: 'promilia-calc-preset',
      schemaVersion: 1,
      preset: {
        id: 'legacy-peipei',
        name: '佩佩常规配队',
        updatedAt: '2026-01-01T00:00:00.000Z',
        teamConfig: {
          mainDps: {
            heroId: '101008',
            level: 100,
            rank: 12,
            starGiftNodes: 60,
            affinityLevel: 10,
            constellation: 0,
            soul: null,
            equips: {},
            pet: null,
            skillLevels: { '10100812': 11, '10100813': 12, '10100821': 11 },
          },
          teammate1: null,
          teammate2: null,
          checkedBuffs: [
            { id: 'set-9', enabled: true, stacks: 10, sourceRole: 'mainDps' },
            { id: 'soul-10071', enabled: true, sourceRole: 'mainDps' },
            { id: 'set-15', enabled: true, sourceRole: 'teammate1' },
            { id: 'soul-10032', enabled: true, sourceRole: 'teammate1' },
            { id: 'set-16', enabled: true, sourceRole: 'teammate2' },
            { id: 'soul-10083', enabled: true, sourceRole: 'teammate2' },
            { id: 'set-13', enabled: true, stacks: 6, sourceRole: 'mainDps' },
            { id: 'soul-10122', enabled: true, sourceRole: 'mainDps' },
            { id: 'soul-10021', enabled: true, stacks: 1, sourceRole: 'mainDps' },
          ],
          tuning: { marks: { 水: 0, 光: 0 }, overdriveActive: {} },
          customBuffs: [],
          bugMode: 'live',
          hasShield: true,
          hasRecentHeal: true,
        },
        enemyConfig: {
          enemyId: '310690',
          level: 90,
          isBroken: false,
          levelSuppressionEnabled: false,
          stageExemptsLvPressure: false,
          partMultiplier: 1,
          worldConflictModifier: 1,
          shield: 0,
        },
        activeActor: 'hero',
        selectedSkillId: '10100813',
        selectedSegmentId: 'ultimate',
        skillOverrides: {},
        comboEntries: [
          {
            id: 'legacy-ult',
            actor: 'hero',
            memberRole: 'mainDps',
            skillId: '10100813',
            skillLevel: 12,
            segmentId: 'ultimate',
            segmentLabel: '星决技',
            groupIndices: [1, 2, 3, 4, 5, 6],
            groupHitCounts: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1 },
            count: 1,
          },
        ],
      },
    };

    const imported = presetStore.importPresetJson(JSON.stringify(legacyPayload));
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;

    // All 9 stale role buffs pruned on import
    expect(imported.preset.teamConfig.checkedBuffs).toEqual([]);
    expect(calc.teamConfig.checkedBuffs).toEqual([]);

    // Legacy 10100813.ultimate [1..6] reconciled to [6(×7), 1, 2, 4, 5] -> 2782.5% / expected 22,203
    expect(imported.preset.comboEntries[0].groupIndices).toEqual([6, 1, 2, 4, 5]);
    expect(imported.preset.comboEntries[0].groupHitCounts).toEqual({ 6: 7, 1: 1, 2: 1, 4: 1, 5: 1 });
    expect(calc.comboResult.totalExpected).toBe(22203);
    const ultCard = calc.heroSkillResults.find((s) => s.skillId === '10100813')!;
    expect(calc.comboResult.totalExpected).toBe(ultCard.result.expected);

    // Raising 地 marks to 2 dynamically swaps #2 -> #3 inside reconciled combo entry (3381.0%)
    calc.teamConfig.tuning = { marks: { 地: 2 }, overdriveActive: {} };
    const comboGroupsGeo2 = calc.comboResult.entries[0].single.perGroupResults!;
    expect(comboGroupsGeo2.map((g) => g.groupIndex)).toEqual([6, 1, 3, 4, 5]);
    const comboMultGeo2 = comboGroupsGeo2.reduce(
      (acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1) * 100,
      0,
    );
    expect(comboMultGeo2).toBeCloseTo(3381.0, 2);

    // 2. Multi-segment summary-set guardrail: segmentLabel matches summarySet even when segmentId = singleOd
    const summaryEntry = reconcileComboEntryAgainstSegments(
      {
        id: 'summary-eheavy',
        actor: 'hero',
        memberRole: 'mainDps',
        skillId: '10100801',
        skillLevel: 12,
        segmentId: 'eheavy_4',
        segmentLabel: '强化重击全套 (1~4段)',
        groupIndices: [13, 15],
        groupHitCounts: { 13: 1, 15: 1 },
        count: 1,
        includeTriggeredOverdrive: true,
      },
      imported.preset.teamConfig.mainDps,
    );
    expect(summaryEntry.segmentId).toBe('eheavy_4');
    expect(summaryEntry.groupIndices).toEqual([13, 15, 16, 18, 19, 20, 22, 23, 24, 25, 26, 28]);
    expect(summaryEntry.groupHitCounts).toEqual({
      13: 1,
      15: 1,
      16: 1,
      18: 1,
      19: 2,
      20: 1,
      22: 2,
      23: 1,
      24: 3,
      25: 2,
      26: 1,
      28: 2,
    });

    // 3. Persisted localStorage state healing (loadInitialState)
    const persistedPreset = {
      ...legacyPayload.preset,
      teamConfig: {
        ...legacyPayload.preset.teamConfig,
        checkedBuffs: [
          ...legacyPayload.preset.teamConfig.checkedBuffs,
          { id: 'food-301001', enabled: true },
        ],
      },
    };
    localStorage.setItem(
      'promilia_damage_calc_state_v1',
      JSON.stringify({
        schemaVersion: 1,
        activePresetId: 'legacy-peipei',
        presets: [persistedPreset],
        isDark: true,
        compareSlotA: null,
        compareSlotB: null,
      }),
    );

    setActivePinia(createPinia());
    const reloadedPresetStore = usePresetStore();
    const reloadedCalc = useCalculatorStore();
    // Dead role buffs stripped while untagged global food survives
    expect(reloadedPresetStore.activePreset.teamConfig.checkedBuffs).toEqual([
      { id: 'food-301001', enabled: true },
    ]);
    expect(reloadedPresetStore.activePreset.comboEntries[0].groupIndices).toEqual([6, 1, 2, 4, 5]);
    expect(reloadedPresetStore.activePreset.comboEntries[0].groupHitCounts).toEqual({
      6: 7,
      1: 1,
      2: 1,
      4: 1,
      5: 1,
    });
    expect(reloadedCalc.comboEntries[0].groupIndices).toEqual([6, 1, 2, 4, 5]);
  });
});
