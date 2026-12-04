import {
  getEnemy,
  getEnemyStatsAtLevel,
  getHero,
  getOverrides,
  getPet,
  getSkillConditionalBranches,
  getSkillSegmentOverride,
} from '@/data/loader';
import type {
  HeroData,
  HeroSkillData,
  HeroSkillGroup,
  PetBattleSkill,
  PetSkillGroup,
  SkillConditionalAutoCondition,
  SkillConditionalBranch,
  SkillConditionalChoiceOption,
} from '@/data/types';
import { resolveStage3Attribute } from './attributes';
import {
  ARENA_COUNTER_UNIT,
  ATTR_ID,
  DEFAULT_BASE_CRIT_DMG,
  DEFAULT_BASE_CRIT_RATE,
  DEFAULT_BREAK_VULN_BONUS,
  DEF_BASE_CONST,
  DEF_LEVEL_COEFF,
  ELEMENT_COUNTER_MATRIX,
  ELEMENT_ID_TO_NAME,
  ELEMENT_TO_DMG_ATTR,
  ELEMENT_TO_RES_ATTR,
  ELEMENT_TO_WEAKNESS_BREAK_ATTR,
  FIRE_OVERDRIVE_BURN_MULT_PER_STACK_PER_TICK,
  FIRE_OVERDRIVE_BURN_TICKS,
  HERO_COUNTER_PARRY_10_PCT,
  LIGHT_OVERDRIVE_TRUE_MULT_PER_STACK,
  LV_SUPPRESS_BASE,
  MAX_LV_SUPPRESS_DELTA,
  NORMAL_MASTERY_DIVISOR,
  OVERDRIVE_BURST_MULT_PER_STACK,
  OVERDRIVE_CRIT_MULT,
  OVERDRIVE_MASTERY_DIVISOR,
  STANDARD_COUNTER_UNIT,
  THORNS_SCALE_FACTOR,
  resolveSkillActionTags,
} from './constants';
import {
  bankersRound,
  bpsToRatio,
  clamp,
  f32,
  f32Add,
  f32Div,
  f32Mul,
  f32Sub,
  pctToRatio,
  truncToZero,
} from './math';
import {
  buildEffectiveSkillGroupMap,
  findSkillSegmentOverrideDef,
  resolveComboEntryOverdrivePlan,
} from './segment-catalog';
import { createEmptyPool } from './team-buffs';
import type {
  AttrMap,
  ComboEntry,
  DamageGroupResult,
  DamageResult,
  DamageTrack,
  ElementName,
  EnemyConfig,
  HeroBuildConfig,
  ModifierMatchContext,
  MultiplierBreakdown,
  PetMode,
  ResolvedEffectiveSkillGroup,
  ResolvedEffectiveSkillGroupsResult,
  ScopedStage3Pool,
  SkillConditionalBranchState,
  SkillOverrideInput,
  SkillSegmentOverdriveEval,
  TeamConfig,
  TeamMemberRole,
  TeamResolutionResult,
} from './types';

export interface TrackKernelInput {
  baseAttrId?: string;
  baseAttrValue?: number;
  skillMult?: number;
  flatDmg?: number;
  /** Optional pre-computed baseDmg (skips baseAttrValue * skillMult + flatDmg) */
  baseDmgOverride?: number;
  attackerLevel: number;
  attackerElement: ElementName;
  attackerOverdrive3: number;
  attackerElemDmg3: number;
  attackerGenDmg3: number;
  attackerCritRate3: number;
  attackerCritDmg3: number;
  attackerOdCritRate3: number;
  attackerFlatPen3: number;
  attackerPctPen3: number;
  attackerCounterDmg3?: number;
  targetLevel: number;
  targetElements: ElementName[];
  targetDef3: number;
  targetElemRes3: number;
  targetGenDmgRed3: number;
  targetCritRed3?: number;
  targetCritDmgRed3?: number;
  targetCounteredVuln3?: number;
  targetBroken: boolean;
  targetExtraBaseBreakVuln3?: number;
  targetNonOdBreakVuln3?: number;
  targetShield?: number;
  partMult?: number;
  worldConflictMult?: number;
  elemWeight?: number;
  specialIndepMult?: number;
  canCrit?: boolean;
  isPlayerToMonster?: boolean;
  stageExemptsLvPressure?: boolean;
  targetHasLvPressure?: boolean;
  mode?: PetMode;
  skipSpecialIndepMult?: boolean;
}

export function computeCounterZone(
  attackerElement: ElementName,
  targetElements: readonly ElementName[],
  mode: PetMode = 'standard',
  attackerCounterDmg3 = 0,
  targetCounteredVuln3 = 0,
  isPlayerToMonster = true,
): { counterCoeff: number; counterZone: number } {
  if (!isPlayerToMonster && mode !== 'arena') {
    return { counterCoeff: 0, counterZone: 1.0 };
  }
  if (attackerElement === '无' || targetElements.length === 0) {
    return { counterCoeff: 0, counterZone: 1.0 };
  }
  const row = ELEMENT_COUNTER_MATRIX[attackerElement] ?? {};
  let steps = 0;
  for (const defEl of targetElements) {
    if (defEl === '无') continue;
    steps += row[defEl] ?? 0;
  }
  if (steps === 0) {
    return { counterCoeff: 0, counterZone: 1.0 };
  }
  const unit = mode === 'arena' ? ARENA_COUNTER_UNIT : STANDARD_COUNTER_UNIT;
  const counterCoeff = f32(steps * unit);
  const baseZone = f32(1.0 + steps * unit);
  if (counterCoeff > 0) {
    const bonus = f32Add(attackerCounterDmg3, targetCounteredVuln3);
    const zone = bonus === 0 ? baseZone : f32Add(baseZone, bonus);
    return { counterCoeff, counterZone: zone };
  }
  return { counterCoeff, counterZone: baseZone };
}

export function computeLevelSuppression(
  attackerLevel: number,
  targetLevel: number,
  isPlayerToMonster = true,
  stageExemptsLvPressure = false,
  targetHasLvPressure = true,
  mode: PetMode = 'standard',
): number {
  if (mode === 'arena') return 1.0;
  const dLv = targetLevel - attackerLevel;
  if (
    isPlayerToMonster &&
    !stageExemptsLvPressure &&
    targetHasLvPressure &&
    dLv >= 1 &&
    dLv <= MAX_LV_SUPPRESS_DELTA
  ) {
    return f32(Math.pow(LV_SUPPRESS_BASE, dLv));
  }
  return 1.0;
}

export function computeShieldSplit(damage: number, targetShield: number): { shieldDamage: number; hpDamage: number } {
  const shield = Math.max(0, targetShield);
  const shieldDamage = Math.min(shield, damage);
  const hpDamage = damage - shieldDamage;
  return { shieldDamage, hpDamage };
}

/**
 * Track 1 Kernel: Normal direct / DoT / Pet skill / Coop Star Resonance.
 */
export function computeTrack1Damage(input: TrackKernelInput): DamageResult {
  const baseAttrVal = f32(input.baseAttrValue ?? 0);
  const skillMult = f32(input.skillMult ?? 1);
  const flatDmg = f32(input.flatDmg ?? 0);
  const baseDmg =
    input.baseDmgOverride !== undefined
      ? f32(input.baseDmgOverride)
      : f32Add(f32Mul(baseAttrVal, skillMult), flatDmg);

  const worldConflictMult = f32(input.worldConflictMult ?? 1.0);
  const atkLevelBase = f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, input.attackerLevel));
  const effDef = Math.max(
    0,
    f32Mul(f32Sub(input.targetDef3, input.attackerFlatPen3), f32Sub(1.0, input.attackerPctPen3)),
  );
  const defZone = f32Div(atkLevelBase, f32Add(atkLevelBase, effDef));

  const elemWeight = f32(input.elemWeight ?? 1.0);
  const elemDiff = f32Sub(
    f32Mul(elemWeight, input.attackerElemDmg3),
    f32Mul(elemWeight, input.targetElemRes3),
  );
  const elemZone = Math.max(0, f32Add(1.0, elemDiff));

  const genZone = Math.max(0, f32Add(1.0, f32Sub(input.attackerGenDmg3, input.targetGenDmgRed3)));
  const masteryNormalZone = f32Add(1.0, f32Div(input.attackerOverdrive3, NORMAL_MASTERY_DIVISOR));
  const partMult = f32(input.partMult ?? 1.0);

  const canCrit = input.canCrit !== false;
  const netCR = canCrit
    ? clamp(f32Sub(input.attackerCritRate3, input.targetCritRed3 ?? 0), 0, 1)
    : 0;
  const effCD = canCrit
    ? Math.max(1.0, f32Sub(input.attackerCritDmg3, input.targetCritDmgRed3 ?? 0))
    : 1.0;
  const critZoneNonCrit = 1.0;
  const critZoneCrit = canCrit ? effCD : 1.0;
  const critZoneExpected = canCrit ? f32Add(1.0, f32Mul(netCR, f32Sub(effCD, 1.0))) : 1.0;

  const lvSuppress = computeLevelSuppression(
    input.attackerLevel,
    input.targetLevel,
    input.isPlayerToMonster ?? true,
    input.stageExemptsLvPressure ?? false,
    input.targetHasLvPressure ?? true,
    input.mode ?? 'standard',
  );
  const { counterCoeff, counterZone } = computeCounterZone(
    input.attackerElement,
    input.targetElements,
    input.mode ?? 'standard',
    input.attackerCounterDmg3 ?? 0,
    input.targetCounteredVuln3 ?? 0,
    input.isPlayerToMonster ?? true,
  );

  const specialIndepMult = input.skipSpecialIndepMult ? 1.0 : f32(input.specialIndepMult ?? 1.0);
  const baseBreakZone = input.targetBroken
    ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, input.targetExtraBaseBreakVuln3 ?? 0))
    : 1.0;
  const nonOdBreakZone = input.targetBroken
    ? f32Add(1.0, input.targetNonOdBreakVuln3 ?? 0)
    : 1.0;

  let preCritAcc = f32(Math.max(1.0, baseDmg));
  preCritAcc = f32Mul(preCritAcc, worldConflictMult);
  preCritAcc = f32Mul(preCritAcc, defZone);
  preCritAcc = f32Mul(preCritAcc, elemZone);
  preCritAcc = f32Mul(preCritAcc, genZone);
  preCritAcc = f32Mul(preCritAcc, masteryNormalZone);
  preCritAcc = f32Mul(preCritAcc, partMult);

  let preClampApplied = false;
  const finishTail = (critFactor: number): number => {
    let acc = f32Mul(preCritAcc, critFactor);
    acc = f32Mul(acc, lvSuppress);
    acc = f32Mul(acc, counterZone);
    if (acc < 1.0) {
      acc = 1.0;
      preClampApplied = true;
    }
    acc = f32Mul(acc, specialIndepMult);
    acc = f32Mul(f32Mul(acc, baseBreakZone), nonOdBreakZone);
    return acc;
  };

  const preRoundNonCrit = finishTail(critZoneNonCrit);
  const preRoundCrit = finishTail(critZoneCrit);
  const preRoundExpected = finishTail(critZoneExpected);

  const nonCrit = bankersRound(preRoundNonCrit);
  const crit = bankersRound(preRoundCrit);
  const expected = bankersRound(preRoundExpected);
  const shield = input.targetShield ?? 0;
  const expSplit = computeShieldSplit(expected, shield);
  const critSplit = computeShieldSplit(crit, shield);

  return {
    track: 'normal',
    verificationStatus: 'verified',
    nonCrit,
    crit,
    expected,
    preRoundNonCrit,
    preRoundCrit,
    preRoundExpected,
    shieldDamageExpected: expSplit.shieldDamage,
    hpDamageExpected: expSplit.hpDamage,
    shieldDamageCrit: critSplit.shieldDamage,
    hpDamageCrit: critSplit.hpDamage,
    poiseDamage: 0,
    breakdown: {
      baseAttrId: input.baseAttrId ?? ATTR_ID.ATK,
      baseAttrValue: baseAttrVal,
      skillMult,
      flatDmg,
      baseDmg,
      worldConflictMult,
      atkLevelBase,
      targetDef3: f32(input.targetDef3),
      effectiveDef: effDef,
      defZone,
      elemWeight,
      attackerElemDmg3: f32(input.attackerElemDmg3),
      targetElemRes3: f32(input.targetElemRes3),
      elemZone,
      attackerGenDmg3: f32(input.attackerGenDmg3),
      targetGenDmgRed3: f32(input.targetGenDmgRed3),
      genZone,
      masteryZone: masteryNormalZone,
      partMult,
      effectiveCritRate: netCR,
      effectiveCritDmg: effCD,
      critZoneNonCrit,
      critZoneCrit,
      critZoneExpected,
      lvSuppress,
      counterCoeff,
      counterZone,
      preClampFloorApplied: preClampApplied,
      specialIndepMult,
      baseBreakZone,
      nonOdBreakZone,
    },
  };
}

/**
 * Track 2 Kernel: Overdrive Burst / Fire 6-Tick Burn / Light 5s Periodic Damage.
 * Key differences from Track 1:
 *   - Overdrive Crit (fixed 2.0x, rate attr 231) sits IMMEDIATELY after defZone
 *   - Uses max(1.0, 1 + overdrive3 / 100)
 *   - Skips partMult and nonOdBreakZone
 */
export function computeTrack2Damage(input: TrackKernelInput): DamageResult {
  const baseAttrVal = f32(input.baseAttrValue ?? 0);
  const skillMult = f32(input.skillMult ?? 1);
  const flatDmg = f32(input.flatDmg ?? 0);
  const baseDmg =
    input.baseDmgOverride !== undefined
      ? f32(input.baseDmgOverride)
      : f32Add(f32Mul(baseAttrVal, skillMult), flatDmg);

  const worldConflictMult = f32(input.worldConflictMult ?? 1.0);
  const atkLevelBase = f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, input.attackerLevel));
  const effDef = Math.max(
    0,
    f32Mul(f32Sub(input.targetDef3, input.attackerFlatPen3), f32Sub(1.0, input.attackerPctPen3)),
  );
  const defZone = f32Div(atkLevelBase, f32Add(atkLevelBase, effDef));

  const canCrit = input.canCrit !== false;
  const effOdCR = canCrit ? clamp(input.attackerOdCritRate3, 0, 1) : 0;
  const critZoneNonCrit = 1.0;
  const critZoneCrit = canCrit ? OVERDRIVE_CRIT_MULT : 1.0;
  const critZoneExpected = canCrit ? f32Add(1.0, effOdCR) : 1.0;

  const elemWeight = f32(input.elemWeight ?? 1.0);
  const elemDiff = f32Sub(
    f32Mul(elemWeight, input.attackerElemDmg3),
    f32Mul(elemWeight, input.targetElemRes3),
  );
  const elemZone = Math.max(0, f32Add(1.0, elemDiff));

  const genZone = Math.max(0, f32Add(1.0, f32Sub(input.attackerGenDmg3, input.targetGenDmgRed3)));
  const masteryOdZone = Math.max(
    1.0,
    f32Add(1.0, f32Div(input.attackerOverdrive3, OVERDRIVE_MASTERY_DIVISOR)),
  );

  const lvSuppress = computeLevelSuppression(
    input.attackerLevel,
    input.targetLevel,
    input.isPlayerToMonster ?? true,
    input.stageExemptsLvPressure ?? false,
    input.targetHasLvPressure ?? true,
    input.mode ?? 'standard',
  );
  const { counterCoeff, counterZone } = computeCounterZone(
    input.attackerElement,
    input.targetElements,
    input.mode ?? 'standard',
    input.attackerCounterDmg3 ?? 0,
    input.targetCounteredVuln3 ?? 0,
    input.isPlayerToMonster ?? true,
  );
  const specialIndepMult = input.skipSpecialIndepMult ? 1.0 : f32(input.specialIndepMult ?? 1.0);
  const baseBreakZone = input.targetBroken
    ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, input.targetExtraBaseBreakVuln3 ?? 0))
    : 1.0;

  let baseAcc = f32(Math.max(1.0, baseDmg));
  baseAcc = f32Mul(baseAcc, worldConflictMult);
  baseAcc = f32Mul(baseAcc, defZone);

  let preClampApplied = false;
  const finishTail = (odCritFactor: number): number => {
    let acc = f32Mul(baseAcc, odCritFactor);
    acc = f32Mul(acc, elemZone);
    acc = f32Mul(acc, genZone);
    acc = f32Mul(acc, masteryOdZone);
    acc = f32Mul(acc, lvSuppress);
    acc = f32Mul(acc, counterZone);
    if (acc < 1.0) {
      acc = 1.0;
      preClampApplied = true;
    }
    acc = f32Mul(acc, specialIndepMult);
    acc = f32Mul(acc, baseBreakZone);
    return acc;
  };

  const preRoundNonCrit = finishTail(critZoneNonCrit);
  const preRoundCrit = finishTail(critZoneCrit);
  const preRoundExpected = finishTail(critZoneExpected);

  const nonCrit = bankersRound(preRoundNonCrit);
  const crit = bankersRound(preRoundCrit);
  const expected = bankersRound(preRoundExpected);
  const shield = input.targetShield ?? 0;
  const expSplit = computeShieldSplit(expected, shield);
  const critSplit = computeShieldSplit(crit, shield);

  return {
    track: 'overdrive',
    verificationStatus: 'verified',
    nonCrit,
    crit,
    expected,
    preRoundNonCrit,
    preRoundCrit,
    preRoundExpected,
    shieldDamageExpected: expSplit.shieldDamage,
    hpDamageExpected: expSplit.hpDamage,
    shieldDamageCrit: critSplit.shieldDamage,
    hpDamageCrit: critSplit.hpDamage,
    poiseDamage: 0,
    breakdown: {
      baseAttrId: input.baseAttrId ?? ATTR_ID.ATK,
      baseAttrValue: baseAttrVal,
      skillMult,
      flatDmg,
      baseDmg,
      worldConflictMult,
      atkLevelBase,
      targetDef3: f32(input.targetDef3),
      effectiveDef: effDef,
      defZone,
      elemWeight,
      attackerElemDmg3: f32(input.attackerElemDmg3),
      targetElemRes3: f32(input.targetElemRes3),
      elemZone,
      attackerGenDmg3: f32(input.attackerGenDmg3),
      targetGenDmgRed3: f32(input.targetGenDmgRed3),
      genZone,
      masteryZone: masteryOdZone,
      partMult: 1.0,
      effectiveCritRate: effOdCR,
      effectiveCritDmg: OVERDRIVE_CRIT_MULT,
      critZoneNonCrit,
      critZoneCrit,
      critZoneExpected,
      lvSuppress,
      counterCoeff,
      counterZone,
      preClampFloorApplied: preClampApplied,
      specialIndepMult,
      baseBreakZone,
      nonOdBreakZone: 1.0,
    },
  };
}

/**
 * Track 3 Kernel: True Damage & Light Overdrive Followup.
 * Bypasses defense, elem, gen, crit, level suppression, counter.
 * Keeps conflict * partMult * (1 + overdrive3/4000) * specialIndep * dual break vuln.
 * Consumes shield first; only overflow hits HP.
 */
export function computeTrack3Damage(input: TrackKernelInput): DamageResult {
  const baseAttrVal = f32(input.baseAttrValue ?? 0);
  const skillMult = f32(input.skillMult ?? 1);
  const flatDmg = f32(input.flatDmg ?? 0);
  const baseDmg =
    input.baseDmgOverride !== undefined
      ? f32(input.baseDmgOverride)
      : f32Add(f32Mul(baseAttrVal, skillMult), flatDmg);

  const worldConflictMult = f32(input.worldConflictMult ?? 1.0);
  const partMult = f32(input.partMult ?? 1.0);
  const masteryNormalZone = f32Add(1.0, f32Div(input.attackerOverdrive3, NORMAL_MASTERY_DIVISOR));
  const specialIndepMult = input.skipSpecialIndepMult ? 1.0 : f32(input.specialIndepMult ?? 1.0);
  const baseBreakZone = input.targetBroken
    ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, input.targetExtraBaseBreakVuln3 ?? 0))
    : 1.0;
  const nonOdBreakZone = input.targetBroken
    ? f32Add(1.0, input.targetNonOdBreakVuln3 ?? 0)
    : 1.0;

  let acc = f32(Math.max(1.0, baseDmg));
  acc = f32Mul(acc, worldConflictMult);
  acc = f32Mul(acc, partMult);
  acc = f32Mul(acc, masteryNormalZone);
  acc = f32Mul(acc, specialIndepMult);
  acc = f32Mul(f32Mul(acc, baseBreakZone), nonOdBreakZone);

  const final = bankersRound(acc);
  const split = computeShieldSplit(final, input.targetShield ?? 0);

  return {
    track: 'true',
    verificationStatus: 'verified',
    nonCrit: final,
    crit: final,
    expected: final,
    preRoundNonCrit: acc,
    preRoundCrit: acc,
    preRoundExpected: acc,
    shieldDamageExpected: split.shieldDamage,
    hpDamageExpected: split.hpDamage,
    shieldDamageCrit: split.shieldDamage,
    hpDamageCrit: split.hpDamage,
    poiseDamage: 0,
    breakdown: {
      baseAttrId: input.baseAttrId ?? ATTR_ID.ATK,
      baseAttrValue: baseAttrVal,
      skillMult,
      flatDmg,
      baseDmg,
      worldConflictMult,
      atkLevelBase: f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, input.attackerLevel)),
      targetDef3: 0,
      effectiveDef: 0,
      defZone: 1.0,
      elemWeight: 0,
      attackerElemDmg3: 0,
      targetElemRes3: 0,
      elemZone: 1.0,
      attackerGenDmg3: 0,
      targetGenDmgRed3: 0,
      genZone: 1.0,
      masteryZone: masteryNormalZone,
      partMult,
      effectiveCritRate: 0,
      effectiveCritDmg: 1.0,
      critZoneNonCrit: 1.0,
      critZoneCrit: 1.0,
      critZoneExpected: 1.0,
      lvSuppress: 1.0,
      counterCoeff: 0,
      counterZone: 1.0,
      preClampFloorApplied: false,
      specialIndepMult,
      baseBreakZone,
      nonOdBreakZone,
    },
  };
}

/**
 * Normal Poise Break conversion formula (formulas-spec.md §5.1).
 */
export function computePoiseBreak(params: {
  skillBreakMult: number;
  attackerBreakValue3: number;
  attackerCategoryBreakEff3?: number;
  targetGenericBreakRecvEff3?: number;
  targetElemBreakRecvEff3?: number;
  attackerLevel: number;
  targetLevel: number;
  isPlayerToMonster?: boolean;
  stageExemptsLvPressure?: boolean;
  targetHasLvPressure?: boolean;
  targetBroken?: boolean;
  isTrueDamage?: boolean;
  worldConflictMult?: number;
  singleBreakMin?: number;
  singleBreakMax?: number;
}): { rawFloat32: number; poiseDamage: number } {
  if (params.targetBroken || params.isTrueDamage || (params.worldConflictMult ?? 1.0) < 1.0) {
    return { rawFloat32: 0, poiseDamage: 0 };
  }
  const lvSup = computeLevelSuppression(
    params.attackerLevel,
    params.targetLevel,
    params.isPlayerToMonster ?? true,
    params.stageExemptsLvPressure ?? false,
    params.targetHasLvPressure ?? true,
    'standard',
  );
  let raw = f32Mul(f32(params.skillBreakMult), f32(params.attackerBreakValue3));
  raw = f32Mul(raw, f32(params.attackerCategoryBreakEff3 ?? 1.0));
  raw = f32Mul(raw, f32(params.targetGenericBreakRecvEff3 ?? 1.0));
  raw = f32Mul(raw, f32(params.targetElemBreakRecvEff3 ?? 1.0));
  raw = f32Mul(raw, lvSup);

  let clamped = raw;
  if ((params.singleBreakMin ?? 0) > 0) {
    clamped = Math.max(f32(params.singleBreakMin!), clamped);
  }
  if ((params.singleBreakMax ?? 0) > 0) {
    clamped = Math.min(f32(params.singleBreakMax!), clamped);
  }
  return { rawFloat32: clamped, poiseDamage: bankersRound(clamped) };
}

/**
 * Counter Parry pure poise break pipeline (formulas-spec.md §5.2).
 * Completely exempt from level suppression (0.96^dLv never applies).
 */
export function computeCounterParryBreak(params: {
  heroId?: string;
  professionCounterRatio?: number;
  targetMaxPoise: number;
  counterBreakMult?: number;
  targetGenericBreakRecvEff3?: number;
  targetNoElemBreakRecvEff3?: number;
  singleBreakMin?: number;
  singleBreakMax?: number;
}): { rawFloat32: number; poiseDamage: number } {
  const ratio =
    params.professionCounterRatio ??
    (params.heroId && HERO_COUNTER_PARRY_10_PCT.has(params.heroId) ? 0.1 : 0.07);
  const base = Math.max(1.0, f32Mul(f32(params.targetMaxPoise), f32(ratio)));
  let raw = f32Mul(f32(params.counterBreakMult ?? 1.0), base);
  raw = f32Mul(raw, f32(params.targetGenericBreakRecvEff3 ?? 1.0));
  raw = f32Mul(raw, f32(params.targetNoElemBreakRecvEff3 ?? 1.0));

  let clamped = raw;
  if ((params.singleBreakMin ?? 0) > 0) clamped = Math.max(f32(params.singleBreakMin!), clamped);
  if ((params.singleBreakMax ?? 0) > 0) clamped = Math.min(f32(params.singleBreakMax!), clamped);
  return { rawFloat32: clamped, poiseDamage: bankersRound(clamped) };
}

/**
 * Co-op Star Resonance finisher (2P 裂界轰鸣 / 3P 星辉裁决) per formulas-spec.md §5.3.
 */
export function computeCoopStarResonance(params: {
  players: 2 | 3;
  serverAccumulatedBaseDmg: number;
  lastResponderLevel: number;
  fireDmgBonus3: number;
  genDmgBonus3: number;
  overdrive3: number;
  critRate3?: number;
  critDmg3?: number;
  isCrit?: boolean;
  targetLevel: number;
  targetDef3: number;
  targetFireRes3?: number;
  targetGenDmgRed3?: number;
  targetElements?: ElementName[];
  targetBroken?: boolean;
  targetExtraBaseBreakVuln3?: number;
  targetNonOdBreakVuln3?: number;
  stageExemptsLvPressure?: boolean;
  targetHasLvPressure?: boolean;
}): {
  lightPerHitDamage: number;
  finisherDamage: number;
  totalDamage: number;
  lightHits: number;
  heroEnergy: number;
  petEnergy: number;
} {
  const lightHits = params.players === 2 ? 9 : 8;
  const totalHits = lightHits + 1;
  const lightCoeff = params.players === 2 ? f32(0.027775) : f32(0.0416625);
  const finisherCoeff = params.players === 2 ? f32(0.25) : f32(0.3333);

  const runHit = (baseDmg: number) =>
    computeTrack1Damage({
      baseDmgOverride: baseDmg,
      attackerLevel: params.lastResponderLevel,
      attackerElement: '火',
      attackerOverdrive3: params.overdrive3,
      attackerElemDmg3: params.fireDmgBonus3,
      attackerGenDmg3: params.genDmgBonus3,
      attackerCritRate3: params.isCrit ? 1.0 : (params.critRate3 ?? 1.0),
      attackerCritDmg3: params.critDmg3 ?? 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: params.targetLevel,
      targetElements: params.targetElements ?? [],
      targetDef3: params.targetDef3,
      targetElemRes3: params.targetFireRes3 ?? 0,
      targetGenDmgRed3: params.targetGenDmgRed3 ?? 0,
      targetBroken: params.targetBroken ?? true,
      targetExtraBaseBreakVuln3: params.targetExtraBaseBreakVuln3 ?? 0,
      targetNonOdBreakVuln3: params.targetNonOdBreakVuln3 ?? 0,
      stageExemptsLvPressure: params.stageExemptsLvPressure ?? true,
      targetHasLvPressure: params.targetHasLvPressure ?? false,
      canCrit: params.isCrit !== false,
    });

  const lightRes = runHit(f32Mul(params.serverAccumulatedBaseDmg, lightCoeff));
  const finRes = runHit(f32Mul(params.serverAccumulatedBaseDmg, finisherCoeff));
  const lightVal = params.isCrit === false ? lightRes.nonCrit : lightRes.crit;
  const finVal = params.isCrit === false ? finRes.nonCrit : finRes.crit;
  const coopCfg = (getOverrides().skillOverrides.coopAndCounterMechanics as {
    coopStarResonance: {
      twoPlayerFinisher: { heroEnergyPerHit: number; petEnergyPerHit: number };
      threePlayerFinisher: { heroEnergyPerHit: number; petEnergyPerHit: number };
    };
  }).coopStarResonance;
  const energySpec = params.players === 2 ? coopCfg.twoPlayerFinisher : coopCfg.threePlayerFinisher;
  return {
    lightPerHitDamage: lightVal,
    finisherDamage: finVal,
    totalDamage: lightVal * lightHits + finVal,
    lightHits,
    heroEnergy: Number((totalHits * energySpec.heroEnergyPerHit).toFixed(4)),
    petEnergy: Number((totalHits * energySpec.petEnergyPerHit).toFixed(4)),
  };
}

/**
 * Healing, Lifesteal, and Thorns formulas (formulas-spec.md §4.4).
 */
export function computeHealAmount(params: {
  baseHeal: number;
  casterHealBonus3?: number;
  targetRecvHealBonus3?: number;
  specialIndepMult?: number;
  isSystemForcedHeal?: boolean;
}): number {
  const healFactor = params.isSystemForcedHeal
    ? 1.0
    : Math.max(0, f32Add(1.0, f32Add(params.casterHealBonus3 ?? 0, params.targetRecvHealBonus3 ?? 0)));
  const acc = f32Mul(
    f32Mul(f32(Math.max(1.0, params.baseHeal)), healFactor),
    f32(params.specialIndepMult ?? 1.0),
  );
  return bankersRound(acc);
}

export function computeLifestealHeal(lifestealRate3: number, outputDamage: number): number {
  return truncToZero(Math.max(1.0, f32Mul(f32(lifestealRate3), f32(outputDamage))));
}

export function computeThornsDamage(
  attackerGenDmgRed3: number,
  targetReflectRate3: number,
  outputDamage: number,
): number {
  const raw = f32Mul(
    f32Mul(f32Mul(f32Sub(1.0, attackerGenDmgRed3), THORNS_SCALE_FACTOR), f32(targetReflectRate3)),
    f32(outputDamage),
  );
  return truncToZero(Math.max(1.0, raw));
}

/**
 * Split Boss total HP across multi-bar phases by weight with remainder absorbed into final segment
 * (formulas/PDF §7.7.3 & §7.8 ex3).
 */
export function splitBossHpSegments(totalHp: number, weights: readonly number[]): number[] {
  if (weights.length === 0) return [Math.trunc(totalHp)];
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  if (totalWeight <= 0) return weights.map(() => 0);
  const segments: number[] = [];
  let remaining = Math.trunc(totalHp);
  for (let i = 0; i < weights.length; i++) {
    if (i === weights.length - 1) {
      segments.push(remaining);
    } else {
      const seg = Math.floor((Math.trunc(totalHp) * weights[i]) / totalWeight);
      segments.push(seg);
      remaining -= seg;
    }
  }
  return segments;
}

/**
 * Pet Duel (arena) defender energy gained on hit (PDF §8.5 ex2):
 * min(60, ((933 * preTaxCritBaseDmg + 1000 * postTaxIntDmg) / (50000 * targetLv + 1000000)) * (1 + energyRegen3))
 */
export function computeArenaDefenderHitEnergy(params: {
  preTaxBaseCritDmg: number;
  postTaxIntDamage: number;
  targetLevel: number;
  targetEnergyRegenBonus3?: number;
}): number {
  const num = f32Add(
    f32Mul(933, params.preTaxBaseCritDmg),
    f32Mul(1000, params.postTaxIntDamage),
  );
  const den = f32Add(f32Mul(50000, params.targetLevel), 1000000);
  const baseEnergy = f32Div(num, den);
  const boosted = f32Mul(baseEnergy, f32Add(1.0, params.targetEnergyRegenBonus3 ?? 0));
  return Math.min(60, boosted);
}

export interface ResolvedEnemySnapshot {
  level: number;
  elements: ElementName[];
  baseDef: number;
  maxPoise: number;
  critRate: number;
  critDamage: number;
  isBroken: boolean;
  levelSuppressionEnabled: boolean;
  stageExemptsLvPressure: boolean;
  partMultiplier: number;
  worldConflictModifier: number;
  shield: number;
  genericDmgRedOverride: number;
  critResOverride: number;
  critDmgRedOverride: number;
  baseBreakVulnBonus: number;
  nonOdBreakVuln: number;
  genericBreakRecvEffOverride: number;
  elemBreakRecvEffOverrides: Partial<Record<ElementName, number>>;
  elementResOverrides: Partial<Record<ElementName, number>>;
}

export function resolveEnemySnapshot(enemy: EnemyConfig): ResolvedEnemySnapshot {
  const enemyData = enemy.enemyId ? getEnemy(enemy.enemyId) : undefined;
  const lvStat = enemy.enemyId ? getEnemyStatsAtLevel(enemy.enemyId, enemy.level) : undefined;
  const baseDef = enemy.defOverride ?? lvStat?.defense ?? f32Mul(DEF_BASE_CONST + DEF_LEVEL_COEFF * enemy.level, 1.0);
  const elements: ElementName[] =
    enemy.elementsOverride ??
    ((enemyData?.elementNames as ElementName[] | undefined) ?? []);
  const maxPoise = enemy.maxPoiseOverride ?? lvStat?.weaknessPoint ?? 10000;

  return {
    level: enemy.level,
    elements,
    baseDef,
    maxPoise,
    critRate: enemyData ? bpsToRatio(enemyData.critRate * 100) : 0,
    critDamage: enemyData ? enemyData.critDamage / 100 : DEFAULT_BASE_CRIT_DMG,
    isBroken: enemy.isBroken,
    levelSuppressionEnabled: enemy.levelSuppressionEnabled,
    stageExemptsLvPressure: enemy.stageExemptsLvPressure ?? false,
    partMultiplier: enemy.partMultiplier ?? 1.0,
    worldConflictModifier: enemy.worldConflictModifier ?? 1.0,
    shield: enemy.shield ?? 0,
    genericDmgRedOverride: enemy.genericDmgRedOverride ?? 0,
    critResOverride: enemy.critResOverride ?? 0,
    critDmgRedOverride: enemy.critDmgRedOverride ?? 0,
    baseBreakVulnBonus: enemy.baseBreakVulnBonus ?? 0,
    nonOdBreakVuln: enemy.nonOdBreakVuln ?? 0,
    genericBreakRecvEffOverride: enemy.genericBreakRecvEffOverride ?? 1.0,
    elemBreakRecvEffOverrides: enemy.elemBreakRecvEffOverrides ?? {},
    elementResOverrides: enemy.elementResOverrides ?? {},
  };
}

function getGeneralDmgBonus3(
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  actionTags: readonly string[],
  ctx?: ModifierMatchContext,
): number {
  let gen = resolveStage3Attribute(ATTR_ID.GEN_DMG_BONUS, stage2[ATTR_ID.GEN_DMG_BONUS] ?? 0, pool, actionTags, false, ctx);
  if (actionTags.includes('普攻')) {
    gen = f32Add(gen, resolveStage3Attribute(ATTR_ID.NORMAL_DMG_BONUS, stage2[ATTR_ID.NORMAL_DMG_BONUS] ?? 0, pool, actionTags, false, ctx));
  }
  if (actionTags.includes('重击')) {
    gen = f32Add(gen, resolveStage3Attribute(ATTR_ID.HEAVY_DMG_BONUS, stage2[ATTR_ID.HEAVY_DMG_BONUS] ?? 0, pool, actionTags, false, ctx));
  }
  if (actionTags.includes('星鸣技')) {
    gen = f32Add(gen, resolveStage3Attribute(ATTR_ID.SKILL_DMG_BONUS, stage2[ATTR_ID.SKILL_DMG_BONUS] ?? 0, pool, actionTags, false, ctx));
  }
  if (actionTags.includes('下落攻击')) {
    gen = f32Add(gen, resolveStage3Attribute(ATTR_ID.PLUNGE_DMG_BONUS, stage2[ATTR_ID.PLUNGE_DMG_BONUS] ?? 0, pool, actionTags, false, ctx));
  }
  if (actionTags.includes('星决技')) {
    gen = f32Add(gen, resolveStage3Attribute(ATTR_ID.ULT_DMG_BONUS, stage2[ATTR_ID.ULT_DMG_BONUS] ?? 0, pool, actionTags, false, ctx));
  }
  return gen;
}

function getBasisAttrId(basis: string): string {
  if (basis === 'MAXHP' || basis === 'HP') return ATTR_ID.HP;
  if (basis === 'DEF') return ATTR_ID.DEF;
  return ATTR_ID.ATK;
}

/**
 * Evaluate a single ComboEntry (hero skill, companion pet skill, or special overdrive/coop/parry action)
 * against a resolved team and enemy environment.
 */
export function evaluateComboEntryDamage(
  entry: ComboEntry,
  teamConfig: TeamConfig,
  teamRes: TeamResolutionResult,
  enemy: EnemyConfig,
): DamageResult {
  const role: TeamMemberRole = entry.memberRole ?? 'mainDps';
  const heroCfg =
    role === 'mainDps'
      ? teamConfig.mainDps
      : role === 'teammate1'
        ? teamConfig.teammate1
        : teamConfig.teammate2;
  const heroSnap = teamRes.heroes[role];
  const petSnap = teamRes.pets[role];
  const enemySnap = resolveEnemySnapshot(enemy);
  const enemyPool = teamRes.enemyPool;

  if (!heroCfg || !heroSnap) {
    throw new Error(`[engine] Team member ${role} is not configured.`);
  }

  // Handle special overdrive / mark / coop / parry actions
  if (entry.specialAction) {
    return evaluateSpecialComboAction(entry, heroCfg, heroSnap.stage2, teamRes.heroPools[role], enemySnap, enemyPool);
  }

  if (entry.actor === 'pet') {
    const petCfg = heroCfg.pet;
    if (!petCfg || !petSnap) {
      throw new Error(`[engine] Companion pet for ${role} is not configured.`);
    }
    return evaluatePetSkillAction(entry, petCfg.petId, petCfg.level, petCfg.mode, petSnap.stage2, teamRes.petPools[role], enemySnap, enemyPool);
  }

  const baseRes = evaluateHeroSkillAction(
    entry,
    heroCfg,
    teamConfig,
    heroSnap.stage2,
    teamRes.heroPools[role],
    enemySnap,
    enemyPool,
  );

  if (!entry.includeTriggeredOverdrive) {
    return baseRes;
  }

  const plan = resolveComboEntryOverdrivePlan(heroCfg.heroId, entry, heroCfg.constellation);
  if (plan.length === 0) {
    return baseRes;
  }

  const triggeredOverdrive: SkillSegmentOverdriveEval[] = [];
  let addNonCrit = 0;
  let addCrit = 0;
  let addExpected = 0;
  let addPreNonCrit = 0;
  let addPreCrit = 0;
  let addPreExpected = 0;

  for (const item of plan) {
    const evalItem = evaluateTriggeredOverdriveItem(
      item.element,
      item.stacks,
      item.count,
      item.includeFollowup,
      entry,
      heroCfg,
      heroSnap.stage2,
      teamRes.heroPools[role],
      enemySnap,
      enemyPool,
    );
    triggeredOverdrive.push(evalItem);
    addNonCrit += evalItem.totalNonCrit;
    addCrit += evalItem.totalCrit;
    addExpected += evalItem.totalExpected;
    addPreNonCrit += evalItem.totalPreRoundNonCrit;
    addPreCrit += evalItem.totalPreRoundCrit;
    addPreExpected += evalItem.totalPreRoundExpected;
  }

  const finalNonCrit = baseRes.nonCrit + addNonCrit;
  const finalCrit = baseRes.crit + addCrit;
  const finalExpected = baseRes.expected + addExpected;
  const expSplit = computeShieldSplit(finalExpected, enemySnap.shield);
  const critSplit = computeShieldSplit(finalCrit, enemySnap.shield);

  return {
    ...baseRes,
    nonCrit: finalNonCrit,
    crit: finalCrit,
    expected: finalExpected,
    preRoundNonCrit: baseRes.preRoundNonCrit + addPreNonCrit,
    preRoundCrit: baseRes.preRoundCrit + addPreCrit,
    preRoundExpected: baseRes.preRoundExpected + addPreExpected,
    shieldDamageExpected: expSplit.shieldDamage,
    hpDamageExpected: expSplit.hpDamage,
    shieldDamageCrit: critSplit.shieldDamage,
    hpDamageCrit: critSplit.hpDamage,
    triggeredOverdrive,
  };
}

/**
 * Evaluate a single triggered overdrive burst (plus optional Fire burn or Light true follow-up).
 */
export function evaluateTriggeredOverdriveItem(
  element: ElementName,
  stacks: number,
  triggerCount: number,
  includeFollowup: boolean,
  baseEntry: ComboEntry,
  heroCfg: TeamConfig['mainDps'],
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  enemySnap: ResolvedEnemySnapshot,
  enemyPool: ScopedStage3Pool,
): SkillSegmentOverdriveEval {
  const cleanStacks = Math.max(1, Math.min(5, Math.trunc(stacks)));
  const cleanCount = Math.max(1, Math.trunc(triggerCount));
  const odBaseEntry: ComboEntry = {
    id: `${baseEntry.id}-od-${element}`,
    actor: 'hero',
    memberRole: baseEntry.memberRole ?? 'mainDps',
    skillId: baseEntry.skillId,
    skillLevel: baseEntry.skillLevel,
    count: 1,
    specialAction: 'overdriveBurst',
    specialElement: element,
    specialStacks: cleanStacks,
  };
  const burstResult = evaluateSpecialComboAction(
    odBaseEntry,
    heroCfg,
    stage2,
    pool,
    enemySnap,
    enemyPool,
  );

  let followupResult: DamageResult | undefined;
  let followupKind: 'fireOverdriveBurn' | 'lightOverdriveTrue' | undefined;
  if (includeFollowup && element === '火') {
    followupKind = 'fireOverdriveBurn';
    followupResult = evaluateSpecialComboAction(
      { ...odBaseEntry, specialAction: 'fireOverdriveBurn' },
      heroCfg,
      stage2,
      pool,
      enemySnap,
      enemyPool,
    );
  } else if (includeFollowup && element === '光') {
    followupKind = 'lightOverdriveTrue';
    followupResult = evaluateSpecialComboAction(
      { ...odBaseEntry, specialAction: 'lightOverdriveTrue' },
      heroCfg,
      stage2,
      pool,
      enemySnap,
      enemyPool,
    );
  }

  const singleNonCrit = burstResult.nonCrit + (followupResult?.nonCrit ?? 0);
  const singleCrit = burstResult.crit + (followupResult?.crit ?? 0);
  const singleExpected = burstResult.expected + (followupResult?.expected ?? 0);
  const singlePreNonCrit = burstResult.preRoundNonCrit + (followupResult?.preRoundNonCrit ?? 0);
  const singlePreCrit = burstResult.preRoundCrit + (followupResult?.preRoundCrit ?? 0);
  const singlePreExpected = burstResult.preRoundExpected + (followupResult?.preRoundExpected ?? 0);

  return {
    element,
    stacks: cleanStacks,
    triggerCount: cleanCount,
    burstResult,
    followupResult,
    followupKind,
    totalNonCrit: singleNonCrit * cleanCount,
    totalCrit: singleCrit * cleanCount,
    totalExpected: singleExpected * cleanCount,
    totalPreRoundNonCrit: singlePreNonCrit * cleanCount,
    totalPreRoundCrit: singlePreCrit * cleanCount,
    totalPreRoundExpected: singlePreExpected * cleanCount,
  };
}

function resolveEnemyStage3ForHit(
  element: ElementName,
  actionTags: readonly string[],
  enemySnap: ResolvedEnemySnapshot,
  enemyPool: ScopedStage3Pool,
  ctx?: ModifierMatchContext,
) {
  const def3 = resolveStage3Attribute(ATTR_ID.DEF, enemySnap.baseDef, enemyPool, actionTags, false, ctx);
  const resAttrId = ELEMENT_TO_RES_ATTR[element];
  const elemRes3 = resolveStage3Attribute(
    resAttrId,
    enemySnap.elementResOverrides[element] ?? 0,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  const genDmgRed3 = resolveStage3Attribute(
    ATTR_ID.GEN_DMG_RED,
    enemySnap.genericDmgRedOverride,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  const critRed3 = resolveStage3Attribute(ATTR_ID.CRIT_RED, enemySnap.critResOverride, enemyPool, actionTags, false, ctx);
  const critDmgRed3 = resolveStage3Attribute(ATTR_ID.CRIT_DMG_RED, enemySnap.critDmgRedOverride, enemyPool, actionTags, false, ctx);
  const extraBaseBreakVuln3 = resolveStage3Attribute(
    ATTR_ID.BREAK_VULN_BASE,
    enemySnap.baseBreakVulnBonus,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  const nonOdBreakVuln3 = resolveStage3Attribute(
    ATTR_ID.NON_OD_BREAK_VULN,
    enemySnap.nonOdBreakVuln,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  const genericBreakRecvEff3 = resolveStage3Attribute(
    ATTR_ID.RECV_BREAK_EFF,
    enemySnap.genericBreakRecvEffOverride,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  const elemBreakAttr = ELEMENT_TO_WEAKNESS_BREAK_ATTR[element];
  const elemBreakRecvEff3 = resolveStage3Attribute(
    elemBreakAttr,
    enemySnap.elemBreakRecvEffOverrides[element] ?? 1.0,
    enemyPool,
    actionTags,
    false,
    ctx,
  );
  return {
    def3,
    elemRes3,
    genDmgRed3,
    critRed3,
    critDmgRed3,
    extraBaseBreakVuln3,
    nonOdBreakVuln3,
    genericBreakRecvEff3,
    elemBreakRecvEff3,
  };
}

function evaluateSpecialComboAction(
  entry: ComboEntry,
  heroCfg: TeamConfig['mainDps'],
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  enemySnap: ResolvedEnemySnapshot,
  enemyPool: ScopedStage3Pool,
): DamageResult {
  const element: ElementName = entry.specialElement ?? '火';
  const stacks = Math.max(1, Math.min(5, entry.specialStacks ?? 5));

  if (entry.specialAction === 'counterParry') {
    const enemyRes = resolveEnemyStage3ForHit('无', ['反制'], enemySnap, enemyPool);
    const { poiseDamage } = computeCounterParryBreak({
      heroId: heroCfg.heroId,
      targetMaxPoise: enemySnap.maxPoise,
      targetGenericBreakRecvEff3: enemyRes.genericBreakRecvEff3,
      targetNoElemBreakRecvEff3: enemyRes.elemBreakRecvEff3,
    });
    return {
      track: 'counter-break',
      verificationStatus: 'verified',
      nonCrit: 0,
      crit: 0,
      expected: 0,
      preRoundNonCrit: 0,
      preRoundCrit: 0,
      preRoundExpected: 0,
      shieldDamageExpected: 0,
      hpDamageExpected: 0,
      shieldDamageCrit: 0,
      hpDamageCrit: 0,
      poiseDamage,
      breakdown: {
        baseAttrId: ATTR_ID.ATK,
        baseAttrValue: 0,
        skillMult: 0,
        flatDmg: 0,
        baseDmg: 0,
        worldConflictMult: 1,
        atkLevelBase: 0,
        targetDef3: 0,
        effectiveDef: 0,
        defZone: 1,
        elemWeight: 0,
        attackerElemDmg3: 0,
        targetElemRes3: 0,
        elemZone: 1,
        attackerGenDmg3: 0,
        targetGenDmgRed3: 0,
        genZone: 1,
        masteryZone: 1,
        partMult: 1,
        effectiveCritRate: 0,
        effectiveCritDmg: 1,
        critZoneNonCrit: 1,
        critZoneCrit: 1,
        critZoneExpected: 1,
        lvSuppress: 1,
        counterCoeff: 0,
        counterZone: 1,
        preClampFloorApplied: false,
        specialIndepMult: 1,
        baseBreakZone: 1,
        nonOdBreakZone: 1,
      },
    };
  }

  if (entry.specialAction === 'coop2p' || entry.specialAction === 'coop3p') {
    const players: 2 | 3 = entry.specialAction === 'coop2p' ? 2 : 3;
    const actionTags = entry.actionTagsOverride ?? ['常规伤害', '火'];
    const od3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE, stage2[ATTR_ID.OVERDRIVE] ?? 0, pool, actionTags);
    const fireDmg3 = resolveStage3Attribute(
      ATTR_ID.ELEM_DMG_FIRE,
      stage2[ATTR_ID.ELEM_DMG_FIRE] ?? 0,
      pool,
      actionTags,
    );
    const genDmg3 = getGeneralDmgBonus3(stage2, pool, actionTags);
    const cr3 = resolveStage3Attribute(
      ATTR_ID.CRIT_RATE,
      stage2[ATTR_ID.CRIT_RATE] ?? DEFAULT_BASE_CRIT_RATE,
      pool,
      actionTags,
    );
    const cd3 = resolveStage3Attribute(
      ATTR_ID.CRIT_DMG,
      stage2[ATTR_ID.CRIT_DMG] ?? DEFAULT_BASE_CRIT_DMG,
      pool,
      actionTags,
    );
    const e3 = resolveEnemyStage3ForHit('火', actionTags, enemySnap, enemyPool);
    const baseAccum = entry.customMult ?? 100000;
    const coopArgs = {
      players,
      serverAccumulatedBaseDmg: baseAccum,
      lastResponderLevel: heroCfg.level,
      fireDmgBonus3: fireDmg3,
      genDmgBonus3: genDmg3,
      overdrive3: od3,
      critRate3: cr3,
      critDmg3: cd3,
      targetLevel: enemySnap.level,
      targetDef3: e3.def3,
      targetFireRes3: e3.elemRes3,
      targetGenDmgRed3: e3.genDmgRed3,
      targetElements: enemySnap.elements,
      targetBroken: enemySnap.isBroken,
      targetExtraBaseBreakVuln3: e3.extraBaseBreakVuln3,
      targetNonOdBreakVuln3: e3.nonOdBreakVuln3,
      stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
      targetHasLvPressure: enemySnap.levelSuppressionEnabled,
    };
    const nonCritCoop = computeCoopStarResonance({ ...coopArgs, isCrit: false });
    const critCoop = computeCoopStarResonance({ ...coopArgs, isCrit: true });
    const netCR = entry.canCrit === false ? 0 : clamp(f32Sub(cr3, e3.critRed3), 0, 1);
    const expectedTotal = Math.round(nonCritCoop.totalDamage + netCR * (critCoop.totalDamage - nonCritCoop.totalDamage));
    const expSplit = computeShieldSplit(expectedTotal, enemySnap.shield);
    const critSplit = computeShieldSplit(critCoop.totalDamage, enemySnap.shield);
    const dummyBreakdown = computeTrack1Damage({
      baseDmgOverride: baseAccum,
      attackerLevel: heroCfg.level,
      attackerElement: '火',
      attackerOverdrive3: od3,
      attackerElemDmg3: fireDmg3,
      attackerGenDmg3: genDmg3,
      attackerCritRate3: cr3,
      attackerCritDmg3: cd3,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: enemySnap.level,
      targetElements: enemySnap.elements,
      targetDef3: e3.def3,
      targetElemRes3: e3.elemRes3,
      targetGenDmgRed3: e3.genDmgRed3,
      targetBroken: enemySnap.isBroken,
      targetExtraBaseBreakVuln3: e3.extraBaseBreakVuln3,
      targetNonOdBreakVuln3: e3.nonOdBreakVuln3,
      stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
      targetHasLvPressure: enemySnap.levelSuppressionEnabled,
      canCrit: entry.canCrit,
    }).breakdown;
    return {
      track: 'normal',
      verificationStatus: 'verified',
      nonCrit: nonCritCoop.totalDamage,
      crit: critCoop.totalDamage,
      expected: expectedTotal,
      preRoundNonCrit: nonCritCoop.totalDamage,
      preRoundCrit: critCoop.totalDamage,
      preRoundExpected: expectedTotal,
      shieldDamageExpected: expSplit.shieldDamage,
      hpDamageExpected: expSplit.hpDamage,
      shieldDamageCrit: critSplit.shieldDamage,
      hpDamageCrit: critSplit.hpDamage,
      poiseDamage: 0,
      breakdown: dummyBreakdown,
    };
  }

  let actionTags: string[];
  let skillMult: number;
  let track: DamageTrack;
  let hitCount = 1;
  let effectiveElement: ElementName = element;

  if (entry.specialAction === 'overdriveBurst') {
    track = 'overdrive';
    actionTags = entry.actionTagsOverride ?? ['超限', element];
    skillMult = f32Mul(OVERDRIVE_BURST_MULT_PER_STACK, stacks);
  } else if (entry.specialAction === 'fireOverdriveBurn') {
    track = 'overdrive';
    effectiveElement = '火';
    // CRITICAL: Fire 6-tick burn does NOT carry '超限' category tag
    actionTags = entry.actionTagsOverride ?? ['火', '持续伤害'];
    skillMult = f32Mul(FIRE_OVERDRIVE_BURN_MULT_PER_STACK_PER_TICK, stacks);
    hitCount = entry.override?.hitCount ?? FIRE_OVERDRIVE_BURN_TICKS;
  } else if (entry.specialAction === 'lightMarkPeriodic') {
    track = 'overdrive';
    effectiveElement = '光';
    // CRITICAL: Light 5s periodic does NOT carry '超限' category tag
    actionTags = entry.actionTagsOverride ?? ['常规伤害', '光'];
    skillMult = f32Mul(0.01, stacks);
  } else {
    // lightOverdriveTrue
    track = 'true';
    effectiveElement = '无';
    // CRITICAL: Light overdrive true dmg does NOT carry '光' or '超限' tag
    actionTags = entry.actionTagsOverride ?? ['真伤'];
    skillMult = f32Mul(LIGHT_OVERDRIVE_TRUE_MULT_PER_STACK, stacks);
  }

  const atk3 = resolveStage3Attribute(ATTR_ID.ATK, stage2[ATTR_ID.ATK] ?? 0, pool, actionTags);
  const od3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE, stage2[ATTR_ID.OVERDRIVE] ?? 0, pool, actionTags);
  const odCr3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE_CRIT_RATE, stage2[ATTR_ID.OVERDRIVE_CRIT_RATE] ?? 0, pool, actionTags);
  const elemDmg3 = resolveStage3Attribute(
    ELEMENT_TO_DMG_ATTR[effectiveElement],
    stage2[ELEMENT_TO_DMG_ATTR[effectiveElement]] ?? 0,
    pool,
    actionTags,
  );
  const genDmg3 = getGeneralDmgBonus3(stage2, pool, actionTags);
  const flatPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_FLAT, stage2[ATTR_ID.DEF_PEN_FLAT] ?? 0, pool, actionTags);
  const pctPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_PCT, stage2[ATTR_ID.DEF_PEN_PCT] ?? 0, pool, actionTags);
  const counterDmg3 = resolveStage3Attribute(ATTR_ID.COUNTER_DMG_MULT, stage2[ATTR_ID.COUNTER_DMG_MULT] ?? 0, pool, actionTags);
  const e3 = resolveEnemyStage3ForHit(effectiveElement, actionTags, enemySnap, enemyPool);

  const kernelInput: TrackKernelInput = {
    baseAttrId: ATTR_ID.ATK,
    baseAttrValue: atk3,
    skillMult: entry.customMult ?? skillMult,
    attackerLevel: heroCfg.level,
    attackerElement: effectiveElement,
    attackerOverdrive3: od3,
    attackerElemDmg3: elemDmg3,
    attackerGenDmg3: genDmg3,
    attackerCritRate3: 0,
    attackerCritDmg3: 1.5,
    attackerOdCritRate3: odCr3,
    attackerFlatPen3: flatPen3,
    attackerPctPen3: pctPen3,
    attackerCounterDmg3: counterDmg3,
    targetLevel: enemySnap.level,
    targetElements: enemySnap.elements,
    targetDef3: e3.def3,
    targetElemRes3: e3.elemRes3,
    targetGenDmgRed3: e3.genDmgRed3,
    targetCritRed3: e3.critRed3,
    targetCritDmgRed3: e3.critDmgRed3,
    targetBroken: enemySnap.isBroken,
    targetExtraBaseBreakVuln3: e3.extraBaseBreakVuln3,
    targetNonOdBreakVuln3: e3.nonOdBreakVuln3,
    targetShield: enemySnap.shield,
    partMult: enemySnap.partMultiplier,
    worldConflictMult: enemySnap.worldConflictModifier,
    specialIndepMult: pool.specialIndepMult,
    stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
    targetHasLvPressure: enemySnap.levelSuppressionEnabled,
    canCrit: entry.canCrit,
  };

  const single = track === 'true' ? computeTrack3Damage(kernelInput) : computeTrack2Damage(kernelInput);
  if (hitCount <= 1) return single;

  return {
    ...single,
    nonCrit: single.nonCrit * hitCount,
    crit: single.crit * hitCount,
    expected: single.expected * hitCount,
    preRoundNonCrit: single.preRoundNonCrit * hitCount,
    preRoundCrit: single.preRoundCrit * hitCount,
    preRoundExpected: single.preRoundExpected * hitCount,
    shieldDamageExpected: Math.min(enemySnap.shield, single.expected * hitCount),
    hpDamageExpected: Math.max(0, single.expected * hitCount - enemySnap.shield),
    shieldDamageCrit: Math.min(enemySnap.shield, single.crit * hitCount),
    hpDamageCrit: Math.max(0, single.crit * hitCount - enemySnap.shield),
  };
}

interface XiaerHeavy2LevelSpec {
  level: number;
  heavy2Hit3_lt2Marks: number;
  heavy2Hit3_ge2Marks_no8sTag: number;
  heavy2Hit3_ge2Marks_with8sTag: number;
}

interface XiaerHeavy2OverrideSpec {
  heroId: string;
  skillId: string;
  levels: XiaerHeavy2LevelSpec[];
}

function evaluateAutoCondition(
  cond: SkillConditionalAutoCondition | undefined,
  team: TeamConfig,
  heroCfg: HeroBuildConfig,
): { met: boolean; detailParts: string[] } {
  if (!cond) return { met: false, detailParts: [] };
  let met = true;
  const detailParts: string[] = [];

  if (cond.anyOfMarks && cond.anyOfMarks.length > 0) {
    const marks = team.tuning.marks ?? {};
    const anyMet = cond.anyOfMarks.some((req) => (marks[req.element] ?? 0) >= req.min);
    if (!anyMet) met = false;
    detailParts.push(
      cond.anyOfMarks.map((req) => `${req.element}印记 ${marks[req.element] ?? 0}/${req.min}`).join(' 或 '),
    );
  }

  if (cond.allOfMarks && cond.allOfMarks.length > 0) {
    const marks = team.tuning.marks ?? {};
    const allMet = cond.allOfMarks.every((req) => (marks[req.element] ?? 0) >= req.min);
    if (!allMet) met = false;
    detailParts.push(
      cond.allOfMarks.map((req) => `${req.element}印记 ${marks[req.element] ?? 0}/${req.min}`).join(' 且 '),
    );
  }

  if (typeof cond.minConstellation === 'number') {
    const cMet = heroCfg.constellation >= cond.minConstellation;
    if (!cMet) met = false;
    detailParts.push(`定弦 C${heroCfg.constellation}/C${cond.minConstellation}`);
  }

  if (cond.requiresShield === true) {
    const sMet = team.hasShield !== false;
    if (!sMet) met = false;
    detailParts.push(sMet ? '护盾生效' : '需护盾');
  }

  return { met, detailParts };
}

/**
 * Evaluate live auto-trigger & override state for a single SkillConditionalBranch.
 * Shared by damage.ts, optimizer/solver.ts, and SkillResultCards.vue.
 */
export function evaluateSkillConditionalBranchState(
  branch: SkillConditionalBranch,
  team: TeamConfig,
  heroCfg: HeroBuildConfig,
  override?: SkillOverrideInput,
): SkillConditionalBranchState {
  const mode: 'toggle' | 'choice' =
    branch.mode ?? (branch.choices && branch.choices.length > 0 ? 'choice' : 'toggle');
  const rawOverride = override?.conditionalBranches?.[branch.id];

  if (mode === 'choice' && branch.choices && branch.choices.length > 0) {
    const defaultVal = branch.defaultChoice ?? branch.choices[0].value;
    let autoChoice = defaultVal;
    let autoTriggered = false;
    let autoDetail = '';

    for (const ch of branch.choices) {
      if (ch.autoCondition) {
        const ev = evaluateAutoCondition(ch.autoCondition, team, heroCfg);
        if (ev.detailParts.length > 0) {
          autoDetail = ev.detailParts.join(' · ');
        }
        if (ev.met) {
          autoChoice = ch.value;
          autoTriggered = true;
        }
      }
    }

    let overrideValue = rawOverride ?? 'auto';
    let selectedChoice = autoChoice;

    if (rawOverride && rawOverride !== 'auto' && branch.choices.some((c) => c.value === rawOverride)) {
      selectedChoice = rawOverride;
      overrideValue = rawOverride;
    } else if (
      (!rawOverride || rawOverride === 'auto') &&
      override?.xiaerHeavy2Tier
    ) {
      const legacyMatch = branch.choices.find((c) => c.xiaerHeavy2Tier === override.xiaerHeavy2Tier);
      if (legacyMatch) {
        selectedChoice = legacyMatch.value;
        overrideValue = legacyMatch.value;
      }
    }

    const chosenOpt = branch.choices.find((c) => c.value === selectedChoice);
    const chosenLabel = chosenOpt?.label ?? selectedChoice;
    const statusText =
      overrideValue !== 'auto'
        ? `${autoDetail ? `${autoDetail} · ` : ''}手动档位：${chosenLabel}`
        : `${autoDetail ? `${autoDetail} → ` : ''}${chosenLabel}`;

    return {
      branch,
      mode: 'choice',
      autoTriggered,
      active: selectedChoice !== defaultVal,
      selectedChoice,
      overrideValue,
      statusText,
    };
  }

  // Toggle mode
  const autoEval = branch.autoCondition
    ? evaluateAutoCondition(branch.autoCondition, team, heroCfg)
    : { met: Boolean(branch.defaultActive), detailParts: [] };
  const overrideValue = rawOverride === 'on' || rawOverride === 'off' ? rawOverride : 'auto';
  const active =
    overrideValue === 'on'
      ? true
      : overrideValue === 'off'
        ? false
        : autoEval.met;
  const prefix = autoEval.detailParts.length > 0 ? autoEval.detailParts.join(' · ') : '';
  const statusText =
    overrideValue === 'on'
      ? `${prefix ? `${prefix} · ` : ''}已强制触发`
      : overrideValue === 'off'
        ? `${prefix ? `${prefix} · ` : ''}已强制关闭`
        : `${prefix ? `${prefix} → ` : ''}${active ? '自动触发' : '未触发'}`;

  return {
    branch,
    mode: 'toggle',
    autoTriggered: autoEval.met,
    active,
    selectedChoice: null,
    overrideValue,
    statusText,
  };
}

/**
 * List & evaluate all SkillConditionalBranches applicable to a hero skill (optionally filtered by segmentId).
 */
export function resolveSkillConditionalBranchesForEntry(
  heroId: string,
  skillId: string,
  segmentId: string | undefined,
  team: TeamConfig,
  heroCfg: HeroBuildConfig,
  override?: SkillOverrideInput,
): SkillConditionalBranchState[] {
  const branches = getSkillConditionalBranches(skillId).filter((b) => {
    if (b.heroId !== heroId) return false;
    if (segmentId && b.segmentIds && b.segmentIds.length > 0) {
      return b.segmentIds.includes(segmentId);
    }
    return true;
  });
  return branches.map((b) => evaluateSkillConditionalBranchState(b, team, heroCfg, override));
}

/**
 * Resolve combined base-multiplier-zone factor (e.g. Xiaer C2 x1.15, Peipei C6 x1.35)
 * for a specific skill group from a ScopedStage3Pool.
 */
export function resolveBaseMultFactorForGroup(
  pool: ScopedStage3Pool,
  skillId: string,
  segmentId: string | undefined,
  groupIndex: number,
  actionTags: readonly string[],
): number {
  let factor = 1.0;

  for (let i = 0; i < pool.baseMultModifiers.length; i++) {
    const mod = pool.baseMultModifiers[i];
    if (mod.skillIds && mod.skillIds.length > 0 && !mod.skillIds.includes(skillId)) {
      continue;
    }

    if (mod.segmentIds && mod.segmentIds.length > 0) {
      if (segmentId) {
        if (!mod.segmentIds.includes(segmentId)) continue;
      } else if (mod.groupIndices && mod.groupIndices.length > 0) {
        if (!mod.groupIndices.includes(groupIndex)) continue;
      }
    } else if (mod.groupIndices && mod.groupIndices.length > 0) {
      if (!mod.groupIndices.includes(groupIndex)) continue;
    }

    if (
      mod.actionCategories &&
      mod.actionCategories.length > 0 &&
      !mod.actionCategories.some((cat) => actionTags.includes(cat))
    ) {
      continue;
    }

    if (
      mod.requiredAllTags &&
      mod.requiredAllTags.length > 0 &&
      !mod.requiredAllTags.every((t) => actionTags.includes(t))
    ) {
      continue;
    }

    factor = f32Mul(factor, f32(mod.factor));
  }

  // Legacy Xiaer C2 fallback when xiaerHeavy2BaseFactor was populated directly
  if (
    pool.xiaerHeavy2BaseFactor !== 1.0 &&
    skillId === '10900201' &&
    (groupIndex === 25 || groupIndex === 26 || groupIndex === 27 || groupIndex === 30 || groupIndex === 31)
  ) {
    factor = f32Mul(factor, f32(pool.xiaerHeavy2BaseFactor));
  }

  return factor;
}

/**
 * Shared hero skill group resolution used by BOTH damage.ts and optimizer/solver.ts
 * to guarantee 100% bit-for-bit parity on:
 * - group ordering (preserving entry.groupIndices order)
 * - syntheticHits & scaleFromSkillId / scalePerLvOverride (via buildEffectiveSkillGroupMap)
 * - skillConditionalBranches (groupReplacements, extraGroupIndices, choice overrides, auto marks/constellation)
 * - scoped baseMultModifiers (Xiaer C2, Peipei C6, Ruby C6, etc.)
 * - hitCount fallback (entry.groupHitCounts -> branch extraGroupHitCounts -> g.hitCount -> 1)
 */
export function resolveEffectiveSkillGroups(
  hero: HeroData,
  skill: HeroSkillData,
  entry: ComboEntry,
  lvIdx: number,
  team: TeamConfig,
  heroCfg: HeroBuildConfig,
  pool: ScopedStage3Pool,
): ResolvedEffectiveSkillGroupsResult {
  const groupMap = buildEffectiveSkillGroupMap(hero.id, skill.id, entry.segmentId, entry.groupIndices);
  const segBlock = getSkillSegmentOverride(skill.id);
  const segDef = findSkillSegmentOverrideDef(skill.id, entry.segmentId, entry.groupIndices);
  const explicitIndices = Boolean(entry.groupIndices && entry.groupIndices.length > 0);

  let workingIndices: number[] = [];
  if (explicitIndices) {
    workingIndices = [...entry.groupIndices!];
  } else if (segDef) {
    workingIndices = [...segDef.groupIndices];
    if (segDef.syntheticHits && segDef.syntheticHits.length > 0) {
      for (const [idx] of groupMap.entries()) {
        if (idx < 0 && !workingIndices.includes(idx)) {
          workingIndices.push(idx);
        }
      }
    }
  } else {
    workingIndices = skill.groups
      .filter((g) => g.damageType !== 12 && g.damageType !== 8 && g.damageType !== 5)
      .map((g) => g.index);
  }

  const allSkillBranches = getSkillConditionalBranches(skill.id).filter((b) => b.heroId === hero.id);
  const branchStates: SkillConditionalBranchState[] = [];
  const replacedFromMap = new Map<number, number>();
  const branchAppliedByGroup = new Map<number, string[]>();
  const extraHitCounts = new Map<number, number>();
  const lv1PctOverrides = new Map<number, number>();
  const inactiveReplacementTargets = new Set<number>();
  let choiceXiaerTier: SkillOverrideInput['xiaerHeavy2Tier'] | undefined;

  const pushBranchTag = (gi: number, branchId: string) => {
    const arr = branchAppliedByGroup.get(gi);
    if (arr) {
      if (!arr.includes(branchId)) arr.push(branchId);
    } else {
      branchAppliedByGroup.set(gi, [branchId]);
    }
  };

  for (const branch of allSkillBranches) {
    const hasSegScope = Boolean(branch.segmentIds && branch.segmentIds.length > 0);
    let matchesSegmentStrictly = !hasSegScope;
    let matchesByGroupOverlap = !hasSegScope;

    if (hasSegScope) {
      if (entry.segmentId) {
        matchesSegmentStrictly = branch.segmentIds!.includes(entry.segmentId);
        matchesByGroupOverlap = matchesSegmentStrictly;
      } else {
        // Check if workingIndices matches the full base indices of any target segment
        if (segBlock) {
          for (const targetSegId of branch.segmentIds!) {
            const tSeg = segBlock.segments.find((s) => s.id === targetSegId);
            if (
              tSeg &&
              tSeg.groupIndices.length > 0 &&
              tSeg.groupIndices.every((gi) => workingIndices.includes(gi))
            ) {
              matchesSegmentStrictly = true;
              matchesByGroupOverlap = true;
              break;
            }
          }
        }
        // For replacements or per-group Lv1 overrides (NOT extraGroupIndices), also allow overlap
        if (!matchesByGroupOverlap) {
          if (branch.groupReplacements) {
            for (const k of Object.keys(branch.groupReplacements)) {
              if (workingIndices.includes(Number(k))) {
                matchesByGroupOverlap = true;
                break;
              }
            }
          }
          if (!matchesByGroupOverlap && branch.choices) {
            for (const ch of branch.choices) {
              if (ch.groupLv1PctOverrides) {
                for (const k of Object.keys(ch.groupLv1PctOverrides)) {
                  if (workingIndices.includes(Number(k))) {
                    matchesByGroupOverlap = true;
                    break;
                  }
                }
              }
              if (matchesByGroupOverlap) break;
            }
          }
        }
      }
    }

    if (!matchesSegmentStrictly && !matchesByGroupOverlap) continue;

    const st = evaluateSkillConditionalBranchState(branch, team, heroCfg, entry.override);
    branchStates.push(st);

    let replacements: Record<string, number> | undefined;
    let extras: number[] | undefined;
    let extraHits: Record<string, number> | undefined;
    let lv1Ovs: Record<string, number> | undefined;

    if (st.mode === 'choice' && branch.choices) {
      const chosen: SkillConditionalChoiceOption | undefined = branch.choices.find(
        (c) => c.value === st.selectedChoice,
      );
      if (chosen) {
        replacements = chosen.groupReplacements;
        extras = chosen.extraGroupIndices;
        extraHits = chosen.extraGroupHitCounts;
        lv1Ovs = chosen.groupLv1PctOverrides;
        if (chosen.xiaerHeavy2Tier) {
          choiceXiaerTier = chosen.xiaerHeavy2Tier;
        }
      }
    } else if (st.active) {
      replacements = branch.groupReplacements;
      extras = branch.extraGroupIndices;
      extraHits = branch.extraGroupHitCounts;
    } else if (branch.groupReplacements) {
      // Inactive toggle branch: track replacement target indices so bare raw-skill eval never double-counts them
      for (const [baseKey, replIdx] of Object.entries(branch.groupReplacements)) {
        if (workingIndices.includes(Number(baseKey))) {
          inactiveReplacementTargets.add(replIdx);
        }
      }
    }

    if (replacements) {
      for (const [baseKey, replIdx] of Object.entries(replacements)) {
        const baseIdx = Number(baseKey);
        const pos = workingIndices.indexOf(baseIdx);
        if (pos !== -1) {
          workingIndices[pos] = replIdx;
          replacedFromMap.set(replIdx, baseIdx);
          pushBranchTag(replIdx, branch.id);
        }
      }
      // Deduplicate in place while preserving first-seen order
      const seen = new Set<number>();
      workingIndices = workingIndices.filter((gi) => {
        if (seen.has(gi)) return false;
        seen.add(gi);
        return true;
      });
    }

    if (extras && extras.length > 0 && matchesSegmentStrictly) {
      for (const exIdx of extras) {
        if (!workingIndices.includes(exIdx)) {
          workingIndices.push(exIdx);
        }
        const hCnt = extraHits?.[String(exIdx)];
        if (typeof hCnt === 'number' && hCnt > 0) {
          extraHitCounts.set(exIdx, Math.trunc(hCnt));
        }
        pushBranchTag(exIdx, branch.id);
      }
    }

    if (lv1Ovs) {
      for (const [gKey, pct] of Object.entries(lv1Ovs)) {
        const gi = Number(gKey);
        lv1PctOverrides.set(gi, pct);
        if (st.active) pushBranchTag(gi, branch.id);
      }
    }
  }

  // If entry.groupIndices was omitted (bare skill eval), exclude inactive mutually-exclusive replacement targets
  if (!explicitIndices && inactiveReplacementTargets.size > 0) {
    workingIndices = workingIndices.filter((gi) => !inactiveReplacementTargets.has(gi));
  }

  const xiaerOverride = getOverrides().skillOverrides.xiaerHeavy2Hit3 as XiaerHeavy2OverrideSpec | undefined;
  const effectiveXiaerTier = choiceXiaerTier ?? entry.override?.xiaerHeavy2Tier;

  const groups: ResolvedEffectiveSkillGroup[] = [];
  for (const gi of workingIndices) {
    const g: HeroSkillGroup | undefined = groupMap.get(gi);
    if (!g) continue;

    const overrideMult = entry.override?.groupMultipliers?.[g.index] ?? entry.override?.totalMultiplier;
    let baseMult: number | null = null;

    if (overrideMult !== undefined) {
      baseMult = f32(overrideMult);
    } else if (
      xiaerOverride &&
      hero.id === xiaerOverride.heroId &&
      skill.id === xiaerOverride.skillId &&
      g.index === 27 &&
      effectiveXiaerTier
    ) {
      const lvSpec = xiaerOverride.levels[lvIdx];
      if (lvSpec) {
        baseMult =
          effectiveXiaerTier === 'ge2Marks_with8sTag'
            ? f32(lvSpec.heavy2Hit3_ge2Marks_with8sTag)
            : effectiveXiaerTier === 'ge2Marks_no8sTag'
              ? f32(lvSpec.heavy2Hit3_ge2Marks_no8sTag)
              : f32(lvSpec.heavy2Hit3_lt2Marks);
      }
    } else if (lv1PctOverrides.has(g.index)) {
      const lv1Pct = lv1PctOverrides.get(g.index)!;
      const origLv1 = g.damagePercentByLevel[0];
      const origLv = g.damagePercentByLevel[lvIdx];
      const scaledPct =
        typeof origLv1 === 'number' && origLv1 > 0 && typeof origLv === 'number'
          ? lv1Pct * (origLv / origLv1)
          : lv1Pct * (1 + 0.1 * lvIdx);
      baseMult = pctToRatio(scaledPct);
    } else {
      const rawPct = g.damagePercentByLevel[lvIdx] ?? null;
      baseMult = rawPct !== null ? pctToRatio(rawPct) : null;
    }

    if (baseMult === null && entry.customMult === undefined) {
      continue;
    }

    const elem: ElementName =
      entry.elementOverride ??
      (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
    const actionTags =
      entry.actionTagsOverride ??
      resolveSkillActionTags(skill.kind, `${g.actionLabel} ${g.names.join(' ')}`, elem, g.damageType, g.type);

    const rawBaseMult = entry.customMult !== undefined ? f32(entry.customMult) : baseMult!;
    const baseMultFactor = resolveBaseMultFactorForGroup(
      pool,
      skill.id,
      entry.segmentId,
      g.index,
      actionTags,
    );
    const effectiveMult = baseMultFactor !== 1.0 ? f32Mul(rawBaseMult, baseMultFactor) : rawBaseMult;

    const segOverrideHitCount = segDef?.groupHitCounts?.[String(g.index)];
    const hitCount = Math.max(
      1,
      Math.trunc(
        entry.groupHitCounts?.[g.index] ??
          extraHitCounts.get(g.index) ??
          segOverrideHitCount ??
          g.hitCount ??
          1,
      ),
    );

    groups.push({
      group: g,
      hitCount,
      element: elem,
      actionTags,
      baseMult: rawBaseMult,
      baseMultFactor,
      effectiveMult,
      isSynthetic: g.index < 0 || g.evidenceState === 'synthetic',
      ...(replacedFromMap.has(g.index) ? { replacedFromGroupIndex: replacedFromMap.get(g.index) } : {}),
      appliedBranchIds: branchAppliedByGroup.get(g.index) ?? [],
    });
  }

  return { groups, branchStates };
}

function isPetDummyPlaceholderGroup(g: PetSkillGroup, allGroups: readonly PetSkillGroup[]): boolean {
  const vals = g.damagePercentByLevel.filter((v): v is number => typeof v === 'number');
  if (vals.length === 0) return true;
  if (vals.length >= 2 && vals.every((v) => v === vals[0]) && (vals[0] === 10 || vals[0] === 20 || vals[0] === 100)) {
    const hasScalingSibling = allGroups.some((other) => {
      if (other.index === g.index) return false;
      const oVals = other.damagePercentByLevel.filter((v): v is number => typeof v === 'number');
      return oVals.length >= 2 && oVals[oVals.length - 1] > oVals[0];
    });
    if (hasScalingSibling) return true;
  }
  return false;
}

/**
 * Shared pet skill group selection & hit-count resolution used by BOTH damage.ts and optimizer/solver.ts.
 */
export function resolveEffectivePetSkillGroups(
  skill: PetBattleSkill,
  entry: ComboEntry,
): Array<{ group: PetSkillGroup; hitCount: number }> {
  const byIdx = new Map<number, PetSkillGroup>(skill.groups.map((g: PetSkillGroup) => [g.index, g]));
  let selected: PetSkillGroup[];
  if (entry.groupIndices && entry.groupIndices.length > 0) {
    selected = entry.groupIndices
      .map((gi) => byIdx.get(gi))
      .filter((g): g is PetSkillGroup => g !== undefined);
  } else {
    const direct = skill.groups.filter(
      (g: PetSkillGroup) =>
        g.damageType !== 12 && g.damageType !== 8 && g.damageType !== 5 && g.damageType !== 10,
    );
    const nonDummy = direct.filter((g: PetSkillGroup) => !isPetDummyPlaceholderGroup(g, direct));
    selected = nonDummy.length > 0 ? nonDummy : direct;
  }

  return selected.map((g: PetSkillGroup) => ({
    group: g,
    hitCount: Math.max(1, Math.trunc(entry.groupHitCounts?.[g.index] ?? g.hitCount ?? 1)),
  }));
}

function evaluateHeroSkillAction(
  entry: ComboEntry,
  heroCfg: HeroBuildConfig,
  teamConfig: TeamConfig,
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  enemySnap: ResolvedEnemySnapshot,
  enemyPool: ScopedStage3Pool,
): DamageResult {
  const heroId = heroCfg.heroId;
  const heroLevel = heroCfg.level;
  const hero = getHero(heroId);
  const skill = hero?.skills.find((s) => s.id === entry.skillId);
  if (!hero || !skill) {
    throw new Error(`[engine] Unknown skill ${entry.skillId} for hero ${heroId}`);
  }

  const skillLv = Math.max(
    1,
    Math.min(12, Math.trunc(entry.override?.skillLevel ?? entry.skillLevel)),
  );
  const lvIdx = skillLv - 1;
  const { groups: resolvedGroups } = resolveEffectiveSkillGroups(
    hero,
    skill,
    entry,
    lvIdx,
    teamConfig,
    heroCfg,
    pool,
  );
  const matchCtx: ModifierMatchContext = {
    skillId: skill.id,
    segmentId: entry.segmentId,
  };

  const perGroupResults: DamageGroupResult[] = [];
  let totalNonCrit = 0;
  let totalCrit = 0;
  let totalExpected = 0;
  let totalPreNonCrit = 0;
  let totalPreCrit = 0;
  let totalPreExpected = 0;
  let totalPoise = 0;

  for (const rg of resolvedGroups) {
    const g = rg.group;
    const elem = rg.element;
    const actionTags = rg.actionTags;
    const effectiveMult = rg.effectiveMult;

    const basisAttrId = getBasisAttrId(g.basis);
    const basisVal = resolveStage3Attribute(basisAttrId, stage2[basisAttrId] ?? 0, pool, actionTags, false, matchCtx);
    const od3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE, stage2[ATTR_ID.OVERDRIVE] ?? 0, pool, actionTags, false, matchCtx);
    const cr3 = resolveStage3Attribute(ATTR_ID.CRIT_RATE, stage2[ATTR_ID.CRIT_RATE] ?? DEFAULT_BASE_CRIT_RATE, pool, actionTags, false, matchCtx);
    const cd3 = resolveStage3Attribute(ATTR_ID.CRIT_DMG, stage2[ATTR_ID.CRIT_DMG] ?? DEFAULT_BASE_CRIT_DMG, pool, actionTags, false, matchCtx);
    const odCr3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE_CRIT_RATE, stage2[ATTR_ID.OVERDRIVE_CRIT_RATE] ?? 0, pool, actionTags, false, matchCtx);
    const elemDmg3 = resolveStage3Attribute(ELEMENT_TO_DMG_ATTR[elem], stage2[ELEMENT_TO_DMG_ATTR[elem]] ?? 0, pool, actionTags, false, matchCtx);
    const genDmg3 = getGeneralDmgBonus3(stage2, pool, actionTags, matchCtx);
    const flatPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_FLAT, stage2[ATTR_ID.DEF_PEN_FLAT] ?? 0, pool, actionTags, false, matchCtx);
    const pctPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_PCT, stage2[ATTR_ID.DEF_PEN_PCT] ?? 0, pool, actionTags, false, matchCtx);
    const counterDmg3 = resolveStage3Attribute(ATTR_ID.COUNTER_DMG_MULT, stage2[ATTR_ID.COUNTER_DMG_MULT] ?? 0, pool, actionTags, false, matchCtx);
    const breakVal3 = resolveStage3Attribute(ATTR_ID.BREAK_VALUE, stage2[ATTR_ID.BREAK_VALUE] ?? 0, pool, actionTags, false, matchCtx);
    const breakEff3 = resolveStage3Attribute(ATTR_ID.BREAK_EFF, stage2[ATTR_ID.BREAK_EFF] ?? 0, pool, actionTags, false, matchCtx);

    const e3 = resolveEnemyStage3ForHit(elem, actionTags, enemySnap, enemyPool, matchCtx);

    const kernelInput: TrackKernelInput = {
      baseAttrId: basisAttrId,
      baseAttrValue: basisVal,
      skillMult: effectiveMult,
      attackerLevel: heroLevel,
      attackerElement: elem,
      attackerOverdrive3: od3,
      attackerElemDmg3: elemDmg3,
      attackerGenDmg3: genDmg3,
      attackerCritRate3: cr3,
      attackerCritDmg3: cd3,
      attackerOdCritRate3: odCr3,
      attackerFlatPen3: flatPen3,
      attackerPctPen3: pctPen3,
      attackerCounterDmg3: counterDmg3,
      targetLevel: enemySnap.level,
      targetElements: enemySnap.elements,
      targetDef3: e3.def3,
      targetElemRes3: e3.elemRes3,
      targetGenDmgRed3: e3.genDmgRed3,
      targetCritRed3: e3.critRed3,
      targetCritDmgRed3: e3.critDmgRed3,
      targetBroken: enemySnap.isBroken,
      targetExtraBaseBreakVuln3: e3.extraBaseBreakVuln3,
      targetNonOdBreakVuln3: e3.nonOdBreakVuln3,
      targetShield: enemySnap.shield,
      partMult: enemySnap.partMultiplier,
      worldConflictMult: enemySnap.worldConflictModifier,
      specialIndepMult: pool.specialIndepMult,
      stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
      targetHasLvPressure: enemySnap.levelSuppressionEnabled,
      canCrit: entry.canCrit ?? (g.damageType !== 7),
    };

    const gRes =
      g.damageType === 6
        ? computeTrack3Damage(kernelInput)
        : g.damageType === 10
          ? computeTrack2Damage(kernelInput)
          : computeTrack1Damage(kernelInput);

    const brkPct = g.breakPercentByLevel[lvIdx] ?? 0;
    const poise = brkPct > 0
      ? computePoiseBreak({
          skillBreakMult: pctToRatio(brkPct),
          attackerBreakValue3: breakVal3,
          attackerCategoryBreakEff3: f32Add(1.0, breakEff3),
          targetGenericBreakRecvEff3: e3.genericBreakRecvEff3,
          targetElemBreakRecvEff3: e3.elemBreakRecvEff3,
          attackerLevel: heroLevel,
          targetLevel: enemySnap.level,
          stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
          targetHasLvPressure: enemySnap.levelSuppressionEnabled,
          targetBroken: enemySnap.isBroken,
          isTrueDamage: g.damageType === 6,
          worldConflictMult: enemySnap.worldConflictModifier,
        }).poiseDamage
      : 0;

    const gh = rg.hitCount;

    perGroupResults.push({
      groupIndex: g.index,
      label: g.names[0] || g.actionLabel || `Group ${g.index}`,
      track: gRes.track,
      element: elem,
      ...(gh > 1 ? { hitCount: gh } : {}),
      ...(rg.isSynthetic ? { isSynthetic: true } : {}),
      ...(rg.baseMultFactor !== 1.0 ? { baseMultFactor: rg.baseMultFactor } : {}),
      ...(rg.appliedBranchIds.length > 0 ? { appliedBranchIds: rg.appliedBranchIds } : {}),
      nonCrit: gRes.nonCrit * gh,
      crit: gRes.crit * gh,
      expected: gRes.expected * gh,
      preRoundNonCrit: gRes.preRoundNonCrit * gh,
      preRoundCrit: gRes.preRoundCrit * gh,
      preRoundExpected: gRes.preRoundExpected * gh,
      poiseDamage: poise * gh,
      breakdown: gRes.breakdown,
    });

    totalNonCrit += gRes.nonCrit * gh;
    totalCrit += gRes.crit * gh;
    totalExpected += gRes.expected * gh;
    totalPreNonCrit += gRes.preRoundNonCrit * gh;
    totalPreCrit += gRes.preRoundCrit * gh;
    totalPreExpected += gRes.preRoundExpected * gh;
    totalPoise += poise * gh;
  }

  const hitMult = !entry.groupHitCounts && entry.override?.hitCount && resolvedGroups.length === 1 ? entry.override.hitCount : 1;
  const finalNonCrit = totalNonCrit * hitMult;
  const finalCrit = totalCrit * hitMult;
  const finalExpected = totalExpected * hitMult;
  const expSplit = computeShieldSplit(finalExpected, enemySnap.shield);
  const critSplit = computeShieldSplit(finalCrit, enemySnap.shield);

  const primaryBreakdown =
    perGroupResults[0]?.breakdown ??
    computeTrack1Damage({
      baseAttrValue: 0,
      skillMult: 0,
      attackerLevel: heroLevel,
      attackerElement: '无',
      attackerOverdrive3: 0,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: enemySnap.level,
      targetElements: enemySnap.elements,
      targetDef3: enemySnap.baseDef,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: enemySnap.isBroken,
    }).breakdown;

  return {
    track: perGroupResults[0]?.track ?? 'normal',
    verificationStatus: skill.verificationStatus,
    nonCrit: finalNonCrit,
    crit: finalCrit,
    expected: finalExpected,
    preRoundNonCrit: totalPreNonCrit * hitMult,
    preRoundCrit: totalPreCrit * hitMult,
    preRoundExpected: totalPreExpected * hitMult,
    shieldDamageExpected: expSplit.shieldDamage,
    hpDamageExpected: expSplit.hpDamage,
    shieldDamageCrit: critSplit.shieldDamage,
    hpDamageCrit: critSplit.hpDamage,
    poiseDamage: totalPoise * hitMult,
    breakdown: primaryBreakdown,
    perGroupResults,
  };
}

function evaluatePetSkillAction(
  entry: ComboEntry,
  petId: string,
  petLevel: number,
  mode: PetMode,
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  enemySnap: ResolvedEnemySnapshot,
  enemyPool: ScopedStage3Pool,
): DamageResult {
  const pet = getPet(petId);
  const skill = pet?.battleSkills.find((s) => s.id === entry.skillId);
  if (!pet || !skill) {
    throw new Error(`[engine] Unknown pet skill ${entry.skillId} for pet ${petId}`);
  }

  const skillLv = Math.max(1, Math.min(skill.maxLevel, Math.trunc(entry.override?.skillLevel ?? entry.skillLevel)));
  const lvIdx = skillLv - 1;
  const duelOverrides = (getOverrides().skillOverrides.petDuelOverrides as Array<{
    petSkillId: string;
    mode: string;
    liveMultiplier: number;
  }>) ?? [];

  const resolvedPetGroups = resolveEffectivePetSkillGroups(skill, entry);

  const perGroupResults: DamageGroupResult[] = [];
  let totalNonCrit = 0;
  let totalCrit = 0;
  let totalExpected = 0;
  let totalPreNonCrit = 0;
  let totalPreCrit = 0;
  let totalPreExpected = 0;
  let totalPoise = 0;

  for (const { group: g, hitCount: gh } of resolvedPetGroups) {
    let rawPct = g.damagePercentByLevel[lvIdx] ?? null;
    const duelOv = mode === 'arena' ? duelOverrides.find((d) => d.petSkillId === skill.id) : undefined;
    const overrideMult = entry.override?.groupMultipliers?.[g.index] ?? entry.override?.totalMultiplier;

    let mult: number | null =
      overrideMult !== undefined
        ? f32(overrideMult)
        : duelOv
          ? f32(duelOv.liveMultiplier)
          : rawPct !== null
            ? pctToRatio(rawPct)
            : null;
    if (mult === null && entry.customMult === undefined) continue;
    const effectiveMult = entry.customMult !== undefined ? f32(entry.customMult) : mult!;

    const elem: ElementName =
      entry.elementOverride ??
      (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
    const actionTags = entry.actionTagsOverride ?? ['奇波特技', elem];

    const basisAttrId = getBasisAttrId(g.basis);
    const basisVal = resolveStage3Attribute(basisAttrId, stage2[basisAttrId] ?? 0, pool, actionTags);
    const od3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE, stage2[ATTR_ID.OVERDRIVE] ?? 0, pool, actionTags);
    const cr3 = resolveStage3Attribute(ATTR_ID.CRIT_RATE, stage2[ATTR_ID.CRIT_RATE] ?? 0, pool, actionTags);
    const cd3 = resolveStage3Attribute(ATTR_ID.CRIT_DMG, stage2[ATTR_ID.CRIT_DMG] ?? DEFAULT_BASE_CRIT_DMG, pool, actionTags);
    const odCr3 = resolveStage3Attribute(ATTR_ID.OVERDRIVE_CRIT_RATE, stage2[ATTR_ID.OVERDRIVE_CRIT_RATE] ?? 0, pool, actionTags);
    const elemDmg3 = resolveStage3Attribute(ELEMENT_TO_DMG_ATTR[elem], stage2[ELEMENT_TO_DMG_ATTR[elem]] ?? 0, pool, actionTags);
    const genDmg3 = getGeneralDmgBonus3(stage2, pool, actionTags);
    const flatPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_FLAT, stage2[ATTR_ID.DEF_PEN_FLAT] ?? 0, pool, actionTags);
    const pctPen3 = resolveStage3Attribute(ATTR_ID.DEF_PEN_PCT, stage2[ATTR_ID.DEF_PEN_PCT] ?? 0, pool, actionTags);
    const breakVal3 = resolveStage3Attribute(ATTR_ID.BREAK_VALUE, stage2[ATTR_ID.BREAK_VALUE] ?? 0, pool, actionTags);
    const breakEff3 = resolveStage3Attribute(ATTR_ID.BREAK_EFF, stage2[ATTR_ID.BREAK_EFF] ?? 0, pool, actionTags);
    const e3 = resolveEnemyStage3ForHit(elem, actionTags, enemySnap, enemyPool);

    const kernelInput: TrackKernelInput = {
      baseAttrId: basisAttrId,
      baseAttrValue: basisVal,
      skillMult: effectiveMult,
      attackerLevel: petLevel,
      attackerElement: elem,
      attackerOverdrive3: od3,
      attackerElemDmg3: elemDmg3,
      attackerGenDmg3: genDmg3,
      attackerCritRate3: cr3,
      attackerCritDmg3: cd3,
      attackerOdCritRate3: odCr3,
      attackerFlatPen3: flatPen3,
      attackerPctPen3: pctPen3,
      targetLevel: enemySnap.level,
      targetElements: enemySnap.elements,
      targetDef3: e3.def3,
      targetElemRes3: e3.elemRes3,
      targetGenDmgRed3: e3.genDmgRed3,
      targetCritRed3: e3.critRed3,
      targetCritDmgRed3: e3.critDmgRed3,
      targetBroken: mode === 'arena' ? false : enemySnap.isBroken,
      targetExtraBaseBreakVuln3: e3.extraBaseBreakVuln3,
      targetNonOdBreakVuln3: e3.nonOdBreakVuln3,
      targetShield: enemySnap.shield,
      partMult: mode === 'arena' ? 1.0 : enemySnap.partMultiplier,
      worldConflictMult: enemySnap.worldConflictModifier,
      specialIndepMult: pool.specialIndepMult,
      stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
      targetHasLvPressure: enemySnap.levelSuppressionEnabled,
      mode,
      canCrit: entry.canCrit ?? (g.damageType !== 7),
    };

    const gRes =
      g.damageType === 6
        ? computeTrack3Damage(kernelInput)
        : g.damageType === 10
          ? computeTrack2Damage(kernelInput)
          : computeTrack1Damage(kernelInput);

    const brkPct = g.breakPercentByLevel[lvIdx] ?? 0;
    const poise = brkPct > 0 && mode !== 'arena'
      ? computePoiseBreak({
          skillBreakMult: pctToRatio(brkPct),
          attackerBreakValue3: breakVal3,
          attackerCategoryBreakEff3: f32Add(1.0, breakEff3),
          targetGenericBreakRecvEff3: e3.genericBreakRecvEff3,
          targetElemBreakRecvEff3: e3.elemBreakRecvEff3,
          attackerLevel: petLevel,
          targetLevel: enemySnap.level,
          stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
          targetHasLvPressure: enemySnap.levelSuppressionEnabled,
          targetBroken: enemySnap.isBroken,
          isTrueDamage: g.damageType === 6,
          worldConflictMult: enemySnap.worldConflictModifier,
        }).poiseDamage
      : 0;

    perGroupResults.push({
      groupIndex: g.index,
      label: g.names[0] || `Group ${g.index}`,
      track: gRes.track,
      element: elem,
      ...(gh > 1 ? { hitCount: gh } : {}),
      nonCrit: gRes.nonCrit * gh,
      crit: gRes.crit * gh,
      expected: gRes.expected * gh,
      preRoundNonCrit: gRes.preRoundNonCrit * gh,
      preRoundCrit: gRes.preRoundCrit * gh,
      preRoundExpected: gRes.preRoundExpected * gh,
      poiseDamage: poise * gh,
      breakdown: gRes.breakdown,
    });

    totalNonCrit += gRes.nonCrit * gh;
    totalCrit += gRes.crit * gh;
    totalExpected += gRes.expected * gh;
    totalPreNonCrit += gRes.preRoundNonCrit * gh;
    totalPreCrit += gRes.preRoundCrit * gh;
    totalPreExpected += gRes.preRoundExpected * gh;
    totalPoise += poise * gh;
  }

  const hitMult = !entry.groupHitCounts && entry.override?.hitCount && resolvedPetGroups.length === 1 ? entry.override.hitCount : 1;
  const finalNonCrit = totalNonCrit * hitMult;
  const finalCrit = totalCrit * hitMult;
  const finalExpected = totalExpected * hitMult;
  const expSplit = computeShieldSplit(finalExpected, enemySnap.shield);
  const critSplit = computeShieldSplit(finalCrit, enemySnap.shield);

  const fallbackBreakdown =
    perGroupResults[0]?.breakdown ??
    computeTrack1Damage({
      baseAttrValue: 0,
      skillMult: 0,
      attackerLevel: petLevel,
      attackerElement: '无',
      attackerOverdrive3: 0,
      attackerElemDmg3: 0,
      attackerGenDmg3: 0,
      attackerCritRate3: 0,
      attackerCritDmg3: 1.5,
      attackerOdCritRate3: 0,
      attackerFlatPen3: 0,
      attackerPctPen3: 0,
      targetLevel: enemySnap.level,
      targetElements: enemySnap.elements,
      targetDef3: enemySnap.baseDef,
      targetElemRes3: 0,
      targetGenDmgRed3: 0,
      targetBroken: false,
      mode,
    }).breakdown;

  return {
    track: perGroupResults[0]?.track ?? 'normal',
    verificationStatus: skill.levels[lvIdx]?.breakStatus ?? 'pending',
    nonCrit: finalNonCrit,
    crit: finalCrit,
    expected: finalExpected,
    preRoundNonCrit: totalPreNonCrit * hitMult,
    preRoundCrit: totalPreCrit * hitMult,
    preRoundExpected: totalPreExpected * hitMult,
    shieldDamageExpected: expSplit.shieldDamage,
    hpDamageExpected: expSplit.hpDamage,
    shieldDamageCrit: critSplit.shieldDamage,
    hpDamageCrit: critSplit.hpDamage,
    poiseDamage: totalPoise * hitMult,
    breakdown: fallbackBreakdown,
    perGroupResults,
  };
}

/**
 * Convenience helper for direct skill evaluation with minimal setup.
 */
export function createEmptyScopedPool(): ScopedStage3Pool {
  return createEmptyPool();
}
