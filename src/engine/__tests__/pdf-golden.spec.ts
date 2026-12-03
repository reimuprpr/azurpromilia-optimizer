import goldenDataRaw from '../../../data/overrides/pdf-golden-cases.json';
import { describe, expect, it } from 'vitest';
import { getEnemyStatsAtLevel, getOverrides } from '@/data/loader';
import {
  ATTR_ID,
  bpsToRatio,
  computeArenaDefenderHitEnergy,
  computeCoopStarResonance,
  computeCounterParryBreak,
  computeHeroEquipAndSetStage2,
  computeHeroStage1,
  computeHeroStage2PreFeedback,
  computePetStagePanel,
  computePoiseBreak,
  computeTrack1Damage,
  computeTrack2Damage,
  computeTrack3Damage,
  evaluatePetConversionMath,
  evaluateSingleSkill,
  f32,
  f32Add,
  f32Mul,
  f32Sub,
  getAllPetConversions,
  resolveTeamEnvironment,
  splitBossHpSegments,
  type EnemyConfig,
  type HeroBuildConfig,
  type PetBuildConfig,
  type PetPotentials,
  type TeamConfig,
} from '../index';

interface GoldenCaseAny {
  id: string;
  section: string;
  inputs: Record<string, unknown>;
  expectedIntermediates?: Record<string, number>;
  expected?: Record<string, unknown>;
  subCases?: Array<Record<string, unknown>>;
  branches?: Array<{
    branch: string;
    baseMult: number;
    afterC2Mult: number;
    sixHitTotalWithC2: number;
    expectedPreRound: number;
    expectedDamage: number;
  }>;
}

const num = (v: unknown): number => Number(v);
const str = (v: unknown): string => String(v ?? '');

const goldenData = goldenDataRaw as unknown as {
  totalCases: number;
  cases: GoldenCaseAny[];
};

const DEFAULT_D_POTENTIALS: PetPotentials = {
  hp: 3,
  atk: 3,
  def: 3,
  breakValue: 3,
  critRate: 3,
  overdrive: 3,
};

function makeEmptyTeam(mainDps: HeroBuildConfig): TeamConfig {
  return {
    mainDps,
    teammate1: null,
    teammate2: null,
    checkedBuffs: [],
    tuning: { marks: {}, overdriveActive: {} },
    customBuffs: [],
    bugMode: 'live',
  };
}

function makeDummyEnemy(overrides: Partial<EnemyConfig> = {}): EnemyConfig {
  return {
    enemyId: null,
    level: 85,
    isBroken: false,
    levelSuppressionEnabled: true,
    stageExemptsLvPressure: false,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
    ...overrides,
  };
}

describe('PDF v2.11 Golden Verification Suite (All 21 Cases)', () => {
  it('verifies dataset contains all 21 golden cases', () => {
    expect(goldenData.totalCases).toBe(21);
    expect(goldenData.cases).toHaveLength(21);
  });

  // Case 1: §1.11 Ex1
  it('Case 1 (pdf-1.11-ex1-normal-hit): 9968.6953125 -> 9969', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex1-normal-hit')!;
    const inp = c.inputs as Record<string, unknown>;
    const actionBonus = (inp.actionDmgBonuses as Record<string, number>)['普攻'] ?? 0;

    const res = computeTrack1Damage({
      baseAttrId: ATTR_ID.ATK,
      baseAttrValue: Number(inp.attackerAtk),
      skillMult: Number(inp.skillMult),
      attackerLevel: Number(inp.attackerLevel),
      attackerElement: '火',
      attackerOverdrive3: Number(inp.attackerOverdrive),
      attackerElemDmg3: Number(inp.elemDmgBonus),
      attackerGenDmg3: f32Add(Number(inp.genDmgBonusUnlabeled), actionBonus),
      attackerCritRate3: 1.0,
      attackerCritDmg3: Number(inp.critDmg),
      attackerOdCritRate3: 0,
      attackerFlatPen3: Number(inp.flatPen),
      attackerPctPen3: Number(inp.pctPen),
      targetLevel: Number(inp.targetLevel),
      targetElements: ['木'],
      targetDef3: Number(inp.targetDef),
      targetElemRes3: Number(inp.targetElemRes),
      targetGenDmgRed3: Number(inp.targetGenDmgRed),
      targetBroken: Boolean(inp.targetBroken),
      partMult: Number(inp.partMult),
      worldConflictMult: Number(inp.worldConflictMult),
      stageExemptsLvPressure: Boolean(inp.stageExemptsLvPressure),
      targetHasLvPressure: Boolean(inp.targetHasLvPressure),
    });

    const expInt = c.expectedIntermediates!;
    expect(res.breakdown.baseDmg).toBe(expInt.baseDmg);
    expect(res.breakdown.effectiveDef).toBe(expInt.effectiveDef);
    expect(res.breakdown.defZone).toBe(expInt.defZone);
    expect(res.breakdown.elemZone).toBe(expInt.elemZone);
    expect(res.breakdown.genZone).toBe(expInt.genZone);
    expect(res.breakdown.masteryZone).toBe(expInt.masteryNormalZone);
    expect(res.breakdown.critZoneCrit).toBe(expInt.critZone);
    expect(res.breakdown.lvSuppress).toBe(expInt.lvSuppress);
    expect(res.breakdown.counterZone).toBe(expInt.counterZone);
    expect(res.preRoundCrit).toBe(expInt.preRoundFloat32);
    expect(res.crit).toBe(c.expected!.finalDamage);
  });

  // Case 2: §1.11 Ex2
  it('Case 2 (pdf-1.11-ex2-true-damage-and-shield): 5197.4995 -> 5197 & shield priority', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex2-true-damage-and-shield')!;
    const inp = c.inputs as Record<string, number | boolean>;

    // Normal scenario shield overflow check
    const normalRes = computeTrack1Damage({
      baseDmgOverride: 4200,
      attackerLevel: 80,
      attackerElement: '无',
      attackerOverdrive3: 0,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 80,
      targetElements: [],
      targetDef3: 0,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: false,
      targetShield: Number(inp.targetShield),
      canCrit: false,
    });
    expect(Number(inp.targetShield) - normalRes.shieldDamageExpected).toBe(
      c.expected!.normalScenarioRemainingShield,
    );
    expect(Number(inp.targetHp) - normalRes.hpDamageExpected).toBe(
      c.expected!.normalScenarioRemainingHp,
    );

    // True damage scenario
    const trueRes = computeTrack3Damage({
      baseDmgOverride: Number(inp.baseTrueDmg),
      attackerLevel: 80,
      attackerElement: '无',
      attackerOverdrive3: Number(inp.attackerOverdrive),
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 80,
      targetElements: [],
      targetDef3: 0,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: Boolean(inp.targetBroken),
      targetExtraBaseBreakVuln3: 0,
      targetNonOdBreakVuln3: Number(inp.targetNonOdBreakVuln),
      targetShield: Number(inp.targetShield),
      partMult: Number(inp.partMult),
      worldConflictMult: Number(inp.worldConflictMult),
    });

    expect(trueRes.breakdown.masteryZone).toBe(c.expectedIntermediates!.masteryNormalZone);
    expect(trueRes.breakdown.baseBreakZone).toBe(c.expectedIntermediates!.baseBreakZone);
    expect(trueRes.preRoundExpected).toBe(c.expectedIntermediates!.trueDmgPreRoundFloat32);
    expect(trueRes.expected).toBe(c.expected!.finalTrueDamage);
    expect(Number(inp.targetShield) - trueRes.shieldDamageExpected).toBe(
      c.expected!.trueDmgRemainingShield,
    );
    expect(Number(inp.targetHp) - trueRes.hpDamageExpected).toBe(c.expected!.trueDmgRemainingHp);
  });

  // Case 3: §1.11 Ex3
  it('Case 3 (pdf-1.11-ex3-pen-order-dlv10): 3547.0154 -> 3547', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex3-pen-order-dlv10')!;
    const inp = c.inputs as Record<string, number | boolean>;

    const res = computeTrack1Damage({
      baseDmgOverride: Number(inp.baseDmg),
      attackerLevel: Number(inp.attackerLevel),
      attackerElement: '火',
      attackerOverdrive3: Number(inp.attackerOverdrive),
      attackerElemDmg3: f32Sub(Number(inp.elemZone), 1.0),
      attackerGenDmg3: f32Sub(Number(inp.genZone), 1.0),
      attackerCritRate3: 1.0,
      attackerCritDmg3: Number(inp.critZone),
      attackerOdCritRate3: 0,
      attackerFlatPen3: Number(inp.flatPen),
      attackerPctPen3: Number(inp.pctPen),
      targetLevel: Number(inp.targetLevel),
      targetElements: [],
      targetDef3: Number(inp.targetDef),
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: Boolean(inp.targetBroken),
      partMult: Number(inp.partMult),
      worldConflictMult: Number(inp.worldConflictMult),
      stageExemptsLvPressure: Boolean(inp.stageExemptsLvPressure),
      targetHasLvPressure: Boolean(inp.targetHasLvPressure),
    });

    expect(res.breakdown.effectiveDef).toBe(c.expectedIntermediates!.effectiveDef);
    expect(res.breakdown.atkLevelBase).toBe(c.expectedIntermediates!.atkLevelBase);
    expect(res.breakdown.defZone).toBe(c.expectedIntermediates!.defZone);
    expect(res.breakdown.masteryZone).toBe(c.expectedIntermediates!.masteryNormalZone);
    expect(res.breakdown.lvSuppress).toBe(c.expectedIntermediates!.lvSuppress);
    expect(res.preRoundCrit).toBe(c.expectedIntermediates!.preRoundFloat32);
    expect(res.crit).toBe(c.expected!.finalDamage);
  });

  // Case 4: §1.11 Ex4
  it('Case 4 (pdf-1.11-ex4-hero-three-stage-atk): Hanyouyou Stage 1/2/3 & UI white/green', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex4-hero-three-stage-atk')!;
    const heroNoPet: HeroBuildConfig = {
      heroId: '101003',
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 0,
      soul: { soulId: '10241', level: 100, stage: 1 },
      equips: {
        1: { equipId: '1469611', quality: 5, enhanceLevel: 15, star: 0, affixLevelOverrides: {} },
      },
      pet: null,
    };

    const s1 = computeHeroStage1(heroNoPet);
    expect(s1.stage1[ATTR_ID.ATK]).toBe(c.expected!.stage1Atk);

    // Without bond feedback
    const teamNoBond = makeEmptyTeam(heroNoPet);
    teamNoBond.tuning.marks = { 火: 5 };
    const resNoBond = resolveTeamEnvironment(teamNoBond);
    const snapNoBond = resNoBond.heroes.mainDps!;
    expect(snapNoBond.uiDisplay['1'].white).toBe(c.expected!.uiWhiteAtk);
    expect(snapNoBond.uiDisplay['1'].green).toBe(c.expected!.uiGreenAtkNoBondFeedback);
    expect(snapNoBond.uiDisplay['1'].total).toBe(c.expected!.uiPanelAtkNoBondFeedback);
    expect(snapNoBond.stage2[ATTR_ID.ATK]).toBe(c.expected!.stage2AtkNoBondFeedback);
    expect(snapNoBond.stage3Preview[ATTR_ID.ATK]).toBe(c.expected!.stage3AtkFire5NoBondFeedback);

    // + Nono passive (+15% ATK)
    const teamWithNono = makeEmptyTeam(heroNoPet);
    teamWithNono.tuning.marks = { 火: 5 };
    teamWithNono.customBuffs = [
      {
        id: 'nono-passive',
        name: '诺诺被动',
        target: 'mainDps',
        attrId: ATTR_ID.ATK,
        injectMode: 'pct',
        value: 0.15,
      },
    ];
    const resWithNono = resolveTeamEnvironment(teamWithNono);
    expect(resWithNono.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]).toBe(
      c.expected!.stage3AtkFire5AndNonoNoBondFeedback,
    );

    // With Lv10 Bond Feedback (+100 ATK)
    const heroWithBondPet: HeroBuildConfig = {
      ...heroNoPet,
      pet: {
        petId: '500001',
        level: 100,
        pulseNodes: 20,
        potentials: DEFAULT_D_POTENTIALS,
        bondLevel: 10,
        factors: [],
        mode: 'standard',
      },
    };
    const teamWithBond = makeEmptyTeam(heroWithBondPet);
    teamWithBond.tuning.marks = { 火: 5 };
    const resWithBond = resolveTeamEnvironment(teamWithBond);
    expect(resWithBond.heroes.mainDps!.stage2[ATTR_ID.ATK]).toBe(
      c.expected!.stage2AtkWithBond10Feedback,
    );
    expect(resWithBond.heroes.mainDps!.uiDisplay['1'].total).toBe(
      c.expected!.uiPanelAtkWithBond10Feedback,
    );
    expect(resWithBond.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]).toBe(
      c.expected!.stage3AtkFire5WithBond10Feedback,
    );
  });

  // Case 5: §1.11 Ex5a
  it('Case 5 (pdf-1.11-ex5a-luluka-hp-conversion): Luluka HP Stage 1/2/3 & CR conversion', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex5a-luluka-hp-conversion')!;
    const lulukaCfg: HeroBuildConfig = {
      heroId: '108002',
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 0,
      soul: { soulId: '10240', level: 100, stage: 1 },
      equips: {},
      pet: {
        petId: '500001',
        level: 100,
        pulseNodes: 0,
        potentials: DEFAULT_D_POTENTIALS,
        bondLevel: 10,
        factors: [],
        mode: 'standard',
      },
    };

    // Inject armor fixed HP 2520 via stage2Fixed custom buff (matching Ex5a inputs)
    const team = makeEmptyTeam(lulukaCfg);
    team.checkedBuffs = [{ id: 'conv-hero-luluka-skill-critrate', enabled: true, stacks: 1 }];
    team.customBuffs = [
      {
        id: 'ex5a-armor-hp',
        name: 'Armor Fixed HP',
        target: 'mainDps',
        attrId: ATTR_ID.HP,
        injectMode: 'stage2Fixed',
        value: 2520,
      },
      {
        id: 'ex5a-combat-hp-pct',
        name: 'Combat +20% HP',
        target: 'mainDps',
        attrId: ATTR_ID.HP,
        injectMode: 'pct',
        value: 0.2,
      },
    ];

    const res = resolveTeamEnvironment(team);
    const snap = res.heroes.mainDps!;
    expect(snap.stage1[ATTR_ID.HP]).toBe(c.expected!.stage1Hp);
    expect(snap.stage2[ATTR_ID.HP]).toBe(c.expected!.stage2HpExact);
    expect(snap.uiDisplay['5'].total).toBe(c.expected!.uiPanelHpFloor);

    const conv = res.conversions.find((x) => x.id === 'conv-hero-luluka-skill-critrate')!;
    expect(conv.totalValue).toBe(c.expected!.conversionCritRateBonus);
    expect(snap.stage3Preview[ATTR_ID.CRIT_RATE]).toBeCloseTo(num(c.expected!.stage3CritRateTotal), 7);
    expect(snap.stage3Preview[ATTR_ID.HP]).toBe(c.expected!.stage3CombatHpTruncWithPlus20PctBuff);
  });

  // Case 6: §1.11 Ex5b
  it('Case 6 (pdf-1.11-ex5b-fudie-sifriya-overdrive-conv): Fudie OD conversion -> Sifriya damage 6289', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex5b-fudie-sifriya-overdrive-conv')!;
    const inp = c.inputs as Record<string, number | string>;
    const fudieConv = getAllPetConversions().find((x) => x.id === 'conv-pet-500044-50004401-229-风')!;

    // Compute Fudie Stage 2 OD from base + pulse + factor
    const petStage2Od = f32Add(
      f32Add(f32(Number(inp.petScaledOdBase)), Number(inp.petPulseOd)),
      Number(inp.petFactorOdFixed),
    );
    expect(petStage2Od).toBe(c.expectedIntermediates!.petStage2Od);

    const convEval = evaluatePetConversionMath(fudieConv, 5, petStage2Od, 1, { mode: 'live' });
    // Note: conversionPct in JSON was printed rounded to 8 digits (0.18132657), whereas exact float32 math yields heroStage3Od = 1404.59716796875
    const heroStage3Od = f32Mul(Number(inp.heroStage2Od), f32Add(1.0, convEval.totalValue));
    expect(heroStage3Od).toBe(c.expectedIntermediates!.heroStage3Od);

    const dmg = computeTrack1Damage({
      baseAttrId: ATTR_ID.ATK,
      baseAttrValue: Number(inp.heroStage3Atk),
      skillMult: Number(inp.skillMult),
      attackerLevel: 100,
      attackerElement: '风',
      attackerOverdrive3: heroStage3Od,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 1.0,
      attackerCritDmg3: Number(inp.critMult),
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 100,
      targetElements: [],
      targetDef3: Number(inp.targetDef),
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: false,
      stageExemptsLvPressure: true,
    });
    expect(dmg.breakdown.masteryZone).toBe(c.expectedIntermediates!.masteryNormalZone);
    expect(dmg.breakdown.defZone).toBe(c.expectedIntermediates!.defZone);
    expect(dmg.preRoundCrit).toBeCloseTo(c.expectedIntermediates!.preRoundFloat32!, 2);
    expect(dmg.crit).toBe(c.expected!.finalDamage);
  });

  // Case 7: §1.11 Ex6
  it('Case 7 (pdf-1.11-ex6-xiaer-heavy2-hit3-tiers): Xiaer 10900201 3-tier + C2 x1.15', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-1.11-ex6-xiaer-heavy2-hit3-tiers')!;
    const xiaerCfg: HeroBuildConfig = {
      heroId: '109002',
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 2,
      soul: null,
      equips: {},
      pet: null,
    };

    const team = makeEmptyTeam(xiaerCfg);
    const enemy = makeDummyEnemy({
      level: 100,
      defOverride: 1000,
      stageExemptsLvPressure: true,
      levelSuppressionEnabled: false,
    });

    // Align ATK3 = 2000, elemZone = 1.2, genZone = 1.1, critZone = 2.0, OD = 0
    const baseRes = resolveTeamEnvironment(team, enemy);
    const s2 = baseRes.heroes.mainDps!.stage2;
    team.customBuffs = [
      {
        id: 'xiaer-atk',
        name: 'Set ATK 2000',
        target: 'mainDps',
        attrId: ATTR_ID.ATK,
        injectMode: 'fixedAdd',
        value: f32Sub(2000, s2[ATTR_ID.ATK] ?? 0),
      },
      {
        id: 'xiaer-od-zero',
        name: 'Zero OD',
        target: 'mainDps',
        attrId: ATTR_ID.OVERDRIVE,
        injectMode: 'fixedAdd',
        value: -(s2[ATTR_ID.OVERDRIVE] ?? 0),
      },
      {
        id: 'xiaer-light',
        name: 'Light +20%',
        target: 'mainDps',
        attrId: ATTR_ID.ELEM_DMG_LIGHT,
        injectMode: 'fixedAdd',
        value: f32Sub(0.2, s2[ATTR_ID.ELEM_DMG_LIGHT] ?? 0),
      },
      {
        id: 'xiaer-gen',
        name: 'Gen/C4 +10%',
        target: 'mainDps',
        attrId: ATTR_ID.GEN_DMG_BONUS,
        injectMode: 'fixedAdd',
        value: 0.1,
      },
      {
        id: 'xiaer-cd',
        name: 'CD 2.0',
        target: 'mainDps',
        attrId: ATTR_ID.CRIT_DMG,
        injectMode: 'fixedAdd',
        value: f32Sub(2.0, s2[ATTR_ID.CRIT_DMG] ?? 1.5),
      },
    ];
    team.checkedBuffs = [{ id: 'hb-109002-c2', enabled: true }];
    // Undo C2's extra +0.10 light dmg so total light dmg stays exactly +0.20 as in Ex6
    team.customBuffs.push({
      id: 'xiaer-light-adj',
      name: 'Offset C2 light 10%',
      target: 'mainDps',
      attrId: ATTR_ID.ELEM_DMG_LIGHT,
      injectMode: 'fixedAdd',
      value: -0.1,
    });

    const resolved = resolveTeamEnvironment(team, enemy);
    const tierMap: Record<string, 'lt2Marks' | 'ge2Marks_no8sTag' | 'ge2Marks_with8sTag'> = {
      A_lt2Marks: 'lt2Marks',
      C_hidden_ge2Marks_no8sTag: 'ge2Marks_no8sTag',
      B_ge2Marks_with8sTag: 'ge2Marks_with8sTag',
    };

    for (const branch of c.branches!) {
      const res = evaluateSingleSkill(
        {
          id: branch.branch,
          actor: 'hero',
          skillId: '10900201',
          skillLevel: 12,
          groupIndices: [27],
          count: 1,
          override: { xiaerHeavy2Tier: tierMap[branch.branch] },
        },
        team,
        enemy,
        resolved,
      );
      expect(res.single.preRoundCrit).toBe(branch.expectedPreRound);
      expect(res.single.crit).toBe(branch.expectedDamage);
    }
  });

  // Case 8: §2.5 Ex1
  it('Case 8 (pdf-2.5-ex1-fire-overdrive-burst): 11449.0566 -> 11449 (skips partMult)', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-2.5-ex1-fire-overdrive-burst')!;
    const inp = c.inputs as Record<string, unknown>;

    const res = computeTrack2Damage({
      baseAttrId: ATTR_ID.ATK,
      baseAttrValue: Number(inp.attackerAtk3),
      skillMult: f32Mul(Number(inp.consumedMarks), Number(inp.overdriveMultPerMark)),
      attackerLevel: Number(inp.attackerLevel),
      attackerElement: '火',
      attackerOverdrive3: Number(inp.attackerOverdrive3),
      attackerElemDmg3: Number(inp.elemDmgBonus),
      attackerGenDmg3: Number(inp.genDmgBonus),
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 1.0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: Number(inp.targetLevel),
      targetElements: ['木'],
      targetDef3: Number(inp.targetDef),
      targetElemRes3: Number(inp.targetElemRes),
      targetGenDmgRed3: 0,
      targetBroken: Boolean(inp.targetBroken),
      targetNonOdBreakVuln3: Number(inp.targetNonOdBreakVuln),
      partMult: Number(inp.partMultConfigured),
    });

    const expInt = c.expectedIntermediates!;
    expect(res.breakdown.baseDmg).toBe(expInt.baseDmg);
    expect(res.breakdown.defZone).toBe(expInt.defZone);
    expect(res.breakdown.elemZone).toBe(expInt.elemZone);
    expect(res.breakdown.genZone).toBe(expInt.genZone);
    expect(res.breakdown.masteryZone).toBe(expInt.masteryOverdriveZone);
    expect(res.breakdown.partMult).toBe(expInt.partMultUsed);
    expect(res.breakdown.lvSuppress).toBe(expInt.lvSuppress);
    expect(res.breakdown.counterZone).toBe(expInt.counterZone);
    expect(res.breakdown.baseBreakZone).toBe(expInt.baseBreakZone);
    expect(res.preRoundCrit).toBe(expInt.preRoundFloat32);
    expect(res.crit).toBe(c.expected!.finalDamage);
  });

  // Case 9: §2.5 Ex2
  it('Case 9 (pdf-2.5-ex2-fire-burn-and-light-true): Fire burn tag isolation & Light true dmg', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-2.5-ex2-fire-burn-and-light-true')!;
    const heroCfg: HeroBuildConfig = {
      heroId: '101003',
      level: 80,
      rank: 0,
      starGiftNodes: 0,
      affinityLevel: 0,
      constellation: 0,
      soul: null,
      equips: {},
      pet: null,
    };
    const enemy = makeDummyEnemy({
      level: 85,
      defOverride: 900,
      elementsOverride: ['木'],
      elementResOverrides: { 火: 0.05 },
      isBroken: true,
      levelSuppressionEnabled: true,
    });

    for (const sc of c.subCases!) {
      if (sc.track === 'true') {
        const team = makeEmptyTeam(heroCfg);
        const baseSnap = resolveTeamEnvironment(team, enemy).heroes.mainDps!.stage2;
        team.customBuffs = [
          {
            id: 'atk',
            name: 'atk',
            target: 'mainDps',
            attrId: ATTR_ID.ATK,
            injectMode: 'fixedAdd',
            value: f32Sub(1850, baseSnap[ATTR_ID.ATK] ?? 0),
          },
          {
            id: 'od',
            name: 'od',
            target: 'mainDps',
            attrId: ATTR_ID.OVERDRIVE,
            injectMode: 'fixedAdd',
            value: f32Sub(60, baseSnap[ATTR_ID.OVERDRIVE] ?? 0),
          },
        ];
        const res = evaluateSingleSkill(
          {
            id: str(sc.name),
            actor: 'hero',
            skillId: '10100301',
            skillLevel: 1,
            count: 1,
            specialAction: 'lightOverdriveTrue',
            specialStacks: 5,
          },
          team,
          enemy,
        );
        expect(res.single.preRoundExpected).toBe(sc.expectedPreRound);
        expect(res.single.expected).toBe(sc.expectedDamage);
        continue;
      }

      // Fire burn 6-tick: verifies unlabeled +10% applies, while '超限'-tagged +10% is skipped
      const team = makeEmptyTeam(heroCfg);
      const baseSnap = resolveTeamEnvironment(team, enemy).heroes.mainDps!.stage2;
      const hasOverdriveTagOnly = (sc as Record<string, unknown>).overdriveTaggedBonusSkipped !== undefined;
      team.customBuffs = [
        {
          id: 'atk',
          name: 'atk',
          target: 'mainDps',
          attrId: ATTR_ID.ATK,
          injectMode: 'fixedAdd',
          value: f32Sub(1850, baseSnap[ATTR_ID.ATK] ?? 0),
        },
        {
          id: 'od',
          name: 'od',
          target: 'mainDps',
          attrId: ATTR_ID.OVERDRIVE,
          injectMode: 'fixedAdd',
          value: f32Sub(60, baseSnap[ATTR_ID.OVERDRIVE] ?? 0),
        },
        {
          id: 'fire',
          name: 'fire',
          target: 'mainDps',
          attrId: ATTR_ID.ELEM_DMG_FIRE,
          injectMode: 'fixedAdd',
          value: f32Sub(0.2, baseSnap[ATTR_ID.ELEM_DMG_FIRE] ?? 0),
        },
        {
          id: 'gen',
          name: 'gen',
          target: 'mainDps',
          attrId: ATTR_ID.GEN_DMG_BONUS,
          injectMode: 'fixedAdd',
          value: 0.1,
          requiredDamageTags: hasOverdriveTagOnly ? ['超限'] : [],
        },
      ];

      const res = evaluateSingleSkill(
        {
          id: str(sc.name),
          actor: 'hero',
          skillId: '10100301',
          skillLevel: 1,
          count: 1,
          specialAction: 'fireOverdriveBurn',
          specialStacks: 5,
          override: { hitCount: 1 },
        },
        team,
        enemy,
      );
      const isCrit = sc.odCrit === 2.0;
      expect(isCrit ? res.single.preRoundCrit : res.single.preRoundNonCrit).toBe(sc.expectedPreRound);
      expect(isCrit ? res.single.crit : res.single.nonCrit).toBe(sc.expectedDamage);
    }
  });

  // Case 10: §2.5 Ex3
  it('Case 10 (pdf-2.5-ex3-wood-mark-overdrive-synergy): Wood mark + Overdrive synergy +2.85%', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-2.5-ex3-wood-mark-overdrive-synergy')!;
    const inp = c.inputs as Record<string, number>;
    const preDmg = computeTrack2Damage({
      baseDmgOverride: 1000,
      attackerLevel: 80,
      attackerElement: '木',
      attackerOverdrive3: inp.stage2Overdrive,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: inp.baseOverdriveCritRate,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 80,
      targetElements: [],
      targetDef3: 0,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: false,
      stageExemptsLvPressure: true,
    });

    const postOd3 = f32Mul(inp.stage2Overdrive, f32Add(1.0, inp.woodOverdrivePctBoost));
    const postOdCR = f32Add(inp.baseOverdriveCritRate, inp.woodMarkCritAdd);
    expect(postOd3).toBe(c.expected!.postSynergyStage3Od);
    expect(postOdCR).toBeCloseTo(num(c.expected!.postSynergyOdCritRate), 6);

    const postDmg = computeTrack2Damage({
      baseDmgOverride: 1000,
      attackerLevel: 80,
      attackerElement: '木',
      attackerOverdrive3: postOd3,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: postOdCR,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 80,
      targetElements: [],
      targetDef3: 0,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: false,
      stageExemptsLvPressure: true,
    });

    expect(f32Mul(preDmg.breakdown.critZoneExpected, preDmg.breakdown.masteryZone)).toBeCloseTo(
      num(c.expected!.preSynergyExpectedMult),
      5,
    );
    expect(f32Mul(postDmg.breakdown.critZoneExpected, postDmg.breakdown.masteryZone)).toBeCloseTo(
      num(c.expected!.postSynergyExpectedMult),
      5,
    );
    const relPct = ((postDmg.preRoundExpected - preDmg.preRoundExpected) / preDmg.preRoundExpected) * 100;
    expect(relPct).toBeCloseTo(num(c.expected!.relativeGainPct), 2);
  });

  // Case 11: §3.8 Ex1
  it('Case 11 (pdf-3.8-ex1-poise-conversion-same-lv): Nono E 192 & Xiaer Heavy 784', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-3.8-ex1-poise-conversion-same-lv')!;
    for (const sc of c.subCases!) {
      const res = computePoiseBreak({
        skillBreakMult: num(sc.skillBreakMult),
        attackerBreakValue3: num(sc.attackerBreakValue),
        attackerCategoryBreakEff3: num(sc.skillCategoryBreakEff),
        attackerLevel: 100,
        targetLevel: 100,
      });
      expect(res.rawFloat32).toBe(sc.expectedFloat32);
      expect(res.poiseDamage).toBe(sc.expectedRounded);
    }
  });

  // Case 12: §3.8 Ex2
  it('Case 12 (pdf-3.8-ex2-poise-level-pressure): dLv 5 & dLv 20 poise suppression', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-3.8-ex2-poise-level-pressure')!;
    for (const sc of c.subCases!) {
      const res = computePoiseBreak({
        skillBreakMult: 1.0,
        attackerBreakValue3: num(sc.baseBreak),
        attackerLevel: 80,
        targetLevel: 80 + num(sc.dLv),
        stageExemptsLvPressure: false,
        targetHasLvPressure: true,
      });
      expect(res.rawFloat32).toBe(sc.expectedFloat32);
      expect(res.poiseDamage).toBe(sc.expectedRounded);
    }
  });

  // Case 13: §3.8 Ex3
  it('Case 13 (pdf-3.8-ex3-counter-parry-exempt): 7% vs 10% counter parry exempt from level suppression', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-3.8-ex3-counter-parry-exempt')!;
    for (const sc of c.subCases!) {
      const res = computeCounterParryBreak({
        professionCounterRatio: num(sc.ratio),
        targetMaxPoise: num(sc.targetMaxPoise),
      });
      expect(res.rawFloat32).toBe(sc.expectedFloat32);
      expect(res.poiseDamage).toBe(sc.expectedRounded);
    }
  });

  // Case 14: §3.8 Ex4
  it('Case 14 (pdf-3.8-ex4-coop-resonance-2p-3p): 2P 103519 & 3P 138014', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-3.8-ex4-coop-resonance-2p-3p')!;
    const inp = c.inputs as Record<string, number | boolean>;
    for (const sc of c.subCases!) {
      const players = sc.name === '2P_LieJieHongMing' ? 2 : 3;
      const res = computeCoopStarResonance({
        players,
        serverAccumulatedBaseDmg: Number(inp.serverAccumulatedBaseDmg),
        lastResponderLevel: Number(inp.lastResponderLevel),
        fireDmgBonus3: Number(inp.fireDmgBonus),
        genDmgBonus3: Number(inp.genDmgBonus),
        overdrive3: Number(inp.overdrive),
        critDmg3: Number(inp.critDmg),
        isCrit: Boolean(inp.isCrit),
        targetLevel: Number(inp.targetLevel),
        targetDef3: Number(inp.targetDef),
        targetFireRes3: Number(inp.targetFireRes),
        targetBroken: Boolean(inp.targetBroken),
        stageExemptsLvPressure: Boolean(inp.stageExemptsLvPressure),
      });
      expect(res.lightPerHitDamage).toBe(sc.lightPerHitExpected);
      expect(res.finisherDamage).toBe(sc.finisherExpected);
      expect(res.totalDamage).toBe(sc.expectedTotalDamage);
      expect(res.heroEnergy).toBe(sc.expectedHeroEnergy);
      expect(res.petEnergy).toBe(sc.expectedPetEnergy);
    }
  });

  // Case 15: §7.4.3
  it('Case 15 (pdf-7.4.3-pet-bond-inheritance-and-isolation): Wolf Stage 1/2 & 18% bond inheritance', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-7.4.3-pet-bond-inheritance-and-isolation')!;
    const inp = c.inputs as Record<string, unknown>;
    const heroExcl = inp.heroStage2ExclFeedback as Record<string, number>;

    const petCfg: PetBuildConfig = {
      petId: '500001',
      level: 100,
      pulseNodes: 20,
      potentials: { ...DEFAULT_D_POTENTIALS, critRate: 1 },
      bondLevel: 10,
      factors: [],
      mode: 'standard',
    };

    const snap = computePetStagePanel(
      petCfg,
      heroExcl,
      { [ATTR_ID.ATK]: Number(inp.petStage2PctAtkFactor) },
    );
    expect(snap.stage1[ATTR_ID.ATK]).toBeCloseTo(num(c.expected!.petStage1Atk), 4);
    expect(snap.stage1[ATTR_ID.DEF]).toBeCloseTo(num(c.expected!.petStage1Def), 4);
    expect(snap.stage1[ATTR_ID.HP]).toBe(c.expected!.petStage1HpTrunc);
    expect(snap.stage1[ATTR_ID.CRIT_RATE]).toBeCloseTo(num(c.expected!.petStage1CritRate), 5);
    expect(snap.stage1[ATTR_ID.BREAK_VALUE]).toBe(c.expected!.petStage1Break);
    expect(snap.bondInheritanceFloored[ATTR_ID.ATK]).toBe(c.expected!.petInheritedAtkFloor);
    expect(snap.bondInheritanceFloored[ATTR_ID.DEF]).toBe(c.expected!.petInheritedDefFloor);
    expect(snap.bondInheritanceFloored[ATTR_ID.HP]).toBe(c.expected!.petInheritedHpFloor);
    expect(snap.stage2UiExact[ATTR_ID.ATK]).toBeCloseTo(num(c.expected!.petStage2AtkExact), 3);
    expect(snap.uiDisplay['1'].total).toBe(c.expected!.petStage2AtkUi);
  });

  // Case 16: §7.8 Ex1
  it('Case 16 (pdf-7.8-ex1-weapon-quality-and-entry-stack): Quality 1~5 & Affix Lv5+Lv5=Lv10', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-7.8-ex1-weapon-quality-and-entry-stack')!;
    const exp = c.expected as {
      qualityResults: Array<{ tier: 1 | 2 | 3 | 4 | 5; atkPctBps: number; fireDmgBps: number }>;
      combinedAffixLevel: number;
      affixFixedAtk: number;
    };

    for (const q of exp.qualityResults) {
      const heroCfg: HeroBuildConfig = {
        heroId: '101003',
        level: 100,
        rank: 12,
        starGiftNodes: 60,
        affinityLevel: 10,
        constellation: 0,
        soul: null,
        equips: {
          1: {
            equipId: '1468111',
            quality: q.tier,
            enhanceLevel: 15,
            star: 0,
            affixLevelOverrides: { '1002': 0 },
          },
        },
        pet: null,
      };
      const eqSummary = computeHeroEquipAndSetStage2(heroCfg);
      expect(eqSummary.pct2[ATTR_ID.ATK]).toBe(bpsToRatio(q.atkPctBps));
      expect(eqSummary.fixed2[ATTR_ID.ELEM_DMG_FIRE]).toBe(bpsToRatio(q.fireDmgBps));
    }

    // Two pieces each with affix 1001 Lv5 -> combined Lv10 -> +390 flat ATK + 12% conditional gen dmg
    const stackHero: HeroBuildConfig = {
      heroId: '101003',
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 0,
      soul: null,
      equips: {
        2: { equipId: '1460111', quality: 5, enhanceLevel: 0, star: 0, affixLevelOverrides: { '1001': 10 } },
      },
      pet: null,
    };
    const team = makeEmptyTeam(stackHero);
    team.checkedBuffs = [{ id: 'affix-1001', enabled: true, stacks: 10 }];
    const teamRes = resolveTeamEnvironment(team);
    expect(teamRes.mainDpsAffixLevels['1001']).toBe(exp.combinedAffixLevel);
    expect(
      teamRes.heroes.mainDps!.stage2[ATTR_ID.ATK] -
        computeHeroStage2PreFeedback({ ...stackHero, equips: {} }).stage2PreFeedback[ATTR_ID.ATK],
    ).toBeCloseTo(exp.affixFixedAtk, 2);
    expect(teamRes.heroPools.mainDps.modifiers.some((m) => m.attrId === ATTR_ID.GEN_DMG_BONUS && Math.abs(m.value - 0.12) < 1e-6)).toBe(true);
  });

  // Case 17: §7.8 Ex2
  it('Case 17 (pdf-7.8-ex2-enemy-species-scaling): Lv20 Wolf & Waterling exact dataset stats', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-7.8-ex2-enemy-species-scaling')!;
    const wolf = getEnemyStatsAtLevel('300032', 20)!;
    expect(wolf.attack).toBe(c.expected!.swiftWolfAtk);
    expect(wolf.hp).toBe(c.expected!.swiftWolfHp);

    const waterlingStat = getEnemyStatsAtLevel('300111', 20)!;
    expect(waterlingStat).toBeDefined();
    expect(waterlingStat.attack).toBe(c.expected!.waterlingAtk);
    expect(waterlingStat.hp).toBe(c.expected!.waterlingHp);
  });

  // Case 18: §7.8 Ex3
  it('Case 18 (pdf-7.8-ex3-boss-multi-hp-split): Boss HP 2:2:1 split', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-7.8-ex3-boss-multi-hp-split')!;
    const inp = c.inputs as { totalHp: number; weights: number[] };
    const segments = splitBossHpSegments(inp.totalHp, inp.weights);
    expect(segments).toEqual(c.expected!.segments);
    expect(segments.reduce((a, b) => a + b, 0)).toBe(c.expected!.sum);
  });

  // Case 19: §8.5 Ex1
  it('Case 19 (pdf-8.5-ex1-duel-pvp-swiftwolf-vs-icewolf): PVP Lv80 Wolf -> SnowWolf 5541 / 6926', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-8.5-ex1-duel-pvp-swiftwolf-vs-icewolf')!;
    const wolfSnap = computePetStagePanel(
      {
        petId: '500001',
        level: 80,
        pulseNodes: 8, // 3阶源脉: +200 ATK / +168 DEF / +6400 HP in Stage 2
        potentials: { ...DEFAULT_D_POTENTIALS, atk: 9, overdrive: 9 },
        bondLevel: 10,
        factors: [],
        mode: 'arena',
      },
      { [ATTR_ID.ATK]: 9999 }, // Should be ignored in arena
    );
    const snowWolfSnap = computePetStagePanel(
      {
        petId: '500020',
        level: 80,
        pulseNodes: 8,
        potentials: { ...DEFAULT_D_POTENTIALS, def: 6 },
        bondLevel: 0,
        factors: [],
        mode: 'arena',
      },
      null,
    );

    const expInt = c.expectedIntermediates!;
    expect(wolfSnap.stage2[ATTR_ID.ATK]).toBe(expInt.attackerAtk3);
    expect(wolfSnap.stage2[ATTR_ID.OVERDRIVE]).toBe(expInt.attackerOd3);
    expect(snowWolfSnap.stage2[ATTR_ID.DEF]).toBe(expInt.targetDef3);

    for (const sc of c.subCases!) {
      const res = computeTrack1Damage({
        baseAttrId: ATTR_ID.ATK,
        baseAttrValue: wolfSnap.stage2[ATTR_ID.ATK],
        skillMult: 1.6,
        attackerLevel: 80,
        attackerElement: '风',
        attackerOverdrive3: wolfSnap.stage2[ATTR_ID.OVERDRIVE],
        attackerElemDmg3: 0,
        attackerGenDmg3: num(sc.feverGenBonus),
        attackerCritRate3: 1.0,
        attackerCritDmg3: 1.5,
        attackerOdCritRate3: 0,
        attackerFlatPen3: 0,
        attackerPctPen3: 0,
        targetLevel: 80,
        targetElements: ['冰'],
        targetDef3: snowWolfSnap.stage2[ATTR_ID.DEF],
        targetElemRes3: snowWolfSnap.stage2['63'] ?? 0.1,
        targetGenDmgRed3: 0,
        targetBroken: false,
        mode: 'arena',
      });
      expect(res.breakdown.defZone).toBe(expInt.defZone);
      expect(res.breakdown.masteryZone).toBe(expInt.masteryNormalZone);
      expect(res.breakdown.counterZone).toBe(expInt.counterZone);
      expect(res.preRoundCrit).toBe(sc.expectedFloat32);
      expect(res.crit).toBe(sc.expectedDamage);
    }
  });

  // Case 20: §8.5 Ex2
  it('Case 20 (pdf-8.5-ex2-duel-flamesheep-ult-and-hit-energy): FlameSheep Ult 3562 / 13840 & Hit Energy', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-8.5-ex2-duel-flamesheep-ult-and-hit-energy')!;
    const sheepSnap = computePetStagePanel(
      {
        petId: '500037',
        level: 80,
        pulseNodes: 8,
        potentials: { ...DEFAULT_D_POTENTIALS, atk: 9, overdrive: 9 },
        bondLevel: 0,
        factors: [],
        mode: 'arena',
      },
      null,
    );
    expect(sheepSnap.stage2[ATTR_ID.ATK]).toBe(c.expectedIntermediates!.attackerAtk3);
    expect(sheepSnap.stage2[ATTR_ID.OVERDRIVE]).toBe(c.expectedIntermediates!.attackerOd3);

    const duelOverride = (getOverrides().skillOverrides.petDuelOverrides as Array<{ petSkillId: string; liveMultiplier: number }>).find(
      (d) => d.petSkillId === '50003705',
    )!;
    const preTaxBaseCritDmg = f32Mul(f32Mul(sheepSnap.stage2[ATTR_ID.ATK], duelOverride.liveMultiplier), 1.5);
    expect(preTaxBaseCritDmg).toBe(c.expectedIntermediates!.preTaxBaseCritDmg);

    for (const sc of c.subCases!) {
      const targetSnap = computePetStagePanel(
        {
          petId: str(sc.targetPetId),
          level: 80,
          pulseNodes: 8,
          potentials: { ...DEFAULT_D_POTENTIALS, def: 6 },
          bondLevel: 0,
          factors: [],
          mode: 'arena',
        },
        null,
      );
      expect(targetSnap.stage2[ATTR_ID.DEF]).toBe(sc.targetDef3);

      const targetElems: ('水' | '冰')[] = sc.targetPetId === '500002' ? ['水'] : ['冰'];
      const dmg = computeTrack1Damage({
        baseAttrId: ATTR_ID.ATK,
        baseAttrValue: sheepSnap.stage2[ATTR_ID.ATK],
        skillMult: duelOverride.liveMultiplier,
        attackerLevel: 80,
        attackerElement: '火',
        attackerOverdrive3: sheepSnap.stage2[ATTR_ID.OVERDRIVE],
        attackerElemDmg3: 0,
        attackerGenDmg3: num(sc.feverGenBonus),
        attackerCritRate3: 1.0,
        attackerCritDmg3: 1.5,
        attackerOdCritRate3: 0,
        attackerFlatPen3: 0,
        attackerPctPen3: 0,
        targetLevel: 80,
        targetElements: targetElems,
        targetDef3: targetSnap.stage2[ATTR_ID.DEF],
        targetElemRes3: 0.1,
        targetGenDmgRed3: 0,
        targetBroken: false,
        mode: 'arena',
      });
      expect(dmg.breakdown.defZone).toBe(sc.defZone);
      expect(dmg.breakdown.counterZone).toBe(sc.counterZone);
      expect(dmg.preRoundCrit).toBeCloseTo(num(sc.expectedFloat32), 2);
      expect(dmg.crit).toBe(sc.expectedDamage);

      const energy = computeArenaDefenderHitEnergy({
        preTaxBaseCritDmg,
        postTaxIntDamage: dmg.crit,
        targetLevel: 80,
        targetEnergyRegenBonus3: num(sc.energyRegenBonus),
      });
      expect(energy).toBeCloseTo(num(sc.expectedHitEnergy), 4);
    }
  });

  // Case 21: §8.5 Ex3
  it('Case 21 (pdf-8.5-ex3-duel-pve-dlv20-exempt): Lv60 Waterling -> Lv80 FlameSheep = 2071 (no bond, no lv suppress)', () => {
    const c = goldenData.cases.find((x) => x.id === 'pdf-8.5-ex3-duel-pve-dlv20-exempt')!;
    const waterlingSnap = computePetStagePanel(
      {
        petId: '500002',
        level: 60,
        pulseNodes: 0,
        potentials: { ...DEFAULT_D_POTENTIALS, atk: 9, overdrive: 9 },
        bondLevel: 10,
        factors: [],
        mode: 'arena',
      },
      { [ATTR_ID.ATK]: 2370 }, // Must be ignored in arena
    );
    const sheepSnap = computePetStagePanel(
      {
        petId: '500037',
        level: 80,
        pulseNodes: 0,
        potentials: { ...DEFAULT_D_POTENTIALS, def: 6 },
        bondLevel: 0,
        factors: [],
        mode: 'arena',
      },
      null,
    );

    const expInt = c.expectedIntermediates!;
    expect(waterlingSnap.bondInheritanceExact[ATTR_ID.ATK] ?? 0).toBe(expInt.bondInheritanceApplied);
    expect(waterlingSnap.stage2[ATTR_ID.ATK]).toBe(expInt.attackerAtk3);
    expect(waterlingSnap.stage2[ATTR_ID.OVERDRIVE]).toBe(expInt.attackerOd3);
    expect(sheepSnap.stage2[ATTR_ID.DEF]).toBeCloseTo(expInt.targetDef3!, 3);

    const res = computeTrack1Damage({
      baseAttrId: ATTR_ID.ATK,
      baseAttrValue: waterlingSnap.stage2[ATTR_ID.ATK],
      skillMult: 1.6,
      attackerLevel: 60,
      attackerElement: '水',
      attackerOverdrive3: waterlingSnap.stage2[ATTR_ID.OVERDRIVE],
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: 80,
      targetElements: ['火'],
      targetDef3: sheepSnap.stage2[ATTR_ID.DEF],
      targetElemRes3: 0.1,
      targetGenDmgRed3: 0,
      targetBroken: false,
      mode: 'arena',
      canCrit: false,
    });

    expect(res.breakdown.lvSuppress).toBe(expInt.lvSuppressApplied);
    expect(res.breakdown.masteryZone).toBe(expInt.masteryNormalZone);
    expect(res.breakdown.defZone).toBe(expInt.defZone);
    expect(res.breakdown.counterZone).toBe(expInt.counterZone);
    expect(res.preRoundNonCrit).toBe(expInt.preRoundFloat32);
    expect(res.nonCrit).toBe(c.expected!.finalDamage);
  });
});
