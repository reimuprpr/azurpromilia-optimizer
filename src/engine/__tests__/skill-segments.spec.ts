import { describe, expect, it } from 'vitest';
import { dataset, getHero, getSkillConditionalBranches } from '@/data/loader';
import {
  buildEffectiveSkillGroupMap,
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
    const pengpengNormal = buildSkillSegments('101007', '10100701', 1, 0);
    expect(pengpengNormal.segments.find((s) => s.id === 'a1')?.hitCountConfidence).toBe('default');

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

  it('reconciles 佩佩 (101008) 星决技/普攻/星携技 exact hit order, Lv1/Lv12 totals, synthetic parry, and conditional detonate branches', () => {
    // 10100813 星决技 佩佩元气弹: #6 (75%×7 地) + #1 (250% 光) + #2 (300% 地) + #4 (125% 光) + #5 (125% 地)
    // = 950% 地 + 375% 光 = 1325% (Lv1) -> 1995% 地 + 787.5% 光 = 2782.5% (Lv12); #3 引爆 excluded from base
    const ultLv1 = buildSkillSegments('101008', '10100813', 1, 0);
    const ultLv12 = buildSkillSegments('101008', '10100813', 12, 0);
    const segLv1 = ultLv1.segments.find((s) => s.id === 'ultimate')!;
    const segLv12 = ultLv12.segments.find((s) => s.id === 'ultimate')!;

    expect(segLv1.groupIndices).toEqual([6, 1, 2, 4, 5]);
    expect(segLv1.groupIndices).not.toContain(3);
    expect(segLv1.groupHitCounts).toEqual({ 6: 7, 1: 1, 2: 1, 4: 1, 5: 1 });
    expect(segLv1.hitCount).toBe(11);
    expect(segLv1.totalMultiplier).toBeCloseTo(13.25, 5);
    expect(segLv12.totalMultiplier).toBeCloseTo(27.825, 5);

    // Split Earth vs Light at Lv12 via effective group map
    const ultMap = buildEffectiveSkillGroupMap('101008', '10100813', 'ultimate', segLv12.groupIndices);
    let earthLv12 = 0;
    let lightLv12 = 0;
    for (const idx of segLv12.groupIndices) {
      const g = ultMap.get(idx)!;
      const pct = (g.damagePercentByLevel[11] ?? 0) * (segLv12.groupHitCounts[idx] ?? 1);
      if (g.damageElementalType === 3) earthLv12 += pct;
      if (g.damageElementalType === 8) lightLv12 += pct;
    }
    expect(earthLv12).toBeCloseTo(1995, 5);
    expect(lightLv12).toBeCloseTo(787.5, 5);

    // 10100813 conditional detonate branch replaces #2 (630%) with #3 (1228.5% = 630% + 30% * 1995%)
    const ultBranches = getSkillConditionalBranches('10100813');
    expect(ultBranches).toHaveLength(1);
    expect(ultBranches[0].id).toBe('branch-10100813-earth-detonate');
    expect(ultBranches[0].groupReplacements).toEqual({ '2': 3 });

    // 10100801 普攻 & 强化重击 (detonated #14/#17/#21/#27 excluded from base, bound to branch-10100801-eheavy-detonate)
    const naLv1 = buildSkillSegments('101008', '10100801', 1, 0);
    const naLv12 = buildSkillSegments('101008', '10100801', 12, 0);
    const eheavyIds = ['eheavy_1', 'eheavy_2', 'eheavy_3', 'eheavy_4'];
    const eheavySumLv1 = eheavyIds.reduce((s, id) => s + (naLv1.segments.find((x) => x.id === id)?.totalMultiplier ?? 0), 0);
    const eheavySumLv12 = eheavyIds.reduce((s, id) => s + (naLv12.segments.find((x) => x.id === id)?.totalMultiplier ?? 0), 0);
    expect(eheavySumLv1).toBeCloseTo(14.45, 5);
    expect(eheavySumLv12).toBeCloseTo(30.345, 5);
    for (const detIdx of [14, 17, 21, 27]) {
      expect(naLv1.segments.some((s) => s.groupIndices.includes(detIdx))).toBe(false);
    }
    const naBranches = getSkillConditionalBranches('10100801');
    expect(naBranches[0]?.groupReplacements).toEqual({ '13': 14, '16': 17, '20': 21, '26': 27 });

    // 10100821 星携技: synthetic parry group -1 (120% Lv1 -> 252% Lv12)
    const coopLv1 = buildSkillSegments('101008', '10100821', 1, 0);
    const coopLv12 = buildSkillSegments('101008', '10100821', 12, 0);
    const parryLv1 = coopLv1.segments.find((s) => s.id === 'parry')!;
    const parryLv12 = coopLv12.segments.find((s) => s.id === 'parry')!;
    expect(parryLv1.groupIndices).toEqual([-1]);
    expect(parryLv1.totalMultiplier).toBeCloseTo(1.2, 5);
    expect(parryLv12.totalMultiplier).toBeCloseTo(2.52, 5);
    const parryMap = buildEffectiveSkillGroupMap('101008', '10100821', 'parry', parryLv1.groupIndices);
    expect(parryMap.get(-1)?.damagePercentByLevel[0]).toBeCloseTo(120, 5);
    expect(parryMap.get(-1)?.damagePercentByLevel[11]).toBeCloseTo(252, 5);

    // End-to-end evaluateSkillSegments parity (base vs >=2 地 marks + synthetic parry)
    const enemy = makeEnemyConfig();
    const sumPerGroupMult = (perGroups?: Array<{ breakdown: { skillMult: number }; hitCount?: number }>) =>
      (perGroups ?? []).reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0);

    const teamBase = makeTeamConfig('101008', 0);
    const teamEarth2 = makeTeamConfig('101008', 0);
    teamEarth2.tuning.marks = { 地: 2 };

    const evalUltBase = evaluateSkillSegments({ heroId: '101008', skillId: '10100813', skillLevel: 12, team: teamBase, enemy });
    const evalUltDet = evaluateSkillSegments({ heroId: '101008', skillId: '10100813', skillLevel: 12, team: teamEarth2, enemy });
    expect(sumPerGroupMult(evalUltBase.segments[0].result.perGroupResults)).toBeCloseTo(27.825, 4);
    expect(sumPerGroupMult(evalUltDet.segments[0].result.perGroupResults)).toBeCloseTo(33.81, 4);

    const evalNaBase = evaluateSkillSegments({ heroId: '101008', skillId: '10100801', skillLevel: 12, team: teamBase, enemy });
    const evalNaDet = evaluateSkillSegments({ heroId: '101008', skillId: '10100801', skillLevel: 12, team: teamEarth2, enemy });
    expect(evalNaBase.summarySets.find((s) => s.id === 'eheavy_combo')?.totalMultiplier).toBeCloseTo(30.345, 4);
    expect(evalNaDet.summarySets.find((s) => s.id === 'eheavy_combo')?.totalMultiplier).toBeCloseTo(34.02, 4);

    const evalParry = evaluateSkillSegments({ heroId: '101008', skillId: '10100821', skillLevel: 12, team: teamBase, enemy });
    const evalParrySeg = evalParry.segments.find((s) => s.segment.id === 'parry')!;
    expect(evalParrySeg.result.expected).toBeGreaterThan(0);
    expect(evalParrySeg.result.breakdown.skillMult).toBeCloseTo(2.52, 4);
  });

  it('fixes 西芙莉雅 (10700112) frozen scaling and reconciles all Pattern A/B/C/D hero overrides at Lv1 & Lv12', () => {
    // 10700112 西芙莉雅 星鸣技: Lv1 155% -> Lv12 325.5% (must NOT stay frozen at 155%)
    const xflLv1 = buildSkillSegments('107001', '10700112', 1, 0);
    const xflLv12 = buildSkillSegments('107001', '10700112', 12, 0);
    const xflSkill1 = xflLv1.segments.find((s) => s.id === 'skill')!;
    const xflSkill12 = xflLv12.segments.find((s) => s.id === 'skill')!;
    expect(xflSkill1.totalMultiplier).toBeCloseTo(1.55, 5);
    expect(xflSkill12.totalMultiplier).toBeCloseTo(3.255, 5);
    const xflEff = buildEffectiveSkillGroupMap('107001', '10700112', 'skill', xflSkill12.groupIndices);
    const xflEffSum12 = xflSkill12.groupIndices.reduce(
      (s, idx) => s + (xflEff.get(idx)?.damagePercentByLevel[11] ?? 0) * (xflSkill12.groupHitCounts[idx] ?? 1),
      0,
    );
    expect(xflEffSum12).toBeCloseTo(325.5, 5);

    const expectSeg = (heroId: string, skillId: string, segId: string, lv1Mult: number, lv12Mult: number) => {
      const s1 = buildSkillSegments(heroId, skillId, 1, 0).segments.find((s) => s.id === segId);
      const s12 = buildSkillSegments(heroId, skillId, 12, 0).segments.find((s) => s.id === segId);
      expect(s1, `${skillId}.${segId} Lv1`).toBeDefined();
      expect(s12, `${skillId}.${segId} Lv12`).toBeDefined();
      expect(s1!.totalMultiplier, `${skillId}.${segId} Lv1 mult`).toBeCloseTo(lv1Mult, 4);
      expect(s12!.totalMultiplier, `${skillId}.${segId} Lv12 mult`).toBeCloseTo(lv12Mult, 4);
    };

    // 蓝向子 (101014)
    expectSeg('101014', '10101401', 'heavy', 0.6, 1.26);
    expectSeg('101014', '10101412', 'skill', 1.35, 2.835);
    expectSeg('101014', '10101412', 'coffin_lv3', 1.01, 2.121);
    expectSeg('101014', '10101413', 'ultimate', 1.64, 3.444);
    expectSeg('101014', '10101413', 'ultimate_coffin', 1.5, 3.15);

    // 艾妮丝 (112002)
    expectSeg('112002', '11200201', 'a3', 1.05, 2.205);
    expectSeg('112002', '11200201', 'heavy', 0.66, 1.386);
    expectSeg('112002', '11200201', 'heavy_2', 2.24, 4.704);
    expectSeg('112002', '11200212', 'skill', 1.36, 2.856);
    expectSeg('112002', '11200222', 'parry', 0.64, 1.344);

    // 咪缇 (108003)
    expectSeg('108003', '10800301', 'heavy_3', 2.36, 4.956);
    expectSeg('108003', '10800313', 'ultimate', 3.4, 7.14);
    expectSeg('108003', '10800313', 'ultimate_chain', 2.7, 5.67);
    expectSeg('108003', '10800322', 'parry', 1.31, 2.751);

    // 露露卡 (108002)
    expectSeg('108002', '10800201', 'heavy_3', 2.4, 5.04);
    expectSeg('108002', '10800212', 'skill', 1.6, 3.36);
    expectSeg('108002', '10800213', 'ultimate', 1.5, 3.15);
    expectSeg('108002', '10800213', 'summon_entry', 1.7, 3.57);
    expectSeg('108002', '10800222', 'parry', 0.7, 1.47);

    // 寒悠悠 (101003), 枫糖 (199008), 姬瑟贝露 (112001)
    expectSeg('101003', '10100301', 'heavy_detonate', 0.75, 1.575);
    expectSeg('101003', '10100322', 'counter', 0.9, 1.89);
    expectSeg('199008', '19900813', 'ultimate', 2.8, 5.88);
    expectSeg('199008', '19900813', 'ultimate_field', 2.0, 2.0); // genuinely fixed 200%
    expectSeg('199008', '19900822', 'parry', 0.9, 1.89);
    expectSeg('112001', '11200121', 'coop', 2.58, 5.418);
  });

  it('enforces roster-wide invariants: effective group map parity, no unintended frozen scaling, no double-counted 引爆', () => {
    const allowedFixedSegments = new Set([
      '19900801.true_dmg_proc',
      '19900813.ultimate_field',
    ]);

    for (const hero of dataset.heroes) {
      for (const skill of hero.skills) {
        if (skill.id.endsWith('61') || skill.id.endsWith('62')) continue;
        const lv1 = buildSkillSegments(hero.id, skill.id, 1, 0);
        const lv12 = buildSkillSegments(hero.id, skill.id, 12, 0);
        expect(lv1.segments.length).toBe(lv12.segments.length);

        for (let i = 0; i < lv1.segments.length; i++) {
          const s1 = lv1.segments[i];
          const s12 = lv12.segments[i];
          const key = `${skill.id}.${s1.id}`;

          // 1. No unintended frozen scaling
          if (!allowedFixedSegments.has(key)) {
            expect(s12.totalMultiplier, `${key} should scale above Lv1`).toBeGreaterThan(s1.totalMultiplier);
          }

          // 2. Effective group map covers every groupIndex (positive native & negative synthetic) and sums identically
          const effMap = buildEffectiveSkillGroupMap(hero.id, skill.id, s1.id, s1.groupIndices);
          let effSum1 = 0;
          let effSum12 = 0;
          for (const idx of s1.groupIndices) {
            const g = effMap.get(idx);
            expect(g, `${key} group ${idx} missing in effectiveMap`).toBeDefined();
            const cnt = s1.groupHitCounts[idx] ?? 1;
            effSum1 += ((g!.damagePercentByLevel[0] ?? 0) / 100) * cnt;
            effSum12 += ((g!.damagePercentByLevel[11] ?? 0) / 100) * cnt;
          }
          expect(effSum1, `${key} Lv1 effectiveMap sum`).toBeCloseTo(s1.totalMultiplier, 4);
          expect(effSum12, `${key} Lv12 effectiveMap sum`).toBeCloseTo(s12.totalMultiplier, 4);

          // 3. No double-counting of detonated ("引爆" excluding "未引爆") alongside non-detonated hits
          const names = s1.groupIndices.map((idx) => skill.groups.find((g) => g.index === idx)?.names?.join('/') ?? '');
          const hasDetonated = names.some((n) => n.includes('引爆') && !n.includes('未引爆'));
          const hasNonDetonated = names.some((n) => n.length > 0 && (!n.includes('引爆') || n.includes('未引爆')));
          expect(hasDetonated && hasNonDetonated, `${key} mixes 引爆 and base hits: ${names.join(' | ')}`).toBe(false);
        }
      }
    }

    // All 6 conditional branches are present and reference valid heroes/skills
    const allBranches = getSkillConditionalBranches();
    expect(allBranches.length).toBeGreaterThanOrEqual(6);
    for (const br of allBranches) {
      const hero = getHero(br.heroId);
      expect(hero, `branch ${br.id} hero`).toBeDefined();
      expect(hero!.skills.some((s) => s.id === br.skillId), `branch ${br.id} skill`).toBe(true);
    }
  });
});
