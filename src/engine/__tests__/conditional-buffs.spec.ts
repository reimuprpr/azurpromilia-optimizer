import { describe, expect, it } from 'vitest';
import { getHero, getPet, getSkillConditionalBranches } from '@/data/loader';
import {
  ATTR_ID,
  buildSkillSegments,
  computeMarginalGains,
  doesModifierMatchTags,
  evaluateCombo,
  evaluateSingleSkill,
  evaluateSkillConditionalBranchState,
  resolveEffectivePetSkillGroups,
  resolveEffectiveSkillGroups,
  resolveSkillConditionalBranchesForEntry,
  resolveTeamEnvironment,
} from '@/engine';
import type {
  ComboEntry,
  EnemyConfig,
  HeroBuildConfig,
  TaggedModifier,
  TeamConfig,
} from '@/engine';
import { prepareOptimizerTeamConfig, solveGearOptimization } from '@/optimizer/solver';
import type { OptimizerConfig } from '@/optimizer/types';

function makeHero(heroId: string, constellation = 0): HeroBuildConfig {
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

function makeTeam(
  mainDps: HeroBuildConfig,
  overrides: Partial<TeamConfig> = {},
): TeamConfig {
  return {
    mainDps,
    teammate1: null,
    teammate2: null,
    checkedBuffs: [],
    tuning: { marks: {}, overdriveActive: {} },
    customBuffs: [],
    bugMode: 'live',
    ...overrides,
  };
}

function makeNeutralEnemy(overrides: Partial<EnemyConfig> = {}): EnemyConfig {
  return {
    enemyId: null,
    level: 90,
    isBroken: false,
    levelSuppressionEnabled: false,
    stageExemptsLvPressure: true,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
    defOverride: 950,
    elementsOverride: [],
    ...overrides,
  };
}

describe('Conditional skill branches, scoped modifiers, and hero buff catalog', () => {
  it('Peipei 10100813: preserves hit order (#6 first), reconciles 1995% Earth + 787.5% Light at 0 marks, and triggers +30% Earth base-mult replacement at >=2 Earth/Light marks', () => {
    const peipei = makeHero('101008', 0);
    const enemy = makeNeutralEnemy();
    const built = buildSkillSegments('101008', '10100813', 12);
    const ultSeg = built.segments.find((s) => s.id === 'ultimate')!;
    expect(ultSeg).toBeDefined();
    expect(ultSeg.groupIndices).toEqual([6, 1, 2, 4, 5]);
    expect(ultSeg.groupHitCounts[6]).toBe(7);

    const baseEntry: ComboEntry = {
      id: 'peipei-ult',
      actor: 'hero',
      skillId: '10100813',
      skillLevel: 12,
      segmentId: ultSeg.id,
      groupIndices: ultSeg.groupIndices,
      groupHitCounts: ultSeg.groupHitCounts,
      count: 1,
    };

    // 1) 0 marks -> branch inactive: #6(x7) + #2 + #5 = 1995% Earth, #1 + #4 = 787.5% Light
    const team0 = makeTeam(peipei, { tuning: { marks: { 地: 0, 光: 0 }, overdriveActive: {} } });
    const res0 = evaluateSingleSkill(baseEntry, team0, enemy);
    const groups0 = res0.single.perGroupResults ?? [];
    expect(groups0.map((g) => g.groupIndex)).toEqual([6, 1, 2, 4, 5]);
    expect(groups0[0].hitCount).toBe(7);

    const sumElemMult = (groups: typeof groups0, elem: '地' | '光') =>
      groups
        .filter((g) => g.element === elem)
        .reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1) * 100, 0);

    expect(sumElemMult(groups0, '地')).toBeCloseTo(1995.0, 2);
    expect(sumElemMult(groups0, '光')).toBeCloseTo(787.5, 2);

    // 2) >=2 Earth marks -> auto-triggers #2 -> #3 replacement (1995% -> 2593.5% Earth, Light unchanged)
    const team2Earth = makeTeam(peipei, { tuning: { marks: { 地: 2, 光: 0 }, overdriveActive: {} } });
    const res2Earth = evaluateSingleSkill(baseEntry, team2Earth, enemy);
    const groups2E = res2Earth.single.perGroupResults ?? [];
    expect(groups2E.map((g) => g.groupIndex)).toEqual([6, 1, 3, 4, 5]);
    expect(groups2E[2].appliedBranchIds).toContain('branch-10100813-earth-detonate');
    expect(sumElemMult(groups2E, '地')).toBeCloseTo(2593.5, 2);
    expect(sumElemMult(groups2E, '光')).toBeCloseTo(787.5, 2);

    // 3) >=2 Light marks also triggers the exact same Earth replacement
    const team2Light = makeTeam(peipei, { tuning: { marks: { 地: 0, 光: 2 }, overdriveActive: {} } });
    const res2Light = evaluateSingleSkill(baseEntry, team2Light, enemy);
    const groups2L = res2Light.single.perGroupResults ?? [];
    expect(groups2L.map((g) => g.groupIndex)).toEqual([6, 1, 3, 4, 5]);
    expect(sumElemMult(groups2L, '地')).toBeCloseTo(2593.5, 2);

    // 4) Formula-bucket independence proof: with +100% Earth dmg & +100% Gen dmg active,
    //    manual 'on' vs 'off' yields EXACT 1.3000 ratio on Earth hits (NOT 2.3/2.0 = 1.15!)
    const teamHeavyBuff = makeTeam(peipei, {
      customBuffs: [
        { id: 'earth100', name: '+100% 地伤', target: 'mainDps', attrId: ATTR_ID.ELEM_DMG_EARTH, injectMode: 'fixedAdd', value: 1.0 },
        { id: 'gen100', name: '+100% 通用增伤', target: 'mainDps', attrId: ATTR_ID.GEN_DMG_BONUS, injectMode: 'fixedAdd', value: 1.0 },
      ],
    });
    const resOff = evaluateSingleSkill(
      { ...baseEntry, override: { conditionalBranches: { 'branch-10100813-earth-detonate': 'off' } } },
      teamHeavyBuff,
      enemy,
    );
    const resOn = evaluateSingleSkill(
      { ...baseEntry, override: { conditionalBranches: { 'branch-10100813-earth-detonate': 'on' } } },
      teamHeavyBuff,
      enemy,
    );
    const earthPreOff = (resOff.single.perGroupResults ?? [])
      .filter((g) => g.element === '地')
      .reduce((s, g) => s + g.preRoundNonCrit, 0);
    const earthPreOn = (resOn.single.perGroupResults ?? [])
      .filter((g) => g.element === '地')
      .reduce((s, g) => s + g.preRoundNonCrit, 0);
    const lightPreOff = (resOff.single.perGroupResults ?? [])
      .filter((g) => g.element === '光')
      .reduce((s, g) => s + g.preRoundNonCrit, 0);
    const lightPreOn = (resOn.single.perGroupResults ?? [])
      .filter((g) => g.element === '光')
      .reduce((s, g) => s + g.preRoundNonCrit, 0);

    expect(earthPreOn / earthPreOff).toBeCloseTo(1.3, 5);
    expect(lightPreOn).toBeCloseTo(lightPreOff, 5);

    // 5) Bare skill evaluation (without groupIndices) must never double-count #2 and #3
    const bareRes0 = evaluateSingleSkill(
      { id: 'bare', actor: 'hero', skillId: '10100813', skillLevel: 12, count: 1 },
      team0,
      enemy,
    );
    const bareIndices0 = (bareRes0.single.perGroupResults ?? []).map((g) => g.groupIndex);
    expect(bareIndices0.includes(2) && bareIndices0.includes(3)).toBe(false);
  });

  it('Peipei 10100801 enhanced heavy 1~4: >=2 Earth/Light marks replaces #13/#16/#20/#26 -> #14/#17/#21/#27 (+20% Earth independent of elemDmg)', () => {
    const peipei = makeHero('101008', 0);
    const enemy = makeNeutralEnemy();
    const built = buildSkillSegments('101008', '10100801', 12);
    const eheavySegs = ['eheavy_1', 'eheavy_2', 'eheavy_3', 'eheavy_4'].map(
      (id) => built.segments.find((s) => s.id === id)!,
    );

    const entries: ComboEntry[] = eheavySegs.map((seg) => ({
      id: seg.id,
      actor: 'hero',
      skillId: '10100801',
      skillLevel: 12,
      segmentId: seg.id,
      groupIndices: seg.groupIndices,
      groupHitCounts: seg.groupHitCounts,
      count: 1,
    }));

    const teamBuffed = makeTeam(peipei, {
      customBuffs: [
        { id: 'e100', name: '+100% 地伤', target: 'mainDps', attrId: ATTR_ID.ELEM_DMG_EARTH, injectMode: 'fixedAdd', value: 1.0 },
      ],
    });

    const offEntries = entries.map((e) => ({
      ...e,
      override: { conditionalBranches: { 'branch-10100801-eheavy-detonate': 'off' } },
    }));
    const onEntries = entries.map((e) => ({
      ...e,
      override: { conditionalBranches: { 'branch-10100801-eheavy-detonate': 'on' } },
    }));

    const offCombo = evaluateCombo(offEntries, teamBuffed, enemy);
    const onCombo = evaluateCombo(onEntries, teamBuffed, enemy);

    const sumElem = (comboRes: typeof offCombo, elem: '地' | '光') =>
      comboRes.entries.reduce(
        (acc, er) =>
          acc +
          (er.single.perGroupResults ?? [])
            .filter((g) => g.element === elem)
            .reduce((s, g) => s + g.breakdown.skillMult * (g.hitCount ?? 1) * 100, 0),
        0,
      );
    const sumPreElem = (comboRes: typeof offCombo, elem: '地' | '光') =>
      comboRes.entries.reduce(
        (acc, er) =>
          acc +
          (er.single.perGroupResults ?? [])
            .filter((g) => g.element === elem)
            .reduce((s, g) => s + g.preRoundNonCrit, 0),
        0,
      );

    expect(sumElem(offCombo, '地')).toBeCloseTo(1837.5, 2);
    expect(sumElem(onCombo, '地')).toBeCloseTo(2205.0, 2);
    expect(sumElem(offCombo, '光')).toBeCloseTo(1197.0, 2);
    expect(sumElem(onCombo, '光')).toBeCloseTo(1197.0, 2);
    expect(sumPreElem(onCombo, '地') / sumPreElem(offCombo, '地')).toBeCloseTo(1.2, 5);
    expect(sumPreElem(onCombo, '光')).toBeCloseTo(sumPreElem(offCombo, '光'), 5);

    // Auto-trigger check via tuning marks
    const states0 = resolveSkillConditionalBranchesForEntry(
      '101008',
      '10100801',
      'eheavy_1',
      makeTeam(peipei, { tuning: { marks: { 地: 1, 光: 1 }, overdriveActive: {} } }),
      peipei,
    );
    expect(states0).toHaveLength(1);
    expect(states0[0].autoTriggered).toBe(false);
    expect(states0[0].active).toBe(false);

    const states2 = resolveSkillConditionalBranchesForEntry(
      '101008',
      '10100801',
      'eheavy_1',
      makeTeam(peipei, { tuning: { marks: { 地: 2, 光: 0 }, overdriveActive: {} } }),
      peipei,
    );
    expect(states2[0].autoTriggered).toBe(true);
    expect(states2[0].active).toBe(true);
  });

  it('Peipei passive 10100861 + C1/C2/C4/C6 buffs apply with exact scoping', () => {
    const enemy = makeNeutralEnemy();
    const peipeiC6 = makeHero('101008', 6);
    const teamBase = makeTeam(peipeiC6);
    const teamFull = makeTeam(peipeiC6, {
      checkedBuffs: [
        { id: 'hb-101008-t1', enabled: true, sourceRole: 'mainDps', stacks: 3 },
        { id: 'hb-101008-c1', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c2', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c4', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c6-mult', enabled: true, sourceRole: 'mainDps' },
      ],
    });

    const baseEnv = resolveTeamEnvironment(teamBase, enemy);
    const fullEnv = resolveTeamEnvironment(teamFull, enemy);
    const s2 = fullEnv.heroes.mainDps!.stage2;
    const s3 = fullEnv.heroes.mainDps!.stage3Preview;

    // Passive 10100861: +24% DEF Pen (attr 29)
    expect(s3[ATTR_ID.DEF_PEN_PCT] - (s2[ATTR_ID.DEF_PEN_PCT] ?? 0)).toBeCloseTo(0.24, 5);
    // C1: BOTH enemy -20% DEF AND self +20% ATK
    expect(s3[ATTR_ID.ATK]).toBeCloseTo(s2[ATTR_ID.ATK] * 1.2, 2);
    expect(fullEnv.enemyPool.modifiers.some((m) => m.attrId === ATTR_ID.DEF && m.injectMode === 'pct' && Math.abs(m.value + 0.2) < 1e-5)).toBe(true);
    // C2: +20% CR
    expect(s3[ATTR_ID.CRIT_RATE] - (baseEnv.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_RATE] ?? 0)).toBeCloseTo(0.2, 5);
    // C4: +30% DEF & +50% CD
    expect(s3[ATTR_ID.DEF]).toBeCloseTo(s2[ATTR_ID.DEF] * 1.3, 2);
    expect(s3[ATTR_ID.CRIT_DMG] - (baseEnv.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_DMG] ?? 0)).toBeCloseTo(0.5, 5);

    // C6: +35% baseMult ONLY on eheavy_1..4, NOT on a1 and NOT on 10100813
    const builtNA = buildSkillSegments('101008', '10100801', 12);
    const a1Seg = builtNA.segments.find((s) => s.id === 'a1')!;
    const eh1Seg = builtNA.segments.find((s) => s.id === 'eheavy_1')!;
    const builtQ = buildSkillSegments('101008', '10100813', 12);
    const ultSeg = builtQ.segments.find((s) => s.id === 'ultimate')!;

    const resA1 = evaluateSingleSkill(
      { id: 'a1', actor: 'hero', skillId: '10100801', skillLevel: 12, segmentId: a1Seg.id, groupIndices: a1Seg.groupIndices, groupHitCounts: a1Seg.groupHitCounts, count: 1 },
      teamFull,
      enemy,
      fullEnv,
    );
    const resEh1 = evaluateSingleSkill(
      { id: 'eh1', actor: 'hero', skillId: '10100801', skillLevel: 12, segmentId: eh1Seg.id, groupIndices: eh1Seg.groupIndices, groupHitCounts: eh1Seg.groupHitCounts, count: 1 },
      teamFull,
      enemy,
      fullEnv,
    );
    const resUlt = evaluateSingleSkill(
      { id: 'q', actor: 'hero', skillId: '10100813', skillLevel: 12, segmentId: ultSeg.id, groupIndices: ultSeg.groupIndices, groupHitCounts: ultSeg.groupHitCounts, count: 1 },
      teamFull,
      enemy,
      fullEnv,
    );

    expect(resA1.single.perGroupResults![0].baseMultFactor).toBeUndefined();
    expect(resUlt.single.perGroupResults![0].baseMultFactor).toBeUndefined();
    expect(resEh1.single.perGroupResults![0].baseMultFactor).toBeCloseTo(1.35, 5);
    // eheavy_1 base #13 is 283.5% -> x1.35 = 382.725%
    expect(resEh1.single.perGroupResults![0].breakdown.skillMult * 100).toBeCloseTo(283.5 * 1.35, 2);
  });

  it('Xiaer 10900201: C1 extra hits (#30x4 + #31x1), C1 heavy-only +10% CR, marks-linked heavy2 tier, and single C2 x1.15 application', () => {
    const enemy = makeNeutralEnemy();
    const built = buildSkillSegments('109002', '10900201', 12);
    const h2Seg = built.segments.find((s) => s.id === 'heavy_2')!;

    const entryH2: ComboEntry = {
      id: 'h2',
      actor: 'hero',
      skillId: '10900201',
      skillLevel: 12,
      segmentId: h2Seg.id,
      groupIndices: h2Seg.groupIndices,
      groupHitCounts: h2Seg.groupHitCounts,
      count: 1,
    };

    // C0 with 2 Water marks -> auto selects ge2Marks_no8sTag (630% on #27), NO C1 extra hits
    const xiaerC0 = makeHero('109002', 0);
    const teamC0Marks = makeTeam(xiaerC0, { tuning: { marks: { 水: 2 }, overdriveActive: {} } });
    const resC0 = evaluateSingleSkill(entryH2, teamC0Marks, enemy);
    const gC0 = resC0.single.perGroupResults ?? [];
    expect(gC0.map((g) => g.groupIndex)).toEqual([25, 26, 27]);
    expect(gC0[2].breakdown.skillMult * 100).toBeCloseTo(630.0, 2);

    // C2 with hb-109002-c1 & hb-109002-c2 -> appends #30(x4) & #31(x1), x1.15 applied ONCE (not 1.15^2), +10% CR on heavy_2 only
    const xiaerC2 = makeHero('109002', 2);
    const teamC2 = makeTeam(xiaerC2, {
      checkedBuffs: [
        { id: 'hb-109002-c1', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-109002-c2', enabled: true, sourceRole: 'mainDps' },
      ],
    });
    const resC2H2 = evaluateSingleSkill(entryH2, teamC2, enemy);
    const gC2H2 = resC2H2.single.perGroupResults ?? [];
    expect(gC2H2.map((g) => g.groupIndex)).toEqual([25, 26, 27, 30, 31]);
    expect(gC2H2[3].hitCount).toBe(4);
    expect(gC2H2[2].baseMultFactor).toBeCloseTo(1.15, 5);
    expect(gC2H2[3].baseMultFactor).toBeCloseTo(1.15, 5);
    // Lv12 #27 lt2Marks=420% * 1.15 = 483%
    expect(gC2H2[2].breakdown.skillMult * 100).toBeCloseTo(483.0, 2);

    // C1 +10% CR applies to heavy_2, NOT to skill E (10900212)
    const resC2E = evaluateSingleSkill(
      { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 12, count: 1 },
      teamC2,
      enemy,
    );
    expect(
      gC2H2[0].breakdown.effectiveCritRate -
        (resC2E.single.perGroupResults ?? [])[0].breakdown.effectiveCritRate,
    ).toBeCloseTo(0.1, 5);
  });

  it('Fengtang 19900801 C1 true-dmg upgrade (#14->#21) & C2 250% explode (#19x4) + flat 6% Q OD buff', () => {
    const enemy = makeNeutralEnemy();
    const built = buildSkillSegments('199008', '19900801', 12);
    const tdSeg = built.segments.find((s) => s.id === 'true_dmg_proc')!;
    const tdEntry: ComboEntry = {
      id: 'td',
      actor: 'hero',
      skillId: '19900801',
      skillLevel: 12,
      segmentId: tdSeg.id,
      groupIndices: tdSeg.groupIndices,
      groupHitCounts: tdSeg.groupHitCounts,
      count: 1,
    };

    const resC0 = evaluateSingleSkill(tdEntry, makeTeam(makeHero('199008', 0)), enemy);
    const gFt0 = resC0.single.perGroupResults ?? [];
    expect(gFt0.map((g) => g.groupIndex)).toEqual([14]);
    expect(gFt0[0].breakdown.skillMult * 100).toBeCloseTo(2.0, 2);

    const resC1 = evaluateSingleSkill(tdEntry, makeTeam(makeHero('199008', 1)), enemy);
    const gFt1 = resC1.single.perGroupResults ?? [];
    expect(gFt1.map((g) => g.groupIndex)).toEqual([21]);
    expect(gFt1[0].breakdown.skillMult * 100).toBeCloseTo(3.0, 2);

    const resC2 = evaluateSingleSkill(tdEntry, makeTeam(makeHero('199008', 2)), enemy);
    const gFt2 = resC2.single.perGroupResults ?? [];
    expect(gFt2.map((g) => g.groupIndex)).toEqual([21, 19]);
    expect(gFt2[1].hitCount).toBe(4);
    expect(gFt2[1].breakdown.skillMult * 4 * 100).toBeCloseTo(250.0, 2);

    // hb-199008-q is flat +6% OD at both Lv1 and Lv12
    const ft = makeHero('199008', 0);
    const qLv1 = resolveTeamEnvironment(
      makeTeam(ft, { checkedBuffs: [{ id: 'hb-199008-q', enabled: true, sourceRole: 'mainDps', level: 1 }] }),
    );
    const qLv12 = resolveTeamEnvironment(
      makeTeam(ft, { checkedBuffs: [{ id: 'hb-199008-q', enabled: true, sourceRole: 'mainDps', level: 12 }] }),
    );
    expect(qLv1.heroes.mainDps!.stage3Preview[ATTR_ID.OVERDRIVE]).toBeCloseTo(
      qLv1.heroes.mainDps!.stage2[ATTR_ID.OVERDRIVE] * 1.06,
      2,
    );
    expect(qLv12.heroes.mainDps!.stage3Preview[ATTR_ID.OVERDRIVE]).toBeCloseTo(
      qLv1.heroes.mainDps!.stage3Preview[ATTR_ID.OVERDRIVE],
      4,
    );
  });

  it('Tier-B hero buff fixes: Hanyouyou inheritable, Xiaoyu C2/C6, Ruby C4/C6, Misha C1, Miti T1/Q/追猎, Katalu shield, Moyin/Faranta selectable element, Starfarer mutual exclusion', () => {
    const enemy = makeNeutralEnemy();

    // 1) Hanyouyou hb-101003-t1-fire as teammate1 reaches mainDps (+10% Fire dmg)
    const hyTeam = makeTeam(makeHero('108001', 0), {
      teammate1: makeHero('101003', 0),
      checkedBuffs: [{ id: 'hb-101003-t1-fire', enabled: true, sourceRole: 'teammate1' }],
    });
    const hyEnv = resolveTeamEnvironment(hyTeam, enemy);
    expect(
      hyEnv.heroes.mainDps!.stage3Preview[ATTR_ID.ELEM_DMG_FIRE] -
        (hyEnv.heroes.mainDps!.stage2[ATTR_ID.ELEM_DMG_FIRE] ?? 0),
    ).toBeCloseTo(0.1, 5);

    // 2) Xiaoyu C2 upgrades t1 ATK from 4%x4=16% -> 12%x4=48%; C6 gives +30% OD dmg AND +15% OD CR
    const xyC0 = resolveTeamEnvironment(
      makeTeam(makeHero('101010', 0), {
        checkedBuffs: [{ id: 'hb-101010-t1-atk', enabled: true, sourceRole: 'mainDps', stacks: 4 }],
      }),
    );
    const xyC6 = resolveTeamEnvironment(
      makeTeam(makeHero('101010', 6), {
        checkedBuffs: [
          { id: 'hb-101010-t1-atk', enabled: true, sourceRole: 'mainDps', stacks: 4 },
          { id: 'hb-101010-c6', enabled: true, sourceRole: 'mainDps' },
        ],
      }),
    );
    expect(xyC0.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]).toBeCloseTo(xyC0.heroes.mainDps!.stage2[ATTR_ID.ATK] * 1.16, 2);
    expect(xyC6.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]).toBeCloseTo(xyC6.heroes.mainDps!.stage2[ATTR_ID.ATK] * 1.48, 2);
    expect(
      xyC6.heroes.mainDps!.stage3Preview[ATTR_ID.OVERDRIVE_CRIT_RATE] -
        (xyC6.heroes.mainDps!.stage2[ATTR_ID.OVERDRIVE_CRIT_RATE] ?? 0),
    ).toBeCloseTo(0.15, 5);
    expect(xyC6.heroPools.mainDps.modifiers.some((m) => m.attrId === ATTR_ID.GEN_DMG_BONUS && m.requiredTags.includes('超限') && Math.abs(m.value - 0.3) < 1e-5)).toBe(true);

    // 3) Ruby C4 adds +2% genDmg per stack (9 stacks -> +18% genDmg, +36% CR, +36% NA dmg)
    const rubyC0 = resolveTeamEnvironment(
      makeTeam(makeHero('103002', 0), {
        checkedBuffs: [{ id: 'hb-103002-t1', enabled: true, sourceRole: 'mainDps', stacks: 9 }],
      }),
    );
    const rubyC4 = resolveTeamEnvironment(
      makeTeam(makeHero('103002', 4), {
        checkedBuffs: [{ id: 'hb-103002-t1', enabled: true, sourceRole: 'mainDps', stacks: 9 }],
      }),
    );
    expect(rubyC0.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_BONUS] ?? 0).toBeCloseTo(0, 5);
    expect(rubyC4.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_BONUS] ?? 0).toBeCloseTo(0.18, 5);
    expect(
      rubyC4.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_RATE] -
        rubyC0.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_RATE],
    ).toBeCloseTo(0.12, 5); // (9-6)*4%

    // 4) Misha C1 stacks 荆棘 up to 2x (-42% DEF at Lv11)
    const mishaC0 = resolveTeamEnvironment(
      makeTeam(makeHero('107002', 0), {
        checkedBuffs: [{ id: 'hb-107002-na-def', enabled: true, sourceRole: 'mainDps', level: 11, stacks: 2 }],
      }),
      enemy,
    );
    const mishaC1 = resolveTeamEnvironment(
      makeTeam(makeHero('107002', 1), {
        checkedBuffs: [{ id: 'hb-107002-na-def', enabled: true, sourceRole: 'mainDps', level: 11, stacks: 2 }],
      }),
      enemy,
    );
    expect(mishaC0.enemyPool.modifiers.find((m) => m.attrId === ATTR_ID.DEF)!.value).toBeCloseTo(-0.21, 5);
    expect(mishaC1.enemyPool.modifiers.find((m) => m.attrId === ATTR_ID.DEF)!.value).toBeCloseTo(-0.42, 5);

    // 5) Miti as teammate1: T1 gives mainDps +10% ATK, Q gives +20% Thunder dmg, 追猎 gives -18% Thunder res
    const mitiTeam = makeTeam(makeHero('109001', 0), {
      teammate1: makeHero('108003', 0),
      checkedBuffs: [
        { id: 'hb-108003-t1', enabled: true, sourceRole: 'teammate1' },
        { id: 'hb-108003-q', enabled: true, sourceRole: 'teammate1' },
        { id: 'hb-108003-na-zhuilie', enabled: true, sourceRole: 'teammate1', stacks: 3 },
      ],
    });
    const mitiEnv = resolveTeamEnvironment(mitiTeam, enemy);
    expect(mitiEnv.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]).toBeCloseTo(mitiEnv.heroes.mainDps!.stage2[ATTR_ID.ATK] * 1.1, 2);
    expect(
      mitiEnv.heroes.mainDps!.stage3Preview[ATTR_ID.ELEM_DMG_THUNDER] -
        (mitiEnv.heroes.mainDps!.stage2[ATTR_ID.ELEM_DMG_THUNDER] ?? 0),
    ).toBeCloseTo(0.2, 5);
    expect(mitiEnv.enemyPool.modifiers.find((m) => m.attrId === ATTR_ID.ELEM_RES_THUNDER)!.value).toBeCloseTo(-0.18, 5);

    // 6) Katalu C2/C4 require shield
    const katShieldOn = resolveTeamEnvironment(
      makeTeam(makeHero('101008', 0), {
        teammate1: makeHero('108005', 4),
        hasShield: true,
        checkedBuffs: [{ id: 'hb-108005-c2', enabled: true, sourceRole: 'teammate1' }],
      }),
    );
    const katShieldOff = resolveTeamEnvironment(
      makeTeam(makeHero('101008', 0), {
        teammate1: makeHero('108005', 4),
        hasShield: false,
        checkedBuffs: [{ id: 'hb-108005-c2', enabled: true, sourceRole: 'teammate1' }],
      }),
    );
    expect(katShieldOn.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_BONUS] ?? 0).toBeCloseTo(0.1, 5);
    expect(katShieldOff.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_BONUS] ?? 0).toBeCloseTo(0, 5);

    // 7) Faranta C6 & Moyin C4 selectableElement scoping
    const farantaWindOnly = resolveTeamEnvironment(
      makeTeam(makeHero('111001', 6), {
        checkedBuffs: [{ id: 'hb-111001-c6', enabled: true, sourceRole: 'mainDps', stacks: 5, selectedElement: '风' }],
      }),
      enemy,
    );
    expect(farantaWindOnly.enemyPool.modifiers.map((m) => m.attrId)).toEqual([ATTR_ID.ELEM_RES_WIND]);
    expect(farantaWindOnly.enemyPool.modifiers[0].value).toBeCloseTo(-0.2, 5);

    // 8) Starfarer C2 + C6 mutuallyExclusiveGroup ('xinglin-moment'): only +15% (not +30%)
    const sfEnv = resolveTeamEnvironment(
      makeTeam(makeHero('199001', 6), {
        checkedBuffs: [
          { id: 'hb-199001-c2', enabled: true, sourceRole: 'mainDps' },
          { id: 'hb-199001-c6', enabled: true, sourceRole: 'mainDps' },
        ],
      }),
    );
    expect(
      sfEnv.heroes.mainDps!.stage3Preview[ATTR_ID.ELEM_DMG_FIRE] -
        (sfEnv.heroes.mainDps!.stage2[ATTR_ID.ELEM_DMG_FIRE] ?? 0),
    ).toBeCloseTo(0.15, 5);
  });

  it('AND-scoped TaggedModifier, synthetic hits (10100821 parry), scaleFromSkillId (10700112), pet multi-hit filtering, and multi-element marginalGains', () => {
    // 1) AND-scoped & skill/segment-scoped TaggedModifier
    const scopedMod: TaggedModifier = {
      attrId: ATTR_ID.ELEM_DMG_EARTH,
      injectMode: 'fixedAdd',
      value: 0.3,
      requiredTags: [],
      requiredAllTags: ['星决技', '地'],
      requiredSkillIds: ['10100813'],
      requiredSegmentIds: ['ultimate'],
    };
    expect(doesModifierMatchTags(scopedMod, ['地', '星决技'], { skillId: '10100813', segmentId: 'ultimate' })).toBe(true);
    expect(doesModifierMatchTags(scopedMod, ['光', '星决技'], { skillId: '10100813', segmentId: 'ultimate' })).toBe(false);
    expect(doesModifierMatchTags(scopedMod, ['地', '普攻'], { skillId: '10100813', segmentId: 'ultimate' })).toBe(false);
    expect(doesModifierMatchTags(scopedMod, ['地', '星决技'], { skillId: '10100801', segmentId: 'ultimate' })).toBe(false);

    // 2) Synthetic hit evaluation: Peipei 10100821 parry (120% Lv1 -> 252% Lv12)
    const enemy = makeNeutralEnemy();
    const peipei = makeHero('101008', 0);
    const built21 = buildSkillSegments('101008', '10100821', 12);
    const parrySeg = built21.segments.find((s) => s.id === 'parry')!;
    expect(parrySeg).toBeDefined();
    const parryRes = evaluateSingleSkill(
      {
        id: 'parry',
        actor: 'hero',
        skillId: '10100821',
        skillLevel: 12,
        segmentId: parrySeg.id,
        groupIndices: parrySeg.groupIndices,
        groupHitCounts: parrySeg.groupHitCounts,
        count: 1,
      },
      makeTeam(peipei),
      enemy,
    );
    const parryGroups = parryRes.single.perGroupResults ?? [];
    expect(parryGroups.length).toBeGreaterThan(0);
    expect(parryGroups[0].isSynthetic).toBe(true);
    expect(parryGroups[0].breakdown.skillMult * 100).toBeCloseTo(252.0, 2);

    // 3) Cross-skill scaling fix: Xifuliya 10700112 skill scales to Lv12 325.5% (not frozen 155%)
    const builtXfl = buildSkillSegments('107001', '10700112', 12);
    const xflSkillSeg = builtXfl.segments.find((s) => s.id === 'skill')!;
    const xflRes = evaluateSingleSkill(
      {
        id: 'xfl-e',
        actor: 'hero',
        skillId: '10700112',
        skillLevel: 12,
        segmentId: xflSkillSeg.id,
        groupIndices: xflSkillSeg.groupIndices,
        groupHitCounts: xflSkillSeg.groupHitCounts,
        count: 1,
      },
      makeTeam(makeHero('107001', 0)),
      enemy,
    );
    const xflTotalMult = (xflRes.single.perGroupResults ?? []).reduce(
      (s, g) => s + g.breakdown.skillMult * (g.hitCount ?? 1) * 100,
      0,
    );
    expect(xflTotalMult).toBeCloseTo(325.5, 1);

    // 4) Pet skill filtering excludes damageType=8/10 & respects hitCount
    const pet = getPet('500001')!;
    const pSkill = pet.battleSkills[0];
    const resolvedPet = resolveEffectivePetSkillGroups(pSkill, {
      id: 'p',
      actor: 'pet',
      skillId: pSkill.id,
      skillLevel: 5,
      count: 1,
    });
    expect(resolvedPet.every((r) => r.group.damageType !== 8 && r.group.damageType !== 10)).toBe(true);
    expect(resolvedPet.every((r) => r.hitCount >= 1)).toBe(true);

    // 5) Multi-element computeMarginalGains(..., 'auto') on Peipei 10100813 evaluates BOTH 地 and 光
    const builtQ = buildSkillSegments('101008', '10100813', 12);
    const ultSeg = builtQ.segments.find((s) => s.id === 'ultimate')!;
    const marginals = computeMarginalGains(
      [
        {
          id: 'ult',
          actor: 'hero',
          skillId: '10100813',
          skillLevel: 12,
          segmentId: ultSeg.id,
          groupIndices: ultSeg.groupIndices,
          groupHitCounts: ultSeg.groupHitCounts,
          count: 1,
        },
      ],
      makeTeam(peipei),
      enemy,
      'auto',
    );
    const earthGain = marginals.find((m) => m.label.startsWith('地属伤'));
    const lightGain = marginals.find((m) => m.label.startsWith('光属伤'));
    expect(earthGain).toBeDefined();
    expect(lightGain).toBeDefined();
    expect(earthGain!.relativeGainPct).toBeGreaterThan(lightGain!.relativeGainPct);
    expect(lightGain!.relativeGainPct).toBeGreaterThan(0);

    // Sanity-check resolveEffectiveSkillGroups export directly
    const heroData = getHero('101008')!;
    const ultSkill = heroData.skills.find((s) => s.id === '10100813')!;
    const team2 = makeTeam(peipei, { tuning: { marks: { 地: 2 }, overdriveActive: {} } });
    const env2 = resolveTeamEnvironment(team2, enemy);
    const eff = resolveEffectiveSkillGroups(
      heroData,
      ultSkill,
      { id: 'u', actor: 'hero', skillId: '10100813', skillLevel: 12, segmentId: 'ultimate', groupIndices: ultSeg.groupIndices, groupHitCounts: ultSeg.groupHitCounts, count: 1 },
      11,
      team2,
      peipei,
      env2.heroPools.mainDps,
    );
    expect(eff.groups.map((g) => g.group.index)).toEqual([6, 1, 3, 4, 5]);
    const branchDef = getSkillConditionalBranches('10100813')[0];
    expect(evaluateSkillConditionalBranchState(branchDef, team2, peipei).active).toBe(true);
  });

  it('maintains 100% bit-for-bit parity between damage.ts and optimizer/solver.ts on Peipei C6 with conditional branches, baseMultModifiers, and multi-effect buffs', () => {
    const enemy = makeNeutralEnemy({ isBroken: true });
    const builtNA = buildSkillSegments('101008', '10100801', 12);
    const eh1 = builtNA.segments.find((s) => s.id === 'eheavy_1')!;
    const builtQ = buildSkillSegments('101008', '10100813', 12);
    const ult = builtQ.segments.find((s) => s.id === 'ultimate')!;

    const peipeiC6: HeroBuildConfig = {
      ...makeHero('101008', 6),
      soul: { soulId: '10237', level: 100, stage: 5 },
      equips: {
        1: { equipId: '1467911', quality: 5, enhanceLevel: 15, star: 6 },
      },
    };
    const team: TeamConfig = {
      mainDps: peipeiC6,
      teammate1: makeHero('101003', 6),
      teammate2: makeHero('108003', 4),
      checkedBuffs: [
        { id: 'hb-101008-t1', enabled: true, sourceRole: 'mainDps', stacks: 3 },
        { id: 'hb-101008-c1', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c2', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c4', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101008-c6-mult', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101003-t1-fire', enabled: true, sourceRole: 'teammate1' },
        { id: 'hb-108003-t1', enabled: true, sourceRole: 'teammate2' },
        { id: 'hb-108003-na-zhuilie', enabled: true, sourceRole: 'teammate2', stacks: 3 },
      ],
      tuning: { marks: { 地: 3, 光: 1 }, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    const comboEntries: ComboEntry[] = [
      {
        id: 'ult',
        actor: 'hero',
        skillId: '10100813',
        skillLevel: 12,
        segmentId: ult.id,
        groupIndices: ult.groupIndices,
        groupHitCounts: ult.groupHitCounts,
        count: 1,
      },
      {
        id: 'eh1',
        actor: 'hero',
        skillId: '10100801',
        skillLevel: 12,
        segmentId: eh1.id,
        groupIndices: eh1.groupIndices,
        groupHitCounts: eh1.groupHitCounts,
        count: 2,
      },
    ];

    const optConfig: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: enemy,
      lockedSlots: { 1: true, soul: true },
      assumeConditionalSoulPassives: false,
      assumeConditionalAffixes: false,
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'combo',
      comboEntries,
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: [
        '1467911',
        '1461711', '1462511',
        '1461811', '1462611',
        '1462011', '1462911',
        '1462311', '1463211',
      ],
    };
    const res = solveGearOptimization(optConfig);
    const effectiveTeam = prepareOptimizerTeamConfig(optConfig);

    expect(res.overall.length).toBe(5);
    const bruteScores: Array<{ nonCrit: number; crit: number; expected: number }> = [];
    for (const s2 of ['1461711', '1462511']) {
      for (const s3 of ['1461811', '1462611']) {
        for (const s4 of ['1462011', '1462911']) {
          for (const s5 of ['1462311', '1463211']) {
            const candTeam: TeamConfig = {
              ...effectiveTeam,
              mainDps: {
                ...effectiveTeam.mainDps,
                equips: {
                  1: effectiveTeam.mainDps.equips[1]!,
                  2: { equipId: s2, quality: 5, enhanceLevel: 15, star: 6 },
                  3: { equipId: s3, quality: 5, enhanceLevel: 15, star: 6 },
                  4: { equipId: s4, quality: 5, enhanceLevel: 15, star: 6 },
                  5: { equipId: s5, quality: 5, enhanceLevel: 15, star: 6 },
                },
              },
            };
            const direct = evaluateCombo(comboEntries, candTeam, enemy);
            bruteScores.push({
              nonCrit: direct.totalNonCrit,
              crit: direct.totalCrit,
              expected: direct.totalExpected,
            });
          }
        }
      }
    }
    bruteScores.sort((a, b) => b.expected - a.expected || b.crit - a.crit || b.nonCrit - a.nonCrit);
    for (let i = 0; i < 5; i++) {
      expect(res.overall[i].expected).toBe(bruteScores[i].expected);
      expect(res.overall[i].crit).toBe(bruteScores[i].crit);
      expect(res.overall[i].nonCrit).toBe(bruteScores[i].nonCrit);
    }
  });
});
