import { describe, expect, it } from 'vitest';
import { dataset, getHero } from '@/data/loader';
import {
  buildSkillSegments,
  evaluateCombo,
  evaluateSingleSkill,
  evaluateSkillSegments,
  resolveComboEntryOverdrivePlan,
  type ComboEntry,
  type ElementName,
  type EnemyConfig,
  type HeroBuildConfig,
  type TeamConfig,
} from '../index';

function makeHeroConfig(heroId: string, constellation = 0): HeroBuildConfig {
  return {
    heroId,
    level: 100,
    rank: 12,
    starGiftNodes: 60,
    affinityLevel: 10,
    constellation,
    soul: null,
    equips: {},
    pet: null,
  };
}

function makeTeamConfig(heroId: string, constellation = 0): TeamConfig {
  return {
    mainDps: makeHeroConfig(heroId, constellation),
    teammate1: null,
    teammate2: null,
    checkedBuffs: [],
    tuning: { marks: {}, overdriveActive: {} },
    customBuffs: [],
    bugMode: 'live',
  };
}

function makeEnemyConfig(): EnemyConfig {
  return {
    enemyId: null,
    level: 90,
    defOverride: 900,
    elementsOverride: ['地'],
    isBroken: false,
    levelSuppressionEnabled: true,
    stageExemptsLvPressure: false,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
  };
}

describe('Skill segments & Overdrive trigger metadata (all 23 heroes)', () => {
  it('verifies 涂山小玉 (101010) Lv5 move segments match official in-game percentages and Wind/Light overdrive triggers', () => {
    const teamC0 = makeTeamConfig('101010', 0);
    const enemy = makeEnemyConfig();

    const normalEval = evaluateSkillSegments({
      heroId: '101010',
      skillId: '10101001',
      skillLevel: 5,
      team: teamC0,
      enemy,
    });

    const segMap = new Map(normalEval.segments.map((s) => [s.segment.id, s]));
    expect(segMap.get('a1')?.segment.totalMultiplier).toBeCloseTo(0.28, 5);
    expect(segMap.get('a2')?.segment.totalMultiplier).toBeCloseTo(0.7, 5);
    expect(segMap.get('a3')?.segment.totalMultiplier).toBeCloseTo(1.12, 5);
    expect(segMap.get('a4')?.segment.totalMultiplier).toBeCloseTo(1.12, 5);
    expect(segMap.get('a5')?.segment.totalMultiplier).toBeCloseTo(1.792, 5);

    // Mutually exclusive sets: normal 5-hit (501.2%) vs 与君结缘 3-hit (532%)
    const normalSet = normalEval.summarySets.find((s) => s.id === 'normal_combo');
    const enhancedSet = normalEval.summarySets.find((s) => s.id === 'enhanced_combo');
    expect(normalSet).toBeDefined();
    expect(enhancedSet).toBeDefined();
    expect(normalSet!.totalMultiplier).toBeCloseTo(5.012, 5);
    expect(enhancedSet!.totalMultiplier).toBeCloseTo(5.32, 5);

    // Enhanced A1~A3
    expect(segMap.get('ea1')?.segment.totalMultiplier).toBeCloseTo(1.68, 5);
    expect(segMap.get('ea2')?.segment.totalMultiplier).toBeCloseTo(2.24, 5);
    expect(segMap.get('ea3')?.segment.totalMultiplier).toBeCloseTo(1.4, 5);

    // Heavy / Enhanced Heavy / Special Heavy / Enhanced Special Heavy / Dash / Plunge
    expect(segMap.get('heavy')?.segment.totalMultiplier).toBeCloseTo(2.03, 5);
    expect(segMap.get('enhanced_heavy')?.segment.totalMultiplier).toBeCloseTo(1.89, 5);
    expect(segMap.get('special_heavy')?.segment.totalMultiplier).toBeCloseTo(2.24, 5);
    expect(segMap.get('enhanced_special_heavy')?.segment.totalMultiplier).toBeCloseTo(3.024, 5);
    expect(segMap.get('dash')?.segment.totalMultiplier).toBeCloseTo(0.546, 5);
    expect(segMap.get('plunge')?.segment.totalMultiplier).toBeCloseTo(0.868, 5);

    // Summary set totals equal exact sum of member segments (zero blind sum across forms)
    const expectedNormalSum = ['a1', 'a2', 'a3', 'a4', 'a5'].reduce(
      (sum, id) => sum + (segMap.get(id)?.result.expected ?? 0),
      0,
    );
    expect(normalSet!.expected).toBe(expectedNormalSum);
    const expectedEnhancedSum = ['ea1', 'ea2', 'ea3'].reduce(
      (sum, id) => sum + (segMap.get(id)?.result.expected ?? 0),
      0,
    );
    expect(enhancedSet!.expected).toBe(expectedEnhancedSum);

    // Special heavy triggers 1x Wind Overdrive at C0, and up to 2 stacks at C6
    const sh = segMap.get('special_heavy')!;
    expect(sh.segment.overdriveTrigger?.element).toBe('风');
    expect(sh.segment.overdriveTrigger?.defaultMarkStacks).toBe(1);
    expect(sh.segment.overdriveTrigger?.maxMarkStacks).toBe(1);
    expect(sh.overdriveResults).toHaveLength(1);
    expect(sh.overdriveResults![0].burstResult.track).toBe('overdrive');
    expect(sh.overdriveResults![0].burstResult.breakdown.skillMult).toBeCloseTo(0.4, 5);
    expect(sh.combinedWithOverdrive!.expected).toBe(
      sh.result.expected + sh.overdriveResults![0].totalExpected,
    );

    // Verify C6 upgrade enables 2 Wind mark stacks on special heavy
    const builtC6 = buildSkillSegments('101010', '10101001', 5, 6);
    const shC6 = builtC6.segments.find((s) => s.id === 'special_heavy')!;
    expect(shC6.overdriveTrigger?.maxMarkStacks).toBe(2);

    // 10101012 落花影 = 420% + Light Overdrive (Burst + True follow-up!) + Coop 56%
    const skillEval = evaluateSkillSegments({
      heroId: '101010',
      skillId: '10101012',
      skillLevel: 5,
      team: teamC0,
      enemy,
    });
    const skillSeg = skillEval.segments.find((s) => s.segment.id === 'skill')!;
    expect(skillSeg.segment.totalMultiplier).toBeCloseTo(4.2, 5);
    expect(skillSeg.overdriveResults).toHaveLength(1);
    expect(skillSeg.overdriveResults![0].element).toBe('光');
    expect(skillSeg.overdriveResults![0].followupKind).toBe('lightOverdriveTrue');
    expect(skillSeg.overdriveResults![0].followupResult?.track).toBe('true');

    // 10101013 世间缘 = 1064% + simultaneous Wind & Light Overdrive triggers
    const ultEval = evaluateSkillSegments({
      heroId: '101010',
      skillId: '10101013',
      skillLevel: 5,
      team: teamC0,
      enemy,
    });
    const ultSeg = ultEval.segments[0];
    expect(ultSeg.segment.totalMultiplier).toBeCloseTo(10.64, 5);
    expect(ultSeg.overdriveResults?.map((o) => o.element)).toEqual(['风', '光']);
  });

  it('builds clean, non-empty move segments for every active direct-damage skill across all 23 heroes', () => {
    expect(dataset.heroes).toHaveLength(23);
    for (const hero of dataset.heroes) {
      for (const skill of hero.skills) {
        if (skill.id.endsWith('61') || skill.id.endsWith('62')) continue;
        const built = buildSkillSegments(hero.id, skill.id, 1, 0);
        expect(built.segments.length).toBeGreaterThan(0);
        for (const seg of built.segments) {
          expect(seg.groupIndices.length).toBeGreaterThan(0);
          expect(seg.hitCount).toBeGreaterThanOrEqual(1);
          expect(seg.totalMultiplier).toBeGreaterThan(0);
        }
      }
    }
  });

  it('evaluates segment ComboEntry with includeTriggeredOverdrive & all 9 elements standalone overdriveBurst', () => {
    const team = makeTeamConfig('101010', 6);
    const enemy = makeEnemyConfig();
    const seg = buildSkillSegments('101010', '10101001', 5, 6).segments.find(
      (s) => s.id === 'special_heavy',
    )!;

    const baseEntry: ComboEntry = {
      id: 'sh-base',
      actor: 'hero',
      skillId: '10101001',
      skillLevel: 5,
      groupIndices: seg.groupIndices,
      groupHitCounts: seg.groupHitCounts,
      segmentId: seg.id,
      segmentLabel: seg.label,
      count: 1,
    };
    const withOdEntry: ComboEntry = {
      ...baseEntry,
      id: 'sh-od',
      includeTriggeredOverdrive: true,
      overdriveMarkStacks: 2,
    };
    const standaloneWind2: ComboEntry = {
      id: 'od-wind-2',
      actor: 'hero',
      skillId: '__special_overdriveBurst',
      skillLevel: 1,
      count: 1,
      specialAction: 'overdriveBurst',
      specialElement: '风',
      specialStacks: 2,
    };

    const baseRes = evaluateSingleSkill(baseEntry, team, enemy);
    const odRes = evaluateSingleSkill(standaloneWind2, team, enemy);
    const combinedRes = evaluateSingleSkill(withOdEntry, team, enemy);

    expect(combinedRes.single.triggeredOverdrive).toHaveLength(1);
    expect(combinedRes.totalExpected).toBe(baseRes.totalExpected + odRes.totalExpected);

    // Every single one of the 9 elements must be cleanly evaluable in standalone overdriveBurst
    const allNineElements: ElementName[] = ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'];
    const entries: ComboEntry[] = allNineElements.map((el) => ({
      id: `od-${el}`,
      actor: 'hero',
      skillId: `__special_overdriveBurst_${el}`,
      skillLevel: 1,
      count: 1,
      specialAction: 'overdriveBurst',
      specialElement: el,
      specialStacks: 3,
    }));
    const combo = evaluateCombo(entries, team, enemy);
    expect(combo.entries).toHaveLength(9);
    for (const item of combo.entries) {
      expect(item.single.track).toBe('overdrive');
      expect(item.totalExpected).toBeGreaterThan(0);
      expect(item.single.breakdown.skillMult).toBeCloseTo(1.2, 5);
    }
  });

  it('accurately covers overdrive triggers across all 14 trigger heroes and excludes non-trigger heroes', () => {
    const triggerHeroIds = [
      '101010',
      '103002',
      '107001',
      '107002',
      '107003',
      '108001',
      '108002',
      '108005',
      '109001',
      '111001',
      '112001',
      '112002',
      '199003',
    ];
    for (const hid of triggerHeroIds) {
      const hero = getHero(hid)!;
      const allTriggers = hero.skills.flatMap((sk) =>
        buildSkillSegments(hid, sk.id, 1, 0).skillOverdriveTriggers,
      );
      expect(allTriggers.length).toBeGreaterThan(0);
    }

    // Fire trigger hero (108001 A5) plans Fire burst + 6-tick burn follow-up
    const firePlan = resolveComboEntryOverdrivePlan(
      '108001',
      {
        id: 'talala-a5',
        actor: 'hero',
        skillId: '10800101',
        skillLevel: 1,
        segmentId: 'a5',
        groupIndices: [8, 9],
        includeTriggeredOverdrive: true,
        count: 1,
      },
      0,
    );
    expect(firePlan).toEqual([
      { element: '火', stacks: 1, count: 1, includeFollowup: true },
    ]);

    // Non-overdrive-trigger heroes have zero skill overdrive triggers
    for (const hid of ['101003', '101007', '101008', '101014', '102001', '108003', '109002', '199001', '199002', '199008']) {
      const hero = getHero(hid)!;
      const allTriggers = hero.skills.flatMap((sk) =>
        buildSkillSegments(hid, sk.id, 1, 0).skillOverdriveTriggers,
      );
      expect(allTriggers).toHaveLength(0);
    }
  });

  it('prevents fallback bucket misrouting, removes duplicate/anomaly groups, preserves default confidence, and scales fireOverdriveBurn preRound*', () => {
    // 1. 10200101 莉莉: Heavy / Dash / Plunge must not be swallowed into A1 / A2 / A5
    const liliBuilt = buildSkillSegments('102001', '10200101', 1, 0);
    const liliSet = liliBuilt.summarySets.find((s) => s.id === 'normal_combo')!;
    const liliNormalSum = liliSet.segmentIds
      .map((id) => liliBuilt.segments.find((s) => s.id === id)?.totalMultiplier ?? 0)
      .reduce((a, b) => a + b, 0);
    expect(liliNormalSum).toBeCloseTo(2.45, 5);
    expect(liliBuilt.segments.find((s) => s.id === 'heavy')?.totalMultiplier).toBeCloseTo(0.6, 5);
    expect(liliBuilt.segments.find((s) => s.id === 'dash')?.totalMultiplier).toBeCloseTo(0.2, 5);
    expect(liliBuilt.segments.find((s) => s.id === 'plunge')?.totalMultiplier).toBeCloseTo(0.4, 5);

    // 19900201 星临者（男）: Dash must not be swallowed into A4
    const starMaleBuilt = buildSkillSegments('199002', '19900201', 1, 0);
    expect(starMaleBuilt.segments.find((s) => s.id === 'dash')?.totalMultiplier).toBeCloseTo(0.15, 5);

    // 2. 10700112 & 10700101 西芙莉雅: Wood OD binds onto skill/heavy_bloom4 & coop_combo excludes 1000% anomaly
    const xflSkillBuilt = buildSkillSegments('107001', '10700112', 1, 0);
    expect(xflSkillBuilt.segments.find((s) => s.id === 'skill')?.overdriveTrigger?.element).toBe('木');
    expect(xflSkillBuilt.segments.find((s) => s.id === 'coop_combo')?.totalMultiplier).toBeCloseTo(0.4, 5);

    const xflNormalBuilt = buildSkillSegments('107001', '10700101', 1, 0);
    expect(xflNormalBuilt.segments.find((s) => s.id === 'heavy_bloom4')?.overdriveTrigger).toBeDefined();
    expect(xflNormalBuilt.segments.some((s) => s.groupIndices.includes(19))).toBe(false);

    // 3. 101007 芃芃 & 199008 枫糖 & 103002 红宝石: no duplicated variants or phantom A5 or duplicate labels
    const ppE = buildSkillSegments('101007', '10100712', 1, 0);
    expect(ppE.segments.find((s) => s.id === 'skill')?.totalMultiplier).toBeCloseTo(1.65, 5);
    const ppQ = buildSkillSegments('101007', '10100713', 1, 0);
    expect(ppQ.segments.find((s) => s.id === 'ultimate')?.totalMultiplier).toBeCloseTo(7.5, 5);
    const ppNA = buildSkillSegments('101007', '10100701', 1, 0);
    expect(ppNA.segments.find((s) => s.id === 'derived_heavy')?.totalMultiplier).toBeCloseTo(1.7, 5);
    expect(ppNA.segments.find((s) => s.id === 'plunge')?.totalMultiplier).toBeCloseTo(0.5, 5);

    const ftNA = buildSkillSegments('199008', '19900801', 1, 0);
    const ftSet = ftNA.summarySets.find((s) => s.id === 'normal_combo')!;
    expect(ftSet.segmentIds).toEqual(['a1', 'a2', 'a3', 'a4']);
    const ftNormalSum = ftSet.segmentIds
      .map((id) => ftNA.segments.find((s) => s.id === id)?.totalMultiplier ?? 0)
      .reduce((a, b) => a + b, 0);
    expect(ftNormalSum).toBeCloseTo(1.86, 5);

    const rubyLabels = buildSkillSegments('103002', '10300201', 1, 0).segments.map((s) => s.label);
    expect(new Set(rubyLabels).size).toBe(rubyLabels.length);

    // 4. Fallback skills with missing hits preserve 'default' confidence instead of 'reconciled'
    const anyseNormal = buildSkillSegments('112002', '11200201', 1, 0);
    expect(anyseNormal.segments.find((s) => s.id === 'a1')?.hitCountConfidence).toBe('default');

    // 5. Fire 6-tick burn scales preRound* identically by hitCount=6
    const fireTeam = makeTeamConfig('108001', 0);
    const enemy = makeEnemyConfig();
    const oneTick = evaluateSingleSkill(
      {
        id: 'fire-1',
        actor: 'hero',
        skillId: '__special_fireOverdriveBurn',
        skillLevel: 1,
        count: 1,
        specialAction: 'fireOverdriveBurn',
        specialElement: '火',
        specialStacks: 2,
        override: { hitCount: 1 },
      },
      fireTeam,
      enemy,
    );
    const sixTick = evaluateSingleSkill(
      {
        id: 'fire-6',
        actor: 'hero',
        skillId: '__special_fireOverdriveBurn',
        skillLevel: 1,
        count: 1,
        specialAction: 'fireOverdriveBurn',
        specialElement: '火',
        specialStacks: 2,
      },
      fireTeam,
      enemy,
    );
    expect(sixTick.single.preRoundNonCrit).toBeCloseTo(oneTick.single.preRoundNonCrit * 6, 4);
    expect(sixTick.single.preRoundCrit).toBeCloseTo(oneTick.single.preRoundCrit * 6, 4);
    expect(sixTick.single.preRoundExpected).toBeCloseTo(oneTick.single.preRoundExpected * 6, 4);
  });
});
