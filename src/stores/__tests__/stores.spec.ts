import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { solveGearOptimization } from '@/optimizer';
import { useCalculatorStore } from '../calculatorStore';
import { useOptimizerStore } from '../optimizerStore';
import { usePresetStore } from '../presetStore';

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
});
