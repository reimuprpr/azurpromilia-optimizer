import {
  dataset,
  getAffix,
  getEquipSet,
  getHero,
  getOverrides,
  getPet,
  getPetFactor,
} from '@/data/loader';
import {
  ATTR_ID,
  DEFAULT_BASE_CRIT_DMG,
  DEFAULT_BASE_CRIT_RATE,
  DEFAULT_BREAK_VULN_BONUS,
  DEF_BASE_CONST,
  DEF_LEVEL_COEFF,
  ELEMENT_ID_TO_NAME,
  ELEMENT_TO_DMG_ATTR,
  ELEMENT_TO_RES_ATTR,
  FIRE_OVERDRIVE_BURN_MULT_PER_STACK_PER_TICK,
  FIRE_OVERDRIVE_BURN_TICKS,
  LIGHT_OVERDRIVE_TRUE_MULT_PER_STACK,
  NORMAL_MASTERY_DIVISOR,
  OVERDRIVE_BURST_MULT_PER_STACK,
  OVERDRIVE_CRIT_MULT,
  OVERDRIVE_MASTERY_DIVISOR,
  PET_BOND_INHERITED_ATTR_IDS,
  STAGE2_FIXED_TO_BASE,
  STAGE2_PCT_TO_BASE,
  bankersRound,
  bpsToRatio,
  buildFrozenTeamEnv,
  clamp,
  computeCoopStarResonance,
  computeCounterZone,
  computeHeroStage1,
  computeLevelSuppression,
  computePetBondFeedback,
  computePetStagePanel,
  createEmptyScopedPool,
  evaluateCombo,
  evaluateHeroConversionMath,
  evaluateMainDpsWithFrozenEnv,
  evaluatePetConversionMath,
  evaluateSingleSkill,
  f32,
  f32Add,
  f32Div,
  f32Mul,
  f32Sub,
  isBugActive,
  pctToRatio,
  resolveBugToggles,
  resolveComboEntryOverdrivePlan,
  resolveEnemySnapshot,
  resolveHeroConversionDefsForHero,
  resolveHeroElements,
  resolvePetConversionDefsForPet,
  resolveSkillActionTags,
  resolveStage3Attribute,
  truncToZero,
} from '@/engine';
import type {
  AttrMap,
  BugToggles,
  CheckedBuffConfig,
  ComboEntry,
  ComboResult,
  DamageResult,
  ElementName,
  EquipSlot,
  EquipSlotConfig,
  FrozenTeamEnv,
  HeroBuildConfig,
  HeroConversionDef,
  PetConversionDef,
  ResolvedEnemySnapshot,
  ScopedStage3Pool,
  SoulConfig,
  TaggedModifier,
  TeamConfig,
  TeamResolutionResult,
} from '@/engine';
import {
  buildEquipCandidate,
  prepareSlotCandidates,
  type EquipCandidate,
  type PrunedSlotCandidates,
  type SoulCandidate,
} from './pruner';
import type {
  LoadoutBucket,
  OptimizerCallbacks,
  OptimizerCandidate,
  OptimizerConfig,
  OptimizerRecommendation,
  OptimizerResult,
} from './types';

export class OptimizerCancelledError extends Error {
  constructor(message = 'Optimization cancelled') {
    super(message);
    this.name = 'OptimizerCancelledError';
  }
}

const PROGRESS_INTERVAL = 2000;
const YIELD_INTERVAL = 4000;

const CONDITIONAL_AFFIX_IDS = [
  '1001',
  '1003',
  '1007',
  '1020',
  '1022',
  '1023',
  '1024',
  '1025',
] as const;

interface BuffCatalogSetEntry {
  setId: string;
  fourPiece?: {
    structured?: {
      maxStacks?: number;
      effects?: Array<{ maxStacks?: number }>;
    };
  };
}

function getSetMaxStacks(setId: string): number {
  const catalog = (getOverrides().buffCatalog.equipmentSets as unknown as BuffCatalogSetEntry[]) ?? [];
  const entry = catalog.find((s) => s.setId === setId);
  const st = entry?.fourPiece?.structured;
  if (!st) return 1;
  if (typeof st.maxStacks === 'number') return st.maxStacks;
  if (Array.isArray(st.effects)) {
    let maxS = 1;
    for (const ef of st.effects) {
      if (typeof ef.maxStacks === 'number' && ef.maxStacks > maxS) maxS = ef.maxStacks;
    }
    return maxS;
  }
  return 1;
}

/**
 * Construct the effective TeamConfig for optimization by applying conditionalSetStacks
 * (default max stacks for all 10 equip sets unless overridden to 0 or custom value) and,
 * when enabled, activating candidate soul passives / conditional affixes specifically for mainDps
 * without altering teammate buffs.
 */
export function prepareOptimizerTeamConfig(config: OptimizerConfig): TeamConfig {
  const base = config.teamConfig;
  const checkedBuffs: CheckedBuffConfig[] = base.checkedBuffs.map((b) => ({ ...b }));
  const conditionalStacks: Record<string, number> = { ...(base.conditionalStacks ?? {}) };

  const isSetBuffId = (id: string, setId: string) =>
    id === setId || id === `set-${setId}` || id === `set-4pc-${setId}`;

  // 1. Normalize 4pc set effects for mainDps
  for (const equipSet of dataset.equipSets) {
    const setId = equipSet.id;
    const userOverride = config.conditionalSetStacks?.[setId];

    if (userOverride !== undefined) {
      if (userOverride <= 0) {
        for (let i = checkedBuffs.length - 1; i >= 0; i--) {
          const b = checkedBuffs[i];
          if (!isSetBuffId(b.id, setId)) continue;
          if (b.sourceRole === 'mainDps') {
            checkedBuffs.splice(i, 1);
          } else if (!b.sourceRole && b.enabled) {
            checkedBuffs.splice(
              i,
              1,
              { ...b, sourceRole: 'teammate1' },
              { ...b, sourceRole: 'teammate2' },
            );
          }
        }
        if (conditionalStacks[setId] !== undefined) {
          const prevStacks = conditionalStacks[setId];
          delete conditionalStacks[setId];
          for (const r of ['teammate1', 'teammate2'] as const) {
            const hasTeamEntry = checkedBuffs.some(
              (b) => isSetBuffId(b.id, setId) && b.sourceRole === r,
            );
            if (!hasTeamEntry) {
              checkedBuffs.push({ id: setId, enabled: true, stacks: prevStacks, sourceRole: r });
            }
          }
        }
      } else {
        const filtered = checkedBuffs.filter(
          (b) => !(isSetBuffId(b.id, setId) && b.sourceRole === 'mainDps'),
        );
        checkedBuffs.length = 0;
        checkedBuffs.push(
          { id: setId, enabled: true, stacks: userOverride, sourceRole: 'mainDps' },
          ...filtered,
        );
      }
      continue;
    }

    const hasMainEnabled = checkedBuffs.some(
      (b) => b.enabled && isSetBuffId(b.id, setId) && (!b.sourceRole || b.sourceRole === 'mainDps'),
    );
    const hasCondStack = conditionalStacks[setId] !== undefined;
    if (!hasMainEnabled && !hasCondStack) {
      const maxS = getSetMaxStacks(setId);
      checkedBuffs.unshift({ id: setId, enabled: true, stacks: maxS, sourceRole: 'mainDps' });
    }
  }

  // 2. Conditional soul passives for mainDps when soul slot is unlocked (or explicitly requested)
  const assumeSouls = config.assumeConditionalSoulPassives ?? !config.lockedSlots.soul;
  if (assumeSouls) {
    for (const s of dataset.souls) {
      const gradeIds = new Set(s.grades.map((g) => g.id));
      const isSoulId = (id: string) => id === `soul-${s.id}` || id === s.id || gradeIds.has(id);
      const explicitDisabled = checkedBuffs.some(
        (b) => isSoulId(b.id) && b.sourceRole === 'mainDps' && !b.enabled,
      );
      const alreadyEnabled = checkedBuffs.some(
        (b) => isSoulId(b.id) && b.enabled && (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
      if (!explicitDisabled && !alreadyEnabled) {
        checkedBuffs.push({ id: `soul-${s.id}`, enabled: true, sourceRole: 'mainDps' });
      }
    }
  }

  // 3. Optional conditional affixes for mainDps
  if (config.assumeConditionalAffixes) {
    for (const affixId of CONDITIONAL_AFFIX_IDS) {
      const explicitDisabled = checkedBuffs.some(
        (b) =>
          (b.id === `affix-${affixId}` || b.id === affixId) &&
          b.sourceRole === 'mainDps' &&
          !b.enabled,
      );
      const zeroStack =
        conditionalStacks[`affix-${affixId}`] === 0 || conditionalStacks[affixId] === 0;
      const alreadyEnabled = checkedBuffs.some(
        (b) =>
          (b.id === `affix-${affixId}` || b.id === affixId) &&
          b.enabled &&
          (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
      if (!explicitDisabled && !zeroStack && !alreadyEnabled) {
        checkedBuffs.push({ id: `affix-${affixId}`, enabled: true, sourceRole: 'mainDps' });
      }
    }
  }

  return {
    ...base,
    checkedBuffs,
    conditionalStacks,
  };
}

// ============================================================================
// Bit-for-Bit Fast Evaluator Precompilation
// ============================================================================

const MODE_BASE_ADD = 0;
const MODE_PCT = 1;
const MODE_FIXED_ADD = 2;

const MOD_STRIDE = 128;
const MOD_SHIFT = 7;

const CLAMP_NONE = 0;
const CLAMP_NON_NEG = 1;
const CLAMP_DMG_BONUS = 2;
const CLAMP_RES_RED = 3;
const CLAMP_CRIT_RED = 4;
const CLAMP_HP = 5;
const F32_095 = Math.fround(0.95);

function fr(x: number): number {
  return Math.fround(x);
}

function fadd(a: number, b: number): number {
  return Math.fround(Math.fround(a) + Math.fround(b));
}

function fsub(a: number, b: number): number {
  return Math.fround(Math.fround(a) - Math.fround(b));
}

function fmul(a: number, b: number): number {
  return Math.fround(Math.fround(a) * Math.fround(b));
}

function fdiv(a: number, b: number): number {
  return Math.fround(Math.fround(a) / Math.fround(b));
}

function ftrunc(x: number): number {
  const f = Math.fround(x);
  if (!Number.isFinite(f)) return 0;
  const r = Math.trunc(f);
  return r === 0 ? 0 : r;
}

function fclamp(x: number, min: number, max: number): number {
  let f = Math.fround(x);
  const fMin = Math.fround(min);
  if (f < fMin) f = fMin;
  const fMax = Math.fround(max);
  if (f > fMax) f = fMax;
  return f;
}

function fbankersRound(x: number): number {
  const f = Math.fround(x);
  if (!Number.isFinite(f) || f === 0) return 0;
  const sign = f < 0 ? -1 : 1;
  const abs = Math.abs(f);
  const floorVal = Math.floor(abs);
  const frac = abs - floorVal;
  let roundedAbs: number;
  if (frac > 0.5) roundedAbs = floorVal + 1;
  else if (frac < 0.5) roundedAbs = floorVal;
  else roundedAbs = floorVal % 2 === 0 ? floorVal : floorVal + 1;
  const result = sign * roundedAbs;
  return result === 0 ? 0 : result;
}

function finishTrack1Damage(
  preCritAcc: number,
  cf: number,
  lvSuppress: number,
  counterZone: number,
  specialIndepMult: number,
  baseBreakZone: number,
  nonOdBreakZone: number,
): number {
  let acc = fmul(preCritAcc, cf);
  acc = fmul(acc, lvSuppress);
  acc = fmul(acc, counterZone);
  if (acc < 1.0) acc = 1.0;
  acc = fmul(acc, specialIndepMult);
  acc = fmul(fmul(acc, baseBreakZone), nonOdBreakZone);
  return fbankersRound(acc);
}

function finishTrack2Damage(
  baseAcc: number,
  cf: number,
  elemZone: number,
  genZone: number,
  masteryOd: number,
  lvSuppress: number,
  counterZone: number,
  specialIndepMult: number,
  baseBreakZone: number,
): number {
  let acc = fmul(baseAcc, cf);
  acc = fmul(acc, elemZone);
  acc = fmul(acc, genZone);
  acc = fmul(acc, masteryOd);
  acc = fmul(acc, lvSuppress);
  acc = fmul(acc, counterZone);
  if (acc < 1.0) acc = 1.0;
  acc = fmul(acc, specialIndepMult);
  acc = fmul(acc, baseBreakZone);
  return fbankersRound(acc);
}

function classifyClampKind(attrId: string): number {
  switch (attrId) {
    case '1':
    case '3':
    case '7':
    case '8':
    case '202':
    case '222':
    case '229':
    case '230':
    case '231':
      return CLAMP_NON_NEG;
    case '5':
      return CLAMP_HP;
    case '21':
    case '23':
    case '24':
    case '51':
    case '52':
    case '53':
    case '54':
    case '55':
    case '56':
    case '57':
    case '58':
    case '59':
    case '60':
    case '125':
    case '127':
    case '129':
    case '131':
    case '133':
      return CLAMP_DMG_BONUS;
    case '22':
    case '61':
    case '62':
    case '63':
    case '64':
    case '65':
    case '66':
    case '67':
    case '68':
    case '69':
    case '70':
      return CLAMP_RES_RED;
    case '101':
    case '102':
      return CLAMP_CRIT_RED;
    default:
      return CLAMP_NONE;
  }
}

function clampFast(kind: number, rawValue: number, isHpSnapshot: boolean): number {
  const f = Math.fround(rawValue);
  switch (kind) {
    case CLAMP_NON_NEG:
      return f < 0 ? 0 : f;
    case CLAMP_DMG_BONUS:
      return f < -1.0 ? -1.0 : f;
    case CLAMP_RES_RED:
      if (f < -1.0) return -1.0;
      return f > F32_095 ? F32_095 : f;
    case CLAMP_CRIT_RED:
      return f > F32_095 ? F32_095 : f;
    case CLAMP_HP:
      return isHpSnapshot ? f : ftrunc(f);
    default:
      return f;
  }
}

interface CompiledMod {
  attrIdx: number;
  mode: number;
  value: number;
  tagMask: number;
}

interface CompiledAffixStat {
  attrIdx: number;
  isPct: boolean;
  value: number;
}

interface CompiledEquipRef {
  slot: EquipSlot;
  cand: EquipCandidate | null;
  setIdx: number;
  mainPctIdx: Int32Array;
  mainPctVal: Float32Array;
  mainFixIdx: Int32Array;
  mainFixVal: Float32Array;
  affixIdxList: Int32Array;
  affixLvList: Int32Array;
}

interface CompiledSoulRef {
  cand: SoulCandidate;
  heroStage1: Float32Array;
  stage2PctIdx: Int32Array;
  stage2PctVal: Float32Array;
  stage2FixIdx: Int32Array;
  stage2FixVal: Float32Array;
  passiveHeroMods: CompiledMod[];
  passivePetMods: CompiledMod[];
  passiveEnemyMods: CompiledMod[];
}

interface CompiledHeroGroup {
  tagMask: number;
  basisAttrIdx: number;
  elemDmgAttrIdx: number;
  hasNormal: boolean;
  hasHeavy: boolean;
  hasSkill: boolean;
  hasPlunge: boolean;
  hasUlt: boolean;
  damageType: number;
  canCrit: boolean;
  hitCount: number;
  skillMult: number;
  flatDmg: number;
  attackerLevel: number;
  atkLevelBase: number;
  worldConflictMult: number;
  partMult: number;
  lvSuppress: number;
  counterCoeff: number;
  counterZone: number;
  isBroken: boolean;
  baseBreakZone: number;
  nonOdBreakZone: number;
  elemWeight: number;
  enemyStaticDef3: number;
  enemyStaticElemRes3: number;
  enemyStaticGenDmgRed3: number;
  enemyStaticCritRed3: number;
  enemyStaticCritDmgRed3: number;
  enemyResAttrIdx: number;
  elem: ElementName;
  reusePrevEnv: boolean;
}

interface CompiledComboAction {
  kind: 'hero' | 'pet' | 'special' | 'coop' | 'counterParry';
  entry: ComboEntry;
  count: number;
  hitMult: number;
  coopTagMask: number;
  coopHasNormal: boolean;
  coopHasHeavy: boolean;
  coopHasSkill: boolean;
  coopHasPlunge: boolean;
  coopHasUlt: boolean;
  coopEnemyStaticDef3: number;
  coopEnemyStaticFireRes3: number;
  coopEnemyStaticGenRed3: number;
  coopEnemyStaticCritRed3: number;
  coopEnemyStaticBreakBase3: number;
  coopEnemyStaticNonOdBreak3: number;
  groups: CompiledHeroGroup[];
}

interface CompiledMainHeroConv {
  def: HeroConversionDef;
  srcIdx: number;
  stacks: number;
  targetAttrIndices: number[];
  injectsToMainDps: boolean;
  injectsToMainPet: boolean;
}

interface CompiledMainPetConv {
  def: PetConversionDef;
  srcIdx: number;
  skillLv: number;
  stacks: number;
  targetAttrIdx: number;
  injectsToMainDps: boolean;
  injectsToMainPet: boolean;
  injectsToEnemy: boolean;
  readsMainHeroDefOnly: boolean;
}

interface CompiledEvaluator {
  effectiveTeam: TeamConfig;
  frozenEnv: FrozenTeamEnv;
  staticEnemyPool: ScopedStage3Pool;
  enemySnap: ResolvedEnemySnapshot;
  targetMode: 'single' | 'combo';
  sortMetric: 'expected' | 'crit' | 'nonCrit';
  minCritRate?: number;
  minHp?: number;
  minDef?: number;
  minOverdrive?: number;
  idxToAttrId: string[];
  attrToIdx: Map<string, number>;
  numAttrs: number;

  affixIdsAsc: string[];
  affixIdToIdx: Map<string, number>;
  affixMaxLevel: Int32Array;
  affixUncondByLv: CompiledAffixStat[][][];
  affixCondByLv: CompiledMod[][][];
  lockedAffixOverrides: Array<[number, number]>;

  setIdsAsc: string[];
  setIdToIdx: Map<string, number>;
  set2pcStats: CompiledAffixStat[][];
  set4pcHeroMods: CompiledMod[][];
  set4pcPetMods: CompiledMod[][];
  set4pcEnemyMods: CompiledMod[][];

  favPctIdx: Int32Array;
  favPctVal: Float32Array;
  favFixIdx: Int32Array;
  favFixVal: Float32Array;
  customPctIdx: Int32Array;
  customPctVal: Float32Array;
  customFixIdx: Int32Array;
  customFixVal: Float32Array;
  bondFeedback: Float32Array;

  hasMainPet: boolean;
  petRequiresUpdate: boolean;
  petBondRatio: number;
  petDecayFactor: number;
  petBaseScaled: Float32Array;
  petFixed2: Float32Array;
  petStage2Template: Float32Array;

  extHeroMods: CompiledMod[];
  extPetMods: CompiledMod[];
  extEnemyMods: CompiledMod[];
  heroCatalogMods: CompiledMod[];
  petHeroCatalogMods: CompiledMod[];
  enemyCatalogMods: CompiledMod[];
  petAuraHeroMods: CompiledMod[];
  petAuraPetMods: CompiledMod[];
  petAuraEnemyMods: CompiledMod[];
  heroSpecialIndepMult: number;
  petSpecialIndepMult: number;

  mainHeroConvs: CompiledMainHeroConv[];
  mainPetConvs: CompiledMainPetConv[];
  bug3DefSlope: number;
  hasDynamicEnemyMod: boolean;

  actions: CompiledComboAction[];
  enemyStaticGlobalCritRed3: number;
  enemyBaseDef: number;
  enemyGenericDmgRedOverride: number;
  enemyCritResOverride: number;
  enemyCritDmgRedOverride: number;
  enemyBaseBreakVulnBonus: number;
  enemyNonOdBreakVuln: number;
  enemyElementResOverrides: Partial<Record<ElementName, number>>;

  compiledSouls: CompiledSoulRef[];
  bugToggles: BugToggles;
  attrClampKind: Uint8Array;
  idxATK: number;
  idxDEF: number;
  idxHP: number;
  idxOD: number;
  idxCR: number;
  idxCD: number;
  idxOdCR: number;
  idxGen: number;
  idxNorm: number;
  idxHeavy: number;
  idxSkill: number;
  idxPlunge: number;
  idxUlt: number;
  idxFlatPen: number;
  idxPctPen: number;
  idxCounterDmg: number;
  idxEnemyDef: number;
  idxEnemyGenRed: number;
  idxEnemyCritRed: number;
  idxEnemyCritDmgRed: number;
  idxEnemyBreakBase: number;
  idxEnemyNonOdBreak: number;
  petInheritedIdx: number[];
}

function getActionTagBitmask(tags: readonly string[], tagToBit: Map<string, number>): number {
  if (tags.length === 0) return 0;
  let mask = 0;
  for (const t of tags) {
    let bit = tagToBit.get(t);
    if (bit === undefined) {
      const idx = tagToBit.size;
      if (idx >= 30) continue;
      bit = 1 << idx;
      tagToBit.set(t, bit);
    }
    mask |= bit;
  }
  return mask;
}

function compileModifiers(
  mods: readonly TaggedModifier[],
  ensureAttr: (id: string) => number,
  tagToBit: Map<string, number>,
): CompiledMod[] {
  const out: CompiledMod[] = [];
  for (const m of mods) {
    out.push({
      attrIdx: ensureAttr(m.attrId),
      mode: m.injectMode === 'baseAdd' ? MODE_BASE_ADD : m.injectMode === 'pct' ? MODE_PCT : MODE_FIXED_ADD,
      value: m.value,
      tagMask: getActionTagBitmask(m.requiredTags, tagToBit),
    });
  }
  return out;
}

function resolvePetConvSkillLv(
  petConfig: NonNullable<HeroBuildConfig['pet']>,
  conv: PetConversionDef,
  explicitLevel?: number,
): number {
  if (conv.levels.length <= 1) return 1;
  if (explicitLevel !== undefined) {
    return Math.max(1, Math.min(conv.levels.length, Math.trunc(explicitLevel)));
  }
  if (petConfig.skillLevels?.[conv.petSkillId] !== undefined) {
    return Math.max(1, Math.min(conv.levels.length, Math.trunc(petConfig.skillLevels[conv.petSkillId])));
  }
  const pet = getPet(petConfig.petId);
  if (!pet) return 1;
  const allNodes = pet.pulseStages.flatMap((s) => s.nodes);
  const pulseCount = Math.max(0, Math.min(allNodes.length, Math.trunc(petConfig.pulseNodes)));
  const bonus = pulseCount > 0 ? allNodes[pulseCount - 1].cumulativeSkillLevels : 0;
  return Math.max(1, Math.min(conv.levels.length, 1 + bonus));
}

function createEmptyFrozenProbe(baseTeam: TeamConfig, enemy: OptimizerConfig['enemyConfig']): FrozenTeamEnv {
  return {
    teamConfig: {
      ...baseTeam,
      teammate1: null,
      teammate2: null,
    },
    enemyConfig: enemy,
    externalHeroPool: createEmptyScopedPool(),
    externalPetPool: createEmptyScopedPool(),
    enemyPool: createEmptyScopedPool(),
    staticTeamConversions: [],
    teammate1Stage2: null,
    teammate2Stage2: null,
    teammate1PetStage2: null,
    teammate2PetStage2: null,
    enemyBaseDef: enemy.defOverride ?? 0,
    enemyElements: enemy.elementsOverride ?? [],
    enemyMaxPoise: enemy.maxPoiseOverride ?? 0,
    enemyLevel: enemy.level,
  };
}

function compileEvaluator(
  config: OptimizerConfig,
  effectiveTeam: TeamConfig,
  frozenEnv: FrozenTeamEnv,
  candidates: PrunedSlotCandidates,
): CompiledEvaluator {
  const mainDps = effectiveTeam.mainDps;
  const hero = getHero(mainDps.heroId);
  if (!hero) {
    throw new Error(`[optimizer] Unknown heroId: ${mainDps.heroId}`);
  }

  const entries: ComboEntry[] =
    config.targetMode === 'single'
      ? config.singleEntry
        ? [config.singleEntry]
        : []
      : (config.comboEntries ?? []);

  if (entries.length === 0) {
    throw new Error(
      config.targetMode === 'single'
        ? '[optimizer] singleEntry is required when targetMode is "single".'
        : '[optimizer] comboEntries must be non-empty when targetMode is "combo".',
    );
  }

  const attrToIdx = new Map<string, number>();
  const idxToAttrId: string[] = [];
  const ensureAttr = (attrId: string): number => {
    const existing = attrToIdx.get(attrId);
    if (existing !== undefined) return existing;
    const idx = idxToAttrId.length;
    idxToAttrId.push(attrId);
    attrToIdx.set(attrId, idx);
    return idx;
  };

  for (const core of [
    ATTR_ID.ATK,
    ATTR_ID.DEF,
    ATTR_ID.HP,
    ATTR_ID.CRIT_RATE,
    ATTR_ID.CRIT_DMG,
    ATTR_ID.GEN_DMG_BONUS,
    ATTR_ID.NORMAL_DMG_BONUS,
    ATTR_ID.HEAVY_DMG_BONUS,
    ATTR_ID.SKILL_DMG_BONUS,
    ATTR_ID.PLUNGE_DMG_BONUS,
    ATTR_ID.ULT_DMG_BONUS,
    ATTR_ID.DEF_PEN_FLAT,
    ATTR_ID.DEF_PEN_PCT,
    ATTR_ID.OVERDRIVE,
    ATTR_ID.OVERDRIVE_CRIT_RATE,
    ATTR_ID.COUNTER_DMG_MULT,
    ATTR_ID.BREAK_VALUE,
    ATTR_ID.BREAK_EFF,
    ATTR_ID.BREAK_VULN_BASE,
    ATTR_ID.NON_OD_BREAK_VULN,
  ]) {
    ensureAttr(core);
  }

  const tagToBit = new Map<string, number>();

  // 1. Probe heroCatalog + petAuras without external pools, sets, affixes, souls, or conversions
  const heroCatalogProbeEnv = createEmptyFrozenProbe(
    {
      ...effectiveTeam,
      mainDps: { ...mainDps, equips: {}, soul: null },
      checkedBuffs: effectiveTeam.checkedBuffs.filter(
        (b) => b.enabled && !b.id.startsWith('conv-') && !b.id.startsWith('soul-'),
      ),
    },
    config.enemyConfig,
  );
  const catalogProbeRes = evaluateMainDpsWithFrozenEnv(heroCatalogProbeEnv, {}, null);
  const heroCatalogRawMods = catalogProbeRes.heroPool.modifiers.filter(
    (m) =>
      !m.sourceLabel?.startsWith('conv-') &&
      !m.sourceLabel?.startsWith('petAura:') &&
      !m.sourceLabel?.startsWith('factor:'),
  );
  const petHeroCatalogRawMods = catalogProbeRes.petPool.modifiers.filter(
    (m) =>
      !m.sourceLabel?.startsWith('conv-') &&
      !m.sourceLabel?.startsWith('petAura:') &&
      !m.sourceLabel?.startsWith('factor:'),
  );
  const enemyCatalogRawMods = catalogProbeRes.enemyPool.modifiers.filter(
    (m) =>
      !m.sourceLabel?.startsWith('conv-') &&
      !m.sourceLabel?.startsWith('petAura:') &&
      !m.sourceLabel?.startsWith('factor:'),
  );
  const petAuraHeroRawMods = catalogProbeRes.heroPool.modifiers.filter(
    (m) => m.sourceLabel?.startsWith('petAura:') || m.sourceLabel?.startsWith('factor:'),
  );
  const petAuraPetRawMods = catalogProbeRes.petPool.modifiers.filter(
    (m) => m.sourceLabel?.startsWith('petAura:') || m.sourceLabel?.startsWith('factor:'),
  );
  const petAuraEnemyRawMods = catalogProbeRes.enemyPool.modifiers.filter(
    (m) => m.sourceLabel?.startsWith('petAura:') || m.sourceLabel?.startsWith('factor:'),
  );

  // 2. Compile 2pc and 4pc set effects
  const setIdsAsc = dataset.equipSets.map((s) => s.id).sort((a, b) => Number(a) - Number(b));
  const setIdToIdx = new Map<string, number>(setIdsAsc.map((id, i) => [id, i]));
  const set2pcStats: CompiledAffixStat[][] = setIdsAsc.map(() => []);
  const set4pcHeroMods: CompiledMod[][] = setIdsAsc.map(() => []);
  const set4pcPetMods: CompiledMod[][] = setIdsAsc.map(() => []);
  const set4pcEnemyMods: CompiledMod[][] = setIdsAsc.map(() => []);

  const dummyEquipsBySet = new Map<string, HeroBuildConfig['equips']>();
  for (const setId of setIdsAsc) {
    const eqSet = getEquipSet(setId);
    const twoPiece = eqSet?.effects.find((ef) => ef.pieces === 2);
    if (twoPiece && !twoPiece.conditional) {
      const idx = setIdToIdx.get(setId)!;
      for (const [attrId, rawVal] of Object.entries(twoPiece.attributes)) {
        if (rawVal === 0) continue;
        const pctBase = STAGE2_PCT_TO_BASE[attrId];
        if (pctBase) {
          set2pcStats[idx].push({ attrIdx: ensureAttr(pctBase), isPct: true, value: bpsToRatio(rawVal) });
        } else {
          const fixedBase = STAGE2_FIXED_TO_BASE[attrId];
          if (fixedBase) {
            set2pcStats[idx].push({ attrIdx: ensureAttr(fixedBase), isPct: false, value: f32(rawVal) });
          } else {
            const isRatio = dataset.attributes.heroAttributes.find((a) => a.id === attrId)?.ratio ?? false;
            set2pcStats[idx].push({
              attrIdx: ensureAttr(attrId),
              isPct: false,
              value: isRatio ? bpsToRatio(rawVal) : f32(rawVal),
            });
          }
        }
      }
    }

    const setEquips = dataset.equips.filter((e) => e.setId === setId);
    const probeEq: HeroBuildConfig['equips'] = {};
    for (const sl of [2, 3, 4, 5] as const) {
      const found = setEquips.find((e) => e.slot === sl);
      if (found) probeEq[sl] = { equipId: found.id, quality: 5, enhanceLevel: 0, star: 0 };
    }
    dummyEquipsBySet.set(setId, probeEq);
  }

  const setProbeEnv = createEmptyFrozenProbe(
    {
      ...effectiveTeam,
      mainDps: { ...mainDps, equips: {}, soul: null },
    },
    config.enemyConfig,
  );
  for (let sIdx = 0; sIdx < setIdsAsc.length; sIdx++) {
    const setId = setIdsAsc[sIdx];
    const probeEq = dummyEquipsBySet.get(setId);
    if (!probeEq || Object.keys(probeEq).length < 4) continue;
    const res = evaluateMainDpsWithFrozenEnv(setProbeEnv, probeEq, null);
    const label = `set4:${setId}`;
    set4pcHeroMods[sIdx] = compileModifiers(
      res.heroPool.modifiers.filter((m) => m.sourceLabel === label),
      ensureAttr,
      tagToBit,
    );
    set4pcPetMods[sIdx] = compileModifiers(
      res.petPool.modifiers.filter((m) => m.sourceLabel === label),
      ensureAttr,
      tagToBit,
    );
    set4pcEnemyMods[sIdx] = compileModifiers(
      res.enemyPool.modifiers.filter((m) => m.sourceLabel === label),
      ensureAttr,
      tagToBit,
    );
  }

  // 3. Compile unconditional & conditional affix levels
  const affixIdSet = new Set<string>();
  const lockedAffixOverridesRaw: Record<string, number> = {};
  for (const slot of [1, 2, 3, 4, 5] as const) {
    for (const cand of candidates.slots[slot]) {
      if (!cand) continue;
      for (const id of Object.keys(cand.affixContrib)) affixIdSet.add(id);
      if (cand.affixLevelOverrides) {
        for (const [id, lv] of Object.entries(cand.affixLevelOverrides)) {
          affixIdSet.add(id);
          lockedAffixOverridesRaw[id] = lv;
        }
      }
    }
  }
  const affixIdsAsc = [...affixIdSet].sort((a, b) => Number(a) - Number(b));
  const affixIdToIdx = new Map<string, number>(affixIdsAsc.map((id, i) => [id, i]));
  const affixMaxLevel = new Int32Array(affixIdsAsc.length);
  const affixUncondByLv: CompiledAffixStat[][][] = affixIdsAsc.map(() => []);
  const affixCondByLv: CompiledMod[][][] = affixIdsAsc.map(() => []);

  for (let aIdx = 0; aIdx < affixIdsAsc.length; aIdx++) {
    const affixId = affixIdsAsc[aIdx];
    const affix = getAffix(affixId);
    if (!affix) continue;
    affixMaxLevel[aIdx] = affix.maxLevel;
    affixUncondByLv[aIdx] = new Array(affix.maxLevel + 1);
    affixCondByLv[aIdx] = new Array(affix.maxLevel + 1);
    affixUncondByLv[aIdx][0] = [];
    affixCondByLv[aIdx][0] = [];

    const isCondAffix =
      affixId === '1014' ||
      affixId === '1015' ||
      CONDITIONAL_AFFIX_IDS.includes(affixId as (typeof CONDITIONAL_AFFIX_IDS)[number]);

    for (let lv = 1; lv <= affix.maxLevel; lv++) {
      const lvData = affix.levels.find((l) => l.level === lv) ?? affix.levels[lv - 1];
      const stats: CompiledAffixStat[] = [];
      if (lvData) {
        for (const [attrId, rawVal] of Object.entries(lvData.attributes)) {
          if (rawVal === 0) continue;
          const pctBase = STAGE2_PCT_TO_BASE[attrId];
          if (pctBase) {
            stats.push({ attrIdx: ensureAttr(pctBase), isPct: true, value: bpsToRatio(rawVal) });
          } else {
            const fixedBase = STAGE2_FIXED_TO_BASE[attrId];
            if (fixedBase) {
              stats.push({ attrIdx: ensureAttr(fixedBase), isPct: false, value: f32(rawVal) });
            } else {
              const isRatio =
                dataset.attributes.heroAttributes.find((a) => a.id === attrId)?.ratio ?? false;
              stats.push({
                attrIdx: ensureAttr(attrId),
                isPct: false,
                value: isRatio ? bpsToRatio(rawVal) : f32(rawVal),
              });
            }
          }
        }
      }
      affixUncondByLv[aIdx][lv] = stats;

      if (isCondAffix) {
        const probeRes = evaluateMainDpsWithFrozenEnv(
          setProbeEnv,
          {
            2: {
              equipId: '1460111',
              quality: 5,
              enhanceLevel: 0,
              star: 0,
              affixLevelOverrides: { [affixId]: lv },
            },
          },
          null,
        );
        affixCondByLv[aIdx][lv] = compileModifiers(
          probeRes.heroPool.modifiers.filter((m) => m.sourceLabel === `affix:${affixId}`),
          ensureAttr,
          tagToBit,
        );
      } else {
        affixCondByLv[aIdx][lv] = [];
      }
    }
  }

  const lockedAffixOverrides: Array<[number, number]> = [];
  for (const [id, lv] of Object.entries(lockedAffixOverridesRaw)) {
    const idx = affixIdToIdx.get(id);
    if (idx !== undefined) lockedAffixOverrides.push([idx, lv]);
  }

  // 4. Probe soul passives & register all soul attributes BEFORE freezing numAttrs
  const soulProbeEnv = createEmptyFrozenProbe(
    {
      ...effectiveTeam,
      mainDps: { ...mainDps, equips: {}, soul: null },
    },
    config.enemyConfig,
  );
  const rawSoulProbes = candidates.souls.map((scItem) => {
    for (const [id] of scItem.stage1Adds) ensureAttr(id);
    for (const [id] of scItem.stage2Pct2) ensureAttr(id);
    for (const [id] of scItem.stage2Fixed2) ensureAttr(id);
    let passiveHeroMods: CompiledMod[] = [];
    let passivePetMods: CompiledMod[] = [];
    let passiveEnemyMods: CompiledMod[] = [];
    if (scItem.config) {
      const r = evaluateMainDpsWithFrozenEnv(soulProbeEnv, {}, scItem.config);
      const label = `soul:${scItem.config.soulId}`;
      passiveHeroMods = compileModifiers(
        r.heroPool.modifiers.filter((m) => m.sourceLabel === label),
        ensureAttr,
        tagToBit,
      );
      passivePetMods = compileModifiers(
        r.petPool.modifiers.filter((m) => m.sourceLabel === label),
        ensureAttr,
        tagToBit,
      );
      passiveEnemyMods = compileModifiers(
        r.enemyPool.modifiers.filter((m) => m.sourceLabel === label),
        ensureAttr,
        tagToBit,
      );
    }
    return { scItem, passiveHeroMods, passivePetMods, passiveEnemyMods };
  });

  // 5. Register all attributes touched by favorability, custom buffs, pools, conversions
  for (const fav of hero.favorability) {
    for (const attrId of Object.keys(fav.attributes)) {
      ensureAttr(STAGE2_PCT_TO_BASE[attrId] ?? STAGE2_FIXED_TO_BASE[attrId] ?? attrId);
    }
  }
  for (const cb of effectiveTeam.customBuffs) ensureAttr(cb.attrId);
  for (const m of frozenEnv.externalHeroPool.modifiers) ensureAttr(m.attrId);
  for (const m of frozenEnv.externalPetPool.modifiers) ensureAttr(m.attrId);
  for (const m of frozenEnv.enemyPool.modifiers) ensureAttr(m.attrId);
  for (const m of heroCatalogRawMods) ensureAttr(m.attrId);
  for (const m of petHeroCatalogRawMods) ensureAttr(m.attrId);
  for (const m of enemyCatalogRawMods) ensureAttr(m.attrId);
  for (const m of petAuraHeroRawMods) ensureAttr(m.attrId);
  for (const m of petAuraPetRawMods) ensureAttr(m.attrId);
  for (const m of petAuraEnemyRawMods) ensureAttr(m.attrId);

  const extHeroMods = compileModifiers(frozenEnv.externalHeroPool.modifiers, ensureAttr, tagToBit);
  const extPetMods = compileModifiers(frozenEnv.externalPetPool.modifiers, ensureAttr, tagToBit);
  const extEnemyMods = compileModifiers(frozenEnv.enemyPool.modifiers, ensureAttr, tagToBit);
  const heroCatalogMods = compileModifiers(heroCatalogRawMods, ensureAttr, tagToBit);
  const petHeroCatalogMods = compileModifiers(petHeroCatalogRawMods, ensureAttr, tagToBit);
  const enemyCatalogMods = compileModifiers(enemyCatalogRawMods, ensureAttr, tagToBit);
  const petAuraHeroMods = compileModifiers(petAuraHeroRawMods, ensureAttr, tagToBit);
  const petAuraPetMods = compileModifiers(petAuraPetRawMods, ensureAttr, tagToBit);
  const petAuraEnemyMods = compileModifiers(petAuraEnemyRawMods, ensureAttr, tagToBit);

  // 6. Active mainDps hero conversions, mainDps.pet conversions, and live Bug 3
  const toggles = resolveBugToggles(effectiveTeam);
  const mainHeroConvs: CompiledMainHeroConv[] = [];
  const heroConvDefs = resolveHeroConversionDefsForHero(mainDps.heroId, mainDps.constellation);
  const BUFF_TO_CONV: Record<string, string[]> = {
    'hb-101014-t1': ['conv-hero-lanxiangzi-passive-base', 'conv-hero-lanxiangzi-passive-g6'],
    'hb-107002-q': [
      'conv-hero-misha-ult-wood-base',
      'conv-hero-misha-ult-wind-base',
      'conv-hero-misha-ult-wood-g4',
      'conv-hero-misha-ult-wind-g4',
    ],
    'hb-107002-t1': ['conv-hero-misha-passive-wood', 'conv-hero-misha-passive-wind'],
    'hb-108002-e': ['conv-hero-luluka-skill-critrate'],
    'hb-108002-t1': ['conv-hero-luluka-passive-critdmg-base', 'conv-hero-luluka-passive-critdmg-g6'],
    'hb-108005-assist': ['conv-hero-katalu-assist-base', 'conv-hero-katalu-assist-g6'],
    'hb-199008-c2': ['conv-hero-fengtang-g2'],
  };
  for (const hc of heroConvDefs) {
    const checked =
      effectiveTeam.checkedBuffs.find(
        (b) => b.enabled && b.id === hc.id && (!b.sourceRole || b.sourceRole === 'mainDps'),
      ) ??
      effectiveTeam.checkedBuffs.find(
        (b) =>
          b.enabled &&
          (!b.sourceRole || b.sourceRole === 'mainDps') &&
          BUFF_TO_CONV[b.id]?.includes(hc.id),
      );
    if (!checked) continue;
    const stacks = checked.stacks ?? hc.maxStacks;
    const targetRole = checked.targetRole ?? 'mainDps';
    const injectsToMainDps =
      hc.scope === 'allAllies' ||
      hc.scope === 'mainControl' ||
      (hc.scope === 'buffHolder' && targetRole === 'mainDps');
    const injectsToMainPet = hc.scope === 'allAllies' && Boolean(mainDps.pet);
    mainHeroConvs.push({
      def: hc,
      srcIdx: ensureAttr(hc.sourceAttrId),
      stacks,
      targetAttrIndices: hc.targetAttrIds.map((id) => ensureAttr(id)),
      injectsToMainDps,
      injectsToMainPet,
    });
  }

  const mainPetConvs: CompiledMainPetConv[] = [];
  if (mainDps.pet && mainDps.pet.mode !== 'arena') {
    for (const pc of resolvePetConversionDefsForPet(mainDps.pet.petId)) {
      const checked = effectiveTeam.checkedBuffs.find(
        (b) =>
          b.enabled &&
          (b.id === pc.id || b.id === pc.petSkillId) &&
          (!b.sourceRole || b.sourceRole === 'mainDps'),
      );
      if (!checked) continue;
      const skillLv = resolvePetConvSkillLv(mainDps.pet, pc, checked.level);
      const stacks = checked.stacks ?? pc.maxStacks;

      if (pc.bugId === 'bug-3-puyilong-reads-target-def' && isBugActive(pc.bugId, toggles)) {
        const targetElem = pc.targetElement ?? '地';
        if (resolveHeroElements(mainDps.heroId).includes(targetElem)) {
          mainPetConvs.push({
            def: pc,
            srcIdx: ensureAttr(ATTR_ID.DEF),
            skillLv,
            stacks,
            targetAttrIdx: ensureAttr(pc.targetAttrId),
            injectsToMainDps: true,
            injectsToMainPet: false,
            injectsToEnemy: false,
            readsMainHeroDefOnly: true,
          });
        }
        continue;
      }

      const heroMatchesElem =
        !pc.targetElement ||
        pc.targetElement === '无' ||
        resolveHeroElements(mainDps.heroId).includes(pc.targetElement);
      const injectsToMainDps =
        pc.scope === 'allAllies' ||
        pc.scope === 'fieldAllies' ||
        pc.scope === 'otherAllies' ||
        pc.scope === 'selfAndPartner' ||
        ((pc.scope === 'elementAllies' ||
          pc.scope === 'elementPartner' ||
          pc.scope === 'selfAndElementPartner') &&
          heroMatchesElem);
      const injectsToMainPet =
        pc.scope === 'allAllies' ||
        pc.scope === 'fieldAllies' ||
        pc.scope === 'selfAndPartner' ||
        pc.scope === 'selfAndElementPartner' ||
        pc.scope === 'self' ||
        (pc.scope === 'elementAllies' &&
          (!pc.targetElement ||
            pc.targetElement === '无' ||
            (getPet(mainDps.pet.petId)?.elements.includes(pc.targetElement) ?? false)));
      const injectsToEnemy = pc.scope === 'enemy';
      mainPetConvs.push({
        def: pc,
        srcIdx: ensureAttr(pc.sourceAttrId),
        skillLv,
        stacks,
        targetAttrIdx: ensureAttr(pc.targetAttrId),
        injectsToMainDps,
        injectsToMainPet,
        injectsToEnemy,
        readsMainHeroDefOnly: false,
      });
    }
  }

  let bug3DefSlope = 0;
  if (isBugActive('bug-3-puyilong-reads-target-def', toggles)) {
    for (const tRole of ['teammate1', 'teammate2'] as const) {
      const tHero = tRole === 'teammate1' ? effectiveTeam.teammate1 : effectiveTeam.teammate2;
      const tPet = tHero?.pet;
      if (!tPet) continue;
      const pConvs = resolvePetConversionDefsForPet(tPet.petId).filter(
        (c) => c.bugId === 'bug-3-puyilong-reads-target-def',
      );
      if (pConvs.length === 0) continue;
      const checked = effectiveTeam.checkedBuffs.find(
        (b) =>
          b.enabled &&
          (b.id === pConvs[0].id || b.id === pConvs[0].petSkillId) &&
          (!b.sourceRole || b.sourceRole === tRole),
      );
      if (!checked) continue;
      if (resolveHeroElements(mainDps.heroId).includes('地')) {
        bug3DefSlope = f32Add(bug3DefSlope, 0.3);
      }
    }
  }

  const hasDynamicEnemyMod =
    mainPetConvs.some((c) => c.injectsToEnemy) ||
    set4pcEnemyMods.some((m) => m.length > 0) ||
    rawSoulProbes.some((s) => s.passiveEnemyMods.length > 0);

  const staticEnemyPool = createEmptyScopedPool();
  staticEnemyPool.modifiers = [
    ...frozenEnv.enemyPool.modifiers,
    ...enemyCatalogRawMods,
    ...petAuraEnemyRawMods,
  ];

  // 7. Compile objective actions (expanding any triggered overdrive sub-actions cleanly)
  const enemySnap = resolveEnemySnapshot(config.enemyConfig);
  const actions: CompiledComboAction[] = [];
  let hasPetAction = false;

  const expandedEntries: ComboEntry[] = [];
  for (const rawEntry of entries) {
    expandedEntries.push(rawEntry);
    if (rawEntry.actor === 'hero' && !rawEntry.specialAction && rawEntry.includeTriggeredOverdrive) {
      const plan = resolveComboEntryOverdrivePlan(mainDps.heroId, rawEntry, mainDps.constellation);
      const baseCount = Math.max(0, rawEntry.count);
      for (const item of plan) {
        const subCount = baseCount * Math.max(1, Math.trunc(item.count));
        expandedEntries.push({
          id: `${rawEntry.id}__od_${item.element}`,
          actor: 'hero',
          memberRole: rawEntry.memberRole,
          skillId: rawEntry.skillId,
          skillLevel: rawEntry.skillLevel,
          count: subCount,
          specialAction: 'overdriveBurst',
          specialElement: item.element,
          specialStacks: item.stacks,
        });
        if (item.includeFollowup && item.element === '火') {
          expandedEntries.push({
            id: `${rawEntry.id}__od_fireburn`,
            actor: 'hero',
            memberRole: rawEntry.memberRole,
            skillId: rawEntry.skillId,
            skillLevel: rawEntry.skillLevel,
            count: subCount,
            specialAction: 'fireOverdriveBurn',
            specialElement: '火',
            specialStacks: item.stacks,
          });
        } else if (item.includeFollowup && item.element === '光') {
          expandedEntries.push({
            id: `${rawEntry.id}__od_lighttrue`,
            actor: 'hero',
            memberRole: rawEntry.memberRole,
            skillId: rawEntry.skillId,
            skillLevel: rawEntry.skillLevel,
            count: subCount,
            specialAction: 'lightOverdriveTrue',
            specialElement: '无',
            specialStacks: item.stacks,
          });
        }
      }
    }
  }

  for (const entry of expandedEntries) {
    const count = Math.max(0, entry.count);
    if (entry.specialAction === 'counterParry') {
      actions.push({
        kind: 'counterParry',
        entry,
        count,
        hitMult: 1,
        coopTagMask: 0,
        coopHasNormal: false,
        coopHasHeavy: false,
        coopHasSkill: false,
        coopHasPlunge: false,
        coopHasUlt: false,
        coopEnemyStaticDef3: 0,
        coopEnemyStaticFireRes3: 0,
        coopEnemyStaticGenRed3: 0,
        coopEnemyStaticCritRed3: 0,
        coopEnemyStaticBreakBase3: 0,
        coopEnemyStaticNonOdBreak3: 0,
        groups: [],
      });
      continue;
    }
    if (entry.specialAction === 'coop2p' || entry.specialAction === 'coop3p') {
      const coopTags = entry.actionTagsOverride ?? ['常规伤害', '火'];
      ensureAttr(ATTR_ID.ELEM_DMG_FIRE);
      ensureAttr(ATTR_ID.ELEM_RES_FIRE);
      actions.push({
        kind: 'coop',
        entry,
        count,
        hitMult: 1,
        coopTagMask: getActionTagBitmask(coopTags, tagToBit),
        coopHasNormal: coopTags.includes('普攻'),
        coopHasHeavy: coopTags.includes('重击'),
        coopHasSkill: coopTags.includes('星鸣技'),
        coopHasPlunge: coopTags.includes('下落攻击'),
        coopHasUlt: coopTags.includes('星决技'),
        coopEnemyStaticDef3: resolveStage3Attribute(ATTR_ID.DEF, enemySnap.baseDef, staticEnemyPool, coopTags),
        coopEnemyStaticFireRes3: resolveStage3Attribute(
          ATTR_ID.ELEM_RES_FIRE,
          enemySnap.elementResOverrides['火'] ?? 0,
          staticEnemyPool,
          coopTags,
        ),
        coopEnemyStaticGenRed3: resolveStage3Attribute(
          ATTR_ID.GEN_DMG_RED,
          enemySnap.genericDmgRedOverride,
          staticEnemyPool,
          coopTags,
        ),
        coopEnemyStaticCritRed3: resolveStage3Attribute(
          ATTR_ID.CRIT_RED,
          enemySnap.critResOverride,
          staticEnemyPool,
          coopTags,
        ),
        coopEnemyStaticBreakBase3: resolveStage3Attribute(
          ATTR_ID.BREAK_VULN_BASE,
          enemySnap.baseBreakVulnBonus,
          staticEnemyPool,
          coopTags,
        ),
        coopEnemyStaticNonOdBreak3: resolveStage3Attribute(
          ATTR_ID.NON_OD_BREAK_VULN,
          enemySnap.nonOdBreakVuln,
          staticEnemyPool,
          coopTags,
        ),
        groups: [],
      });
      continue;
    }
    if (entry.specialAction) {
      const element: ElementName = entry.specialElement ?? '火';
      const stacks = Math.max(1, Math.min(5, entry.specialStacks ?? 5));
      let actionTags: string[];
      let skillMult: number;
      let damageType: number;
      let hitMult = 1;
      let effectiveElement: ElementName = element;

      if (entry.specialAction === 'overdriveBurst') {
        damageType = 10;
        actionTags = entry.actionTagsOverride ?? ['超限', element];
        skillMult = f32Mul(OVERDRIVE_BURST_MULT_PER_STACK, stacks);
      } else if (entry.specialAction === 'fireOverdriveBurn') {
        damageType = 10;
        effectiveElement = '火';
        actionTags = entry.actionTagsOverride ?? ['火', '持续伤害'];
        skillMult = f32Mul(FIRE_OVERDRIVE_BURN_MULT_PER_STACK_PER_TICK, stacks);
        hitMult = entry.override?.hitCount ?? FIRE_OVERDRIVE_BURN_TICKS;
      } else if (entry.specialAction === 'lightMarkPeriodic') {
        damageType = 10;
        effectiveElement = '光';
        actionTags = entry.actionTagsOverride ?? ['常规伤害', '光'];
        skillMult = f32Mul(0.01, stacks);
      } else {
        damageType = 6;
        effectiveElement = '无';
        actionTags = entry.actionTagsOverride ?? ['真伤'];
        skillMult = f32Mul(LIGHT_OVERDRIVE_TRUE_MULT_PER_STACK, stacks);
      }

      const tagMask = getActionTagBitmask(actionTags, tagToBit);
      const elemDmgAttrId = ELEMENT_TO_DMG_ATTR[effectiveElement];
      const elemResAttrId = ELEMENT_TO_RES_ATTR[effectiveElement];
      const def3 = resolveStage3Attribute(ATTR_ID.DEF, enemySnap.baseDef, staticEnemyPool, actionTags);
      const elemRes3 = resolveStage3Attribute(
        elemResAttrId,
        enemySnap.elementResOverrides[effectiveElement] ?? 0,
        staticEnemyPool,
        actionTags,
      );
      const genDmgRed3 = resolveStage3Attribute(
        ATTR_ID.GEN_DMG_RED,
        enemySnap.genericDmgRedOverride,
        staticEnemyPool,
        actionTags,
      );
      const critRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_RED,
        enemySnap.critResOverride,
        staticEnemyPool,
        actionTags,
      );
      const critDmgRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_DMG_RED,
        enemySnap.critDmgRedOverride,
        staticEnemyPool,
        actionTags,
      );
      const extraBaseBreakVuln3 = resolveStage3Attribute(
        ATTR_ID.BREAK_VULN_BASE,
        enemySnap.baseBreakVulnBonus,
        staticEnemyPool,
        actionTags,
      );
      const nonOdBreakVuln3 = resolveStage3Attribute(
        ATTR_ID.NON_OD_BREAK_VULN,
        enemySnap.nonOdBreakVuln,
        staticEnemyPool,
        actionTags,
      );
      const baseCounter = computeCounterZone(effectiveElement, enemySnap.elements, 'standard', 0, 0, true);

      actions.push({
        kind: 'special',
        entry,
        count,
        hitMult,
        coopTagMask: 0,
        coopHasNormal: false,
        coopHasHeavy: false,
        coopHasSkill: false,
        coopHasPlunge: false,
        coopHasUlt: false,
        coopEnemyStaticDef3: 0,
        coopEnemyStaticFireRes3: 0,
        coopEnemyStaticGenRed3: 0,
        coopEnemyStaticCritRed3: 0,
        coopEnemyStaticBreakBase3: 0,
        coopEnemyStaticNonOdBreak3: 0,
        groups: [
          {
            tagMask,
            basisAttrIdx: ensureAttr(ATTR_ID.ATK),
            elemDmgAttrIdx: ensureAttr(elemDmgAttrId),
            hasNormal: actionTags.includes('普攻'),
            hasHeavy: actionTags.includes('重击'),
            hasSkill: actionTags.includes('星鸣技'),
            hasPlunge: actionTags.includes('下落攻击'),
            hasUlt: actionTags.includes('星决技'),
            damageType,
            canCrit: entry.canCrit !== false,
            hitCount: 1,
            skillMult: f32(entry.customMult ?? skillMult),
            flatDmg: 0,
            attackerLevel: mainDps.level,
            atkLevelBase: f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, mainDps.level)),
            worldConflictMult: f32(enemySnap.worldConflictModifier),
            partMult: f32(enemySnap.partMultiplier),
            lvSuppress: computeLevelSuppression(
              mainDps.level,
              enemySnap.level,
              true,
              enemySnap.stageExemptsLvPressure,
              enemySnap.levelSuppressionEnabled,
              'standard',
            ),
            counterCoeff: baseCounter.counterCoeff,
            counterZone: baseCounter.counterZone,
            isBroken: enemySnap.isBroken,
            baseBreakZone: enemySnap.isBroken
              ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, extraBaseBreakVuln3))
              : 1.0,
            nonOdBreakZone: enemySnap.isBroken ? f32Add(1.0, nonOdBreakVuln3) : 1.0,
            elemWeight: 1.0,
            enemyStaticDef3: def3,
            enemyStaticElemRes3: elemRes3,
            enemyStaticGenDmgRed3: genDmgRed3,
            enemyStaticCritRed3: critRed3,
            enemyStaticCritDmgRed3: critDmgRed3,
            enemyResAttrIdx: ensureAttr(elemResAttrId),
            elem: effectiveElement,
            reusePrevEnv: false,
          },
        ],
      });
      continue;
    }

    if (entry.actor === 'pet') {
      hasPetAction = true;
      const petCfg = mainDps.pet;
      if (!petCfg) {
        throw new Error('[optimizer] Companion pet is not configured on mainDps.');
      }
      const petData = getPet(petCfg.petId);
      const skill = petData?.battleSkills.find((s) => s.id === entry.skillId);
      if (!petData || !skill) {
        throw new Error(`[optimizer] Unknown pet skill ${entry.skillId} for pet ${petCfg.petId}`);
      }
      const skillLv = Math.max(
        1,
        Math.min(skill.maxLevel, Math.trunc(entry.override?.skillLevel ?? entry.skillLevel)),
      );
      const lvIdx = skillLv - 1;
      const duelOverrides =
        (getOverrides().skillOverrides.petDuelOverrides as Array<{
          petSkillId: string;
          mode: string;
          liveMultiplier: number;
        }>) ?? [];
      const selectedGroups =
        entry.groupIndices && entry.groupIndices.length > 0
          ? skill.groups.filter((g) => entry.groupIndices!.includes(g.index))
          : skill.groups.filter((g) => g.damageType !== 12 && g.damageType !== 5);
      const compiledGroups: CompiledHeroGroup[] = [];
      for (const g of selectedGroups) {
        const rawPct = g.damagePercentByLevel[lvIdx] ?? null;
        const duelOv =
          petCfg.mode === 'arena' ? duelOverrides.find((d) => d.petSkillId === skill.id) : undefined;
        const overrideMult = entry.override?.groupMultipliers?.[g.index] ?? entry.override?.totalMultiplier;
        const mult: number | null =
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
          entry.elementOverride ?? (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
        const actionTags = entry.actionTagsOverride ?? ['奇波特技', elem];
        const basisAttrId =
          g.basis === 'MAXHP' || g.basis === 'HP'
            ? ATTR_ID.HP
            : g.basis === 'DEF'
              ? ATTR_ID.DEF
              : ATTR_ID.ATK;
        const elemDmgAttrId = ELEMENT_TO_DMG_ATTR[elem];
        const elemResAttrId = ELEMENT_TO_RES_ATTR[elem];
        const isBroken = petCfg.mode === 'arena' ? false : enemySnap.isBroken;
        const def3 = resolveStage3Attribute(ATTR_ID.DEF, enemySnap.baseDef, staticEnemyPool, actionTags);
        const elemRes3 = resolveStage3Attribute(
          elemResAttrId,
          enemySnap.elementResOverrides[elem] ?? 0,
          staticEnemyPool,
          actionTags,
        );
        const genDmgRed3 = resolveStage3Attribute(
          ATTR_ID.GEN_DMG_RED,
          enemySnap.genericDmgRedOverride,
          staticEnemyPool,
          actionTags,
        );
        const critRed3 = resolveStage3Attribute(
          ATTR_ID.CRIT_RED,
          enemySnap.critResOverride,
          staticEnemyPool,
          actionTags,
        );
        const critDmgRed3 = resolveStage3Attribute(
          ATTR_ID.CRIT_DMG_RED,
          enemySnap.critDmgRedOverride,
          staticEnemyPool,
          actionTags,
        );
        const extraBaseBreakVuln3 = resolveStage3Attribute(
          ATTR_ID.BREAK_VULN_BASE,
          enemySnap.baseBreakVulnBonus,
          staticEnemyPool,
          actionTags,
        );
        const nonOdBreakVuln3 = resolveStage3Attribute(
          ATTR_ID.NON_OD_BREAK_VULN,
          enemySnap.nonOdBreakVuln,
          staticEnemyPool,
          actionTags,
        );

        compiledGroups.push({
          tagMask: getActionTagBitmask(actionTags, tagToBit),
          basisAttrIdx: ensureAttr(basisAttrId),
          elemDmgAttrIdx: ensureAttr(elemDmgAttrId),
          hasNormal: actionTags.includes('普攻'),
          hasHeavy: actionTags.includes('重击'),
          hasSkill: actionTags.includes('星鸣技'),
          hasPlunge: actionTags.includes('下落攻击'),
          hasUlt: actionTags.includes('星决技'),
          damageType: g.damageType,
          canCrit: entry.canCrit ?? g.damageType !== 7,
          hitCount: 1,
          skillMult: effectiveMult,
          flatDmg: 0,
          attackerLevel: petCfg.level,
          atkLevelBase: f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, petCfg.level)),
          worldConflictMult: f32(enemySnap.worldConflictModifier),
          partMult: petCfg.mode === 'arena' ? 1.0 : f32(enemySnap.partMultiplier),
          lvSuppress: computeLevelSuppression(
            petCfg.level,
            enemySnap.level,
            true,
            enemySnap.stageExemptsLvPressure,
            enemySnap.levelSuppressionEnabled,
            petCfg.mode,
          ),
          counterCoeff: 0,
          counterZone: computeCounterZone(elem, enemySnap.elements, petCfg.mode, 0, 0, true).counterZone,
          isBroken,
          baseBreakZone: isBroken
            ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, extraBaseBreakVuln3))
            : 1.0,
          nonOdBreakZone: isBroken ? f32Add(1.0, nonOdBreakVuln3) : 1.0,
          elemWeight: 1.0,
          enemyStaticDef3: def3,
          enemyStaticElemRes3: elemRes3,
          enemyStaticGenDmgRed3: genDmgRed3,
          enemyStaticCritRed3: critRed3,
          enemyStaticCritDmgRed3: critDmgRed3,
          enemyResAttrIdx: ensureAttr(elemResAttrId),
          elem,
          reusePrevEnv: false,
        });
      }
      for (let gi = 1; gi < compiledGroups.length; gi++) {
        const cur = compiledGroups[gi];
        const prev = compiledGroups[gi - 1];
        cur.reusePrevEnv =
          cur.tagMask === prev.tagMask &&
          cur.basisAttrIdx === prev.basisAttrIdx &&
          cur.elemDmgAttrIdx === prev.elemDmgAttrIdx &&
          cur.hasNormal === prev.hasNormal &&
          cur.hasHeavy === prev.hasHeavy &&
          cur.hasSkill === prev.hasSkill &&
          cur.hasPlunge === prev.hasPlunge &&
          cur.hasUlt === prev.hasUlt &&
          cur.damageType === prev.damageType &&
          cur.canCrit === prev.canCrit &&
          cur.attackerLevel === prev.attackerLevel &&
          cur.worldConflictMult === prev.worldConflictMult &&
          cur.partMult === prev.partMult &&
          cur.lvSuppress === prev.lvSuppress &&
          cur.counterCoeff === prev.counterCoeff &&
          cur.counterZone === prev.counterZone &&
          cur.isBroken === prev.isBroken &&
          cur.baseBreakZone === prev.baseBreakZone &&
          cur.nonOdBreakZone === prev.nonOdBreakZone &&
          cur.elemWeight === prev.elemWeight &&
          cur.elem === prev.elem;
      }
      const hitMult = !entry.groupHitCounts && entry.override?.hitCount && selectedGroups.length === 1 ? entry.override.hitCount : 1;
      actions.push({
        kind: 'pet',
        entry,
        count,
        hitMult,
        coopTagMask: 0,
        coopHasNormal: false,
        coopHasHeavy: false,
        coopHasSkill: false,
        coopHasPlunge: false,
        coopHasUlt: false,
        coopEnemyStaticDef3: 0,
        coopEnemyStaticFireRes3: 0,
        coopEnemyStaticGenRed3: 0,
        coopEnemyStaticCritRed3: 0,
        coopEnemyStaticBreakBase3: 0,
        coopEnemyStaticNonOdBreak3: 0,
        groups: compiledGroups,
      });
      continue;
    }

    // Hero skill
    const skill = hero.skills.find((s) => s.id === entry.skillId);
    if (!skill) {
      throw new Error(`[optimizer] Unknown skill ${entry.skillId} for hero ${mainDps.heroId}`);
    }
    const skillLv = Math.max(
      1,
      Math.min(12, Math.trunc(entry.override?.skillLevel ?? entry.skillLevel)),
    );
    const lvIdx = skillLv - 1;
    const xiaerOverride = getOverrides().skillOverrides.xiaerHeavy2Hit3 as {
      heroId: string;
      skillId: string;
      levels: Array<{
        level: number;
        heavy2Hit3_lt2Marks: number;
        heavy2Hit3_ge2Marks_no8sTag: number;
        heavy2Hit3_ge2Marks_with8sTag: number;
      }>;
    };
    const selectedGroups =
      entry.groupIndices && entry.groupIndices.length > 0
        ? skill.groups.filter((g) => entry.groupIndices!.includes(g.index))
        : skill.groups.filter((g) => g.damageType !== 12 && g.damageType !== 8 && g.damageType !== 5);

    const compiledGroups: CompiledHeroGroup[] = [];
    for (const g of selectedGroups) {
      const rawPct = g.damagePercentByLevel[lvIdx] ?? null;
      const overrideMult = entry.override?.groupMultipliers?.[g.index] ?? entry.override?.totalMultiplier;
      let mult =
        overrideMult !== undefined ? f32(overrideMult) : rawPct !== null ? pctToRatio(rawPct) : null;

      const isXiaerHeavy2Group =
        mainDps.heroId === xiaerOverride.heroId &&
        skill.id === xiaerOverride.skillId &&
        (g.index === 25 || g.index === 26 || g.index === 27);
      if (isXiaerHeavy2Group && g.index === 27) {
        const lvSpec = xiaerOverride.levels[lvIdx];
        const tier = entry.override?.xiaerHeavy2Tier ?? 'lt2Marks';
        if (lvSpec && overrideMult === undefined) {
          mult =
            tier === 'ge2Marks_with8sTag'
              ? f32(lvSpec.heavy2Hit3_ge2Marks_with8sTag)
              : tier === 'ge2Marks_no8sTag'
                ? f32(lvSpec.heavy2Hit3_ge2Marks_no8sTag)
                : f32(lvSpec.heavy2Hit3_lt2Marks);
        }
      }

      if (mult === null && entry.customMult === undefined) continue;
      let effectiveMult = entry.customMult !== undefined ? f32(entry.customMult) : mult!;
      if (isXiaerHeavy2Group) {
        const xiaerFactor =
          frozenEnv.externalHeroPool.xiaerHeavy2BaseFactor !== 1.0 &&
          catalogProbeRes.heroPool.xiaerHeavy2BaseFactor !== 1.0
            ? f32Mul(frozenEnv.externalHeroPool.xiaerHeavy2BaseFactor, catalogProbeRes.heroPool.xiaerHeavy2BaseFactor)
            : catalogProbeRes.heroPool.xiaerHeavy2BaseFactor !== 1.0
              ? catalogProbeRes.heroPool.xiaerHeavy2BaseFactor
              : frozenEnv.externalHeroPool.xiaerHeavy2BaseFactor;
        if (xiaerFactor !== 1.0) {
          effectiveMult = f32Mul(effectiveMult, xiaerFactor);
        }
      }

      const elem: ElementName =
        entry.elementOverride ?? (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
      const actionTags =
        entry.actionTagsOverride ??
        resolveSkillActionTags(skill.kind, `${g.actionLabel} ${g.names.join(' ')}`, elem, g.damageType, g.type);

      const basisAttrId =
        g.basis === 'MAXHP' || g.basis === 'HP'
          ? ATTR_ID.HP
          : g.basis === 'DEF'
            ? ATTR_ID.DEF
            : ATTR_ID.ATK;
      const elemDmgAttrId = ELEMENT_TO_DMG_ATTR[elem];
      const elemResAttrId = ELEMENT_TO_RES_ATTR[elem];

      const def3 = resolveStage3Attribute(ATTR_ID.DEF, enemySnap.baseDef, staticEnemyPool, actionTags);
      const elemRes3 = resolveStage3Attribute(
        elemResAttrId,
        enemySnap.elementResOverrides[elem] ?? 0,
        staticEnemyPool,
        actionTags,
      );
      const genDmgRed3 = resolveStage3Attribute(
        ATTR_ID.GEN_DMG_RED,
        enemySnap.genericDmgRedOverride,
        staticEnemyPool,
        actionTags,
      );
      const critRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_RED,
        enemySnap.critResOverride,
        staticEnemyPool,
        actionTags,
      );
      const critDmgRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_DMG_RED,
        enemySnap.critDmgRedOverride,
        staticEnemyPool,
        actionTags,
      );
      const extraBaseBreakVuln3 = resolveStage3Attribute(
        ATTR_ID.BREAK_VULN_BASE,
        enemySnap.baseBreakVulnBonus,
        staticEnemyPool,
        actionTags,
      );
      const nonOdBreakVuln3 = resolveStage3Attribute(
        ATTR_ID.NON_OD_BREAK_VULN,
        enemySnap.nonOdBreakVuln,
        staticEnemyPool,
        actionTags,
      );
      const baseCounter = computeCounterZone(elem, enemySnap.elements, 'standard', 0, 0, true);

      compiledGroups.push({
        tagMask: getActionTagBitmask(actionTags, tagToBit),
        basisAttrIdx: ensureAttr(basisAttrId),
        elemDmgAttrIdx: ensureAttr(elemDmgAttrId),
        hasNormal: actionTags.includes('普攻'),
        hasHeavy: actionTags.includes('重击'),
        hasSkill: actionTags.includes('星鸣技'),
        hasPlunge: actionTags.includes('下落攻击'),
        hasUlt: actionTags.includes('星决技'),
        damageType: g.damageType,
        canCrit: entry.canCrit ?? g.damageType !== 7,
        hitCount: Math.max(1, Math.trunc(entry.groupHitCounts?.[g.index] ?? 1)),
        skillMult: effectiveMult,
        flatDmg: 0,
        attackerLevel: mainDps.level,
        atkLevelBase: f32Add(DEF_BASE_CONST, f32Mul(DEF_LEVEL_COEFF, mainDps.level)),
        worldConflictMult: f32(enemySnap.worldConflictModifier),
        partMult: f32(enemySnap.partMultiplier),
        lvSuppress: computeLevelSuppression(
          mainDps.level,
          enemySnap.level,
          true,
          enemySnap.stageExemptsLvPressure,
          enemySnap.levelSuppressionEnabled,
          'standard',
        ),
        counterCoeff: baseCounter.counterCoeff,
        counterZone: baseCounter.counterZone,
        isBroken: enemySnap.isBroken,
        baseBreakZone: enemySnap.isBroken
          ? f32Add(1.0, f32Add(DEFAULT_BREAK_VULN_BONUS, extraBaseBreakVuln3))
          : 1.0,
        nonOdBreakZone: enemySnap.isBroken ? f32Add(1.0, nonOdBreakVuln3) : 1.0,
        elemWeight: 1.0,
        enemyStaticDef3: def3,
        enemyStaticElemRes3: elemRes3,
        enemyStaticGenDmgRed3: genDmgRed3,
        enemyStaticCritRed3: critRed3,
        enemyStaticCritDmgRed3: critDmgRed3,
        enemyResAttrIdx: ensureAttr(elemResAttrId),
        elem,
        reusePrevEnv: false,
      });
    }
    for (let gi = 1; gi < compiledGroups.length; gi++) {
      const cur = compiledGroups[gi];
      const prev = compiledGroups[gi - 1];
      cur.reusePrevEnv =
        cur.tagMask === prev.tagMask &&
        cur.basisAttrIdx === prev.basisAttrIdx &&
        cur.elemDmgAttrIdx === prev.elemDmgAttrIdx &&
        cur.hasNormal === prev.hasNormal &&
        cur.hasHeavy === prev.hasHeavy &&
        cur.hasSkill === prev.hasSkill &&
        cur.hasPlunge === prev.hasPlunge &&
        cur.hasUlt === prev.hasUlt &&
        cur.damageType === prev.damageType &&
        cur.canCrit === prev.canCrit &&
        cur.attackerLevel === prev.attackerLevel &&
        cur.worldConflictMult === prev.worldConflictMult &&
        cur.partMult === prev.partMult &&
        cur.lvSuppress === prev.lvSuppress &&
        cur.counterCoeff === prev.counterCoeff &&
        cur.counterZone === prev.counterZone &&
        cur.isBroken === prev.isBroken &&
        cur.baseBreakZone === prev.baseBreakZone &&
        cur.nonOdBreakZone === prev.nonOdBreakZone &&
        cur.elemWeight === prev.elemWeight &&
        cur.elem === prev.elem;
    }

    const hitMult = !entry.groupHitCounts && entry.override?.hitCount && selectedGroups.length === 1 ? entry.override.hitCount : 1;
    actions.push({
      kind: 'hero',
      entry,
      count,
      hitMult,
      coopTagMask: 0,
      coopHasNormal: false,
      coopHasHeavy: false,
      coopHasSkill: false,
      coopHasPlunge: false,
      coopHasUlt: false,
      coopEnemyStaticDef3: 0,
      coopEnemyStaticFireRes3: 0,
      coopEnemyStaticGenRed3: 0,
      coopEnemyStaticCritRed3: 0,
      coopEnemyStaticBreakBase3: 0,
      coopEnemyStaticNonOdBreak3: 0,
      groups: compiledGroups,
    });
  }

  for (const id of PET_BOND_INHERITED_ATTR_IDS) ensureAttr(id);
  ensureAttr(ATTR_ID.ELEM_DMG_FIRE);
  ensureAttr(ATTR_ID.ELEM_RES_FIRE);
  ensureAttr(ATTR_ID.GEN_DMG_RED);
  ensureAttr(ATTR_ID.CRIT_RED);
  ensureAttr(ATTR_ID.CRIT_DMG_RED);

  // Freeze numAttrs now that ALL attributes (including souls, pools, actions) are registered
  const numAttrs = idxToAttrId.length;
  const attrClampKind = new Uint8Array(numAttrs);
  for (let i = 0; i < numAttrs; i++) {
    attrClampKind[i] = classifyClampKind(idxToAttrId[i]);
  }

  // Build final CompiledSoulRefs
  const compiledSouls: CompiledSoulRef[] = rawSoulProbes.map(
    ({ scItem, passiveHeroMods, passivePetMods, passiveEnemyMods }) => {
      const heroNoSoul = { ...effectiveTeam.mainDps, soul: scItem.config };
      const s1Res = computeHeroStage1(heroNoSoul);
      const heroStage1 = new Float32Array(numAttrs);
      for (const [k, v] of Object.entries(s1Res.stage1)) {
        const idx = attrToIdx.get(k);
        if (idx !== undefined) heroStage1[idx] = f32(v);
      }

      const pctIdx: number[] = [];
      const pctVal: number[] = [];
      for (const [id, v] of scItem.stage2Pct2) {
        const idx = attrToIdx.get(id);
        if (idx !== undefined) {
          pctIdx.push(idx);
          pctVal.push(v);
        }
      }
      const fixIdx: number[] = [];
      const fixVal: number[] = [];
      for (const [id, v] of scItem.stage2Fixed2) {
        const idx = attrToIdx.get(id);
        if (idx !== undefined) {
          fixIdx.push(idx);
          fixVal.push(v);
        }
      }

      return {
        cand: scItem,
        heroStage1,
        stage2PctIdx: new Int32Array(pctIdx),
        stage2PctVal: new Float32Array(pctVal),
        stage2FixIdx: new Int32Array(fixIdx),
        stage2FixVal: new Float32Array(fixVal),
        passiveHeroMods,
        passivePetMods,
        passiveEnemyMods,
      };
    },
  );

  // Static hero favorability + custom Stage 2
  const affLv = Math.max(0, Math.min(10, Math.trunc(mainDps.affinityLevel)));
  const favPctList: Array<[number, number]> = [];
  const favFixList: Array<[number, number]> = [];
  for (const fav of hero.favorability) {
    if (fav.level <= affLv) {
      for (const [attrId, rawVal] of Object.entries(fav.attributes)) {
        if (rawVal === 0) continue;
        const pctBase = STAGE2_PCT_TO_BASE[attrId];
        if (pctBase) {
          favPctList.push([ensureAttr(pctBase), bpsToRatio(rawVal)]);
        } else {
          const fixedBase = STAGE2_FIXED_TO_BASE[attrId];
          if (fixedBase) {
            favFixList.push([ensureAttr(fixedBase), f32(rawVal)]);
          } else {
            const isRatio = dataset.attributes.heroAttributes.find((a) => a.id === attrId)?.ratio ?? false;
            favFixList.push([ensureAttr(attrId), isRatio ? bpsToRatio(rawVal) : f32(rawVal)]);
          }
        }
      }
    }
  }

  const customPctMap: Record<string, number> = {};
  const customFixMap: Record<string, number> = {};
  for (const cb of effectiveTeam.customBuffs) {
    if (cb.target !== 'mainDps' && cb.target !== 'allAllies') continue;
    if (cb.injectMode === 'stage2Pct') {
      customPctMap[cb.attrId] = f32Add(customPctMap[cb.attrId] ?? 0, cb.value);
    } else if (cb.injectMode === 'stage2Fixed') {
      customFixMap[cb.attrId] = f32Add(customFixMap[cb.attrId] ?? 0, cb.value);
    }
  }

  const toPairArrays = (items: Array<[number, number]>) => ({
    idx: new Int32Array(items.map((x) => x[0])),
    val: new Float32Array(items.map((x) => x[1])),
  });
  const favPctArr = toPairArrays(favPctList);
  const favFixArr = toPairArrays(favFixList);
  const customPctArr = toPairArrays(
    Object.entries(customPctMap).map(([id, v]) => [ensureAttr(id), v]),
  );
  const customFixArr = toPairArrays(
    Object.entries(customFixMap).map(([id, v]) => [ensureAttr(id), v]),
  );

  // Bond feedback
  const bondFeedback = new Float32Array(numAttrs);
  const fbMap = computePetBondFeedback(mainDps.pet);
  for (const [k, v] of Object.entries(fbMap)) {
    const idx = attrToIdx.get(k);
    if (idx !== undefined) bondFeedback[idx] = f32(v);
  }

  // Main pet static Stage 2 snapshot (matching attributes.ts float32 order bit-for-bit)
  const hasMainPet = Boolean(mainDps.pet);
  const petBaseScaled = new Float32Array(numAttrs);
  const petFixed2 = new Float32Array(numAttrs);
  const petStage2Template = new Float32Array(numAttrs);
  let petBondRatio = 0;
  let petDecayFactor = 1;
  if (mainDps.pet) {
    const customPetPct: AttrMap = {};
    const customPetFix: AttrMap = {};
    for (const cb of effectiveTeam.customBuffs) {
      if (cb.target !== 'pet') continue;
      if (cb.injectMode === 'stage2Pct') customPetPct[cb.attrId] = f32Add(customPetPct[cb.attrId] ?? 0, cb.value);
      else if (cb.injectMode === 'stage2Fixed') customPetFix[cb.attrId] = f32Add(customPetFix[cb.attrId] ?? 0, cb.value);
    }
    const zeroHeroSnap = computePetStagePanel(mainDps.pet, null, customPetPct, customPetFix);
    for (const [k, v] of Object.entries(zeroHeroSnap.stage2)) {
      const idx = attrToIdx.get(k);
      if (idx !== undefined) petStage2Template[idx] = f32(v);
    }

    if (mainDps.pet.mode === 'standard' && mainDps.pet.bondLevel > 0) {
      const bondLv = Math.max(0, Math.min(10, Math.trunc(mainDps.pet.bondLevel)));
      petBondRatio = f32Add(0.08, f32Mul(0.01, bondLv));
      const decayRatio = Math.max(0, Math.min(1, mainDps.pet.connectionDecayRatio ?? 0));
      petDecayFactor = decayRatio > 0 ? f32(1 - decayRatio) : 1;

      const petPct2Map: AttrMap = {};
      const petFix2Map: AttrMap = {};
      for (const fId of mainDps.pet.factors) {
        const factor = getPetFactor(fId);
        if (!factor || !factor.static) continue;
        for (const [aId, rawV] of Object.entries(factor.attributes)) {
          if (rawV === 0) continue;
          const pb = STAGE2_PCT_TO_BASE[aId];
          if (pb) petPct2Map[pb] = f32Add(petPct2Map[pb] ?? 0, bpsToRatio(rawV));
          else {
            const fbKey = STAGE2_FIXED_TO_BASE[aId];
            if (fbKey) petFix2Map[fbKey] = f32Add(petFix2Map[fbKey] ?? 0, f32(rawV));
            else petFix2Map[aId] = f32Add(petFix2Map[aId] ?? 0, f32(rawV));
          }
        }
      }
      const petData = getPet(mainDps.pet.petId);
      if (petData && (mainDps.pet.researchLevel ?? 0) > 0) {
        const resLv = Math.trunc(mainDps.pet.researchLevel ?? 0);
        for (const r of petData.researchLevels) {
          if (r.level <= resLv) {
            for (const item of r.personal) {
              const val = item.isRatio ? bpsToRatio(item.value) : f32(item.value);
              const pb = STAGE2_PCT_TO_BASE[item.id];
              const fbKey = STAGE2_FIXED_TO_BASE[item.id];
              if (pb) petPct2Map[pb] = f32Add(petPct2Map[pb] ?? 0, val);
              else if (fbKey) petFix2Map[fbKey] = f32Add(petFix2Map[fbKey] ?? 0, val);
              else petFix2Map[item.id] = f32Add(petFix2Map[item.id] ?? 0, val);
            }
          }
        }
      }
      for (const [k, v] of Object.entries(customPetPct)) petPct2Map[k] = f32Add(petPct2Map[k] ?? 0, v);
      for (const [k, v] of Object.entries(customPetFix)) petFix2Map[k] = f32Add(petFix2Map[k] ?? 0, v);

      for (const k of PET_BOND_INHERITED_ATTR_IDS) {
        const idx = attrToIdx.get(k)!;
        const s1 = f32(zeroHeroSnap.stage1[k] ?? 0);
        const p2 = f32(petPct2Map[k] ?? 0);
        const fx2 = f32(petFix2Map[k] ?? 0);
        petBaseScaled[idx] = p2 === 0 ? s1 : f32Mul(s1, f32Add(1, p2));
        petFixed2[idx] = fx2;
      }
    }
  }
  const petRequiresUpdate = hasMainPet && (hasPetAction || mainPetConvs.length > 0);

  const enemyStaticGlobalCritRed3 = resolveStage3Attribute(
    ATTR_ID.CRIT_RED,
    enemySnap.critResOverride,
    staticEnemyPool,
    [],
  );

  const combineIndepMult = (extVal: number, catVal: number): number =>
    extVal !== 1.0 && catVal !== 1.0
      ? f32Mul(extVal, catVal)
      : catVal !== 1.0
        ? catVal
        : extVal;

  return {
    effectiveTeam,
    frozenEnv,
    staticEnemyPool,
    enemySnap,
    targetMode: config.targetMode,
    sortMetric: config.sortMetric,
    minCritRate: config.minCritRate,
    minHp: config.minHp,
    minDef: config.minDef,
    minOverdrive: config.minOverdrive,
    idxToAttrId,
    attrToIdx,
    numAttrs,
    affixIdsAsc,
    affixIdToIdx,
    affixMaxLevel,
    affixUncondByLv,
    affixCondByLv,
    lockedAffixOverrides,
    setIdsAsc,
    setIdToIdx,
    set2pcStats,
    set4pcHeroMods,
    set4pcPetMods,
    set4pcEnemyMods,
    favPctIdx: favPctArr.idx,
    favPctVal: favPctArr.val,
    favFixIdx: favFixArr.idx,
    favFixVal: favFixArr.val,
    customPctIdx: customPctArr.idx,
    customPctVal: customPctArr.val,
    customFixIdx: customFixArr.idx,
    customFixVal: customFixArr.val,
    bondFeedback,
    hasMainPet,
    petRequiresUpdate,
    petBondRatio,
    petDecayFactor,
    petBaseScaled,
    petFixed2,
    petStage2Template,
    extHeroMods,
    extPetMods,
    extEnemyMods,
    heroCatalogMods,
    petHeroCatalogMods,
    enemyCatalogMods,
    petAuraHeroMods,
    petAuraPetMods,
    petAuraEnemyMods,
    heroSpecialIndepMult: combineIndepMult(
      frozenEnv.externalHeroPool.specialIndepMult,
      catalogProbeRes.heroPool.specialIndepMult,
    ),
    petSpecialIndepMult: combineIndepMult(
      frozenEnv.externalPetPool.specialIndepMult,
      catalogProbeRes.petPool.specialIndepMult,
    ),
    mainHeroConvs,
    mainPetConvs,
    bug3DefSlope,
    hasDynamicEnemyMod,
    actions,
    enemyStaticGlobalCritRed3,
    enemyBaseDef: enemySnap.baseDef,
    enemyGenericDmgRedOverride: enemySnap.genericDmgRedOverride,
    enemyCritResOverride: enemySnap.critResOverride,
    enemyCritDmgRedOverride: enemySnap.critDmgRedOverride,
    enemyBaseBreakVulnBonus: enemySnap.baseBreakVulnBonus,
    enemyNonOdBreakVuln: enemySnap.nonOdBreakVuln,
    enemyElementResOverrides: enemySnap.elementResOverrides,
    compiledSouls,
    bugToggles: toggles,
    attrClampKind,
    idxATK: attrToIdx.get(ATTR_ID.ATK)!,
    idxDEF: attrToIdx.get(ATTR_ID.DEF)!,
    idxHP: attrToIdx.get(ATTR_ID.HP)!,
    idxOD: attrToIdx.get(ATTR_ID.OVERDRIVE)!,
    idxCR: attrToIdx.get(ATTR_ID.CRIT_RATE)!,
    idxCD: attrToIdx.get(ATTR_ID.CRIT_DMG)!,
    idxOdCR: attrToIdx.get(ATTR_ID.OVERDRIVE_CRIT_RATE)!,
    idxGen: attrToIdx.get(ATTR_ID.GEN_DMG_BONUS)!,
    idxNorm: attrToIdx.get(ATTR_ID.NORMAL_DMG_BONUS)!,
    idxHeavy: attrToIdx.get(ATTR_ID.HEAVY_DMG_BONUS)!,
    idxSkill: attrToIdx.get(ATTR_ID.SKILL_DMG_BONUS)!,
    idxPlunge: attrToIdx.get(ATTR_ID.PLUNGE_DMG_BONUS)!,
    idxUlt: attrToIdx.get(ATTR_ID.ULT_DMG_BONUS)!,
    idxFlatPen: attrToIdx.get(ATTR_ID.DEF_PEN_FLAT)!,
    idxPctPen: attrToIdx.get(ATTR_ID.DEF_PEN_PCT)!,
    idxCounterDmg: attrToIdx.get(ATTR_ID.COUNTER_DMG_MULT)!,
    idxEnemyDef: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.DEF)! : -1,
    idxEnemyGenRed: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.GEN_DMG_RED)! : -1,
    idxEnemyCritRed: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.CRIT_RED)! : -1,
    idxEnemyCritDmgRed: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.CRIT_DMG_RED)! : -1,
    idxEnemyBreakBase: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.BREAK_VULN_BASE)! : -1,
    idxEnemyNonOdBreak: hasDynamicEnemyMod ? attrToIdx.get(ATTR_ID.NON_OD_BREAK_VULN)! : -1,
    petInheritedIdx: PET_BOND_INHERITED_ATTR_IDS.map((id) => attrToIdx.get(id)!),
  };
}

function compileEquipRef(
  slot: EquipSlot,
  cand: EquipCandidate | null,
  ev: CompiledEvaluator,
): CompiledEquipRef {
  if (!cand) {
    return {
      slot,
      cand: null,
      setIdx: -1,
      mainPctIdx: new Int32Array(0),
      mainPctVal: new Float32Array(0),
      mainFixIdx: new Int32Array(0),
      mainFixVal: new Float32Array(0),
      affixIdxList: new Int32Array(0),
      affixLvList: new Int32Array(0),
    };
  }
  const setIdx = cand.setId ? (ev.setIdToIdx.get(cand.setId) ?? -1) : -1;
  const pctIdx: number[] = [];
  const pctVal: number[] = [];
  for (const [id, val] of cand.mainPct2) {
    const idx = ev.attrToIdx.get(id);
    if (idx !== undefined) {
      pctIdx.push(idx);
      pctVal.push(val);
    }
  }
  const fixIdx: number[] = [];
  const fixVal: number[] = [];
  for (const [id, val] of cand.mainFixed2) {
    const idx = ev.attrToIdx.get(id);
    if (idx !== undefined) {
      fixIdx.push(idx);
      fixVal.push(val);
    }
  }
  const afIdx: number[] = [];
  const afLv: number[] = [];
  for (const [id, lv] of Object.entries(cand.affixContrib)) {
    const idx = ev.affixIdToIdx.get(id);
    if (idx !== undefined) {
      afIdx.push(idx);
      afLv.push(lv);
    }
  }
  return {
    slot,
    cand,
    setIdx,
    mainPctIdx: new Int32Array(pctIdx),
    mainPctVal: new Float32Array(pctVal),
    mainFixIdx: new Int32Array(fixIdx),
    mainFixVal: new Float32Array(fixVal),
    affixIdxList: new Int32Array(afIdx),
    affixLvList: new Int32Array(afLv),
  };
}

// ============================================================================
// Mutable Scratch Workspace for Zero-Allocation Fast Inner Evaluation
// ============================================================================

interface EvalScratch {
  pct2_1234: Float32Array;
  fix2_1234: Float32Array;
  pct2: Float32Array;
  fix2: Float32Array;
  stage2Pre: Float32Array;
  stage2: Float32Array;
  petStage2: Float32Array;
  affixLvs1234: Int32Array;
  affixLvs: Int32Array;
  setCnts1234: Int32Array;
  setCnts: Int32Array;

  heroBucketLen: Int32Array;
  heroBucketMode: Int32Array;
  heroBucketVal: Float32Array;
  heroBucketMask: Int32Array;

  petBucketLen: Int32Array;
  petBucketMode: Int32Array;
  petBucketVal: Float32Array;
  petBucketMask: Int32Array;

  enemyBucketLen: Int32Array;
  enemyBucketMode: Int32Array;
  enemyBucketVal: Float32Array;
  enemyBucketMask: Int32Array;
}

function createEvalScratch(ev: CompiledEvaluator): EvalScratch {
  const n = ev.numAttrs;
  const bucketCap = n * MOD_STRIDE;
  return {
    pct2_1234: new Float32Array(n),
    fix2_1234: new Float32Array(n),
    pct2: new Float32Array(n),
    fix2: new Float32Array(n),
    stage2Pre: new Float32Array(n),
    stage2: new Float32Array(n),
    petStage2: new Float32Array(ev.petStage2Template),
    affixLvs1234: new Int32Array(ev.affixIdsAsc.length),
    affixLvs: new Int32Array(ev.affixIdsAsc.length),
    setCnts1234: new Int32Array(ev.setIdsAsc.length),
    setCnts: new Int32Array(ev.setIdsAsc.length),
    heroBucketLen: new Int32Array(n),
    heroBucketMode: new Int32Array(bucketCap),
    heroBucketVal: new Float32Array(bucketCap),
    heroBucketMask: new Int32Array(bucketCap),
    petBucketLen: new Int32Array(n),
    petBucketMode: new Int32Array(ev.petRequiresUpdate ? bucketCap : 0),
    petBucketVal: new Float32Array(ev.petRequiresUpdate ? bucketCap : 0),
    petBucketMask: new Int32Array(ev.petRequiresUpdate ? bucketCap : 0),
    enemyBucketLen: new Int32Array(n),
    enemyBucketMode: new Int32Array(ev.hasDynamicEnemyMod ? bucketCap : 0),
    enemyBucketVal: new Float32Array(ev.hasDynamicEnemyMod ? bucketCap : 0),
    enemyBucketMask: new Int32Array(ev.hasDynamicEnemyMod ? bucketCap : 0),
  };
}

function pushBucketMod(
  bucketLen: Int32Array,
  bucketMode: Int32Array,
  bucketVal: Float32Array,
  bucketMask: Int32Array,
  attrIdx: number,
  mode: number,
  val: number,
  tagMask: number,
): void {
  if (val === 0) return;
  const len = bucketLen[attrIdx];
  if (len >= MOD_STRIDE) {
    throw new Error(`[optimizer] Modifier bucket overflow (attrIdx=${attrIdx})`);
  }
  const pos = (attrIdx << MOD_SHIFT) + len;
  bucketLen[attrIdx] = len + 1;
  bucketMode[pos] = mode;
  bucketVal[pos] = val;
  bucketMask[pos] = tagMask;
}

function pushCompiledBlockToBuckets(
  bucketLen: Int32Array,
  bucketMode: Int32Array,
  bucketVal: Float32Array,
  bucketMask: Int32Array,
  mods: readonly CompiledMod[],
): void {
  for (let i = 0; i < mods.length; i++) {
    const m = mods[i];
    const attrIdx = m.attrIdx;
    const len = bucketLen[attrIdx];
    if (len >= MOD_STRIDE) {
      throw new Error(`[optimizer] Modifier bucket overflow (attrIdx=${attrIdx})`);
    }
    const pos = (attrIdx << MOD_SHIFT) + len;
    bucketLen[attrIdx] = len + 1;
    bucketMode[pos] = m.mode;
    bucketVal[pos] = m.value;
    bucketMask[pos] = m.tagMask;
  }
}

function resolveStage3FromBuckets(
  attrClampKind: Uint8Array,
  attrIdx: number,
  stage2Val: number,
  tagMask: number,
  bucketLen: Int32Array,
  bucketMode: Int32Array,
  bucketVal: Float32Array,
  bucketMask: Int32Array,
  isHpSnapshot = false,
): number {
  const len = bucketLen[attrIdx];
  if (len === 0) {
    return clampFast(attrClampKind[attrIdx], stage2Val, isHpSnapshot);
  }
  let baseAdd = 0;
  let pct = 0;
  let fixedAdd = 0;
  const start = attrIdx << MOD_SHIFT;
  const end = start + len;
  for (let i = start; i < end; i++) {
    const mk = bucketMask[i];
    if (mk !== 0 && (mk & tagMask) === 0) continue;
    const md = bucketMode[i];
    if (md === MODE_BASE_ADD) baseAdd = fadd(baseAdd, bucketVal[i]);
    else if (md === MODE_PCT) pct = fadd(pct, bucketVal[i]);
    else fixedAdd = fadd(fixedAdd, bucketVal[i]);
  }
  const s2 = baseAdd === 0 ? fr(stage2Val) : fadd(stage2Val, baseAdd);
  const scaled = pct === 0 ? s2 : fmul(s2, fadd(1, pct));
  const raw3 = fixedAdd === 0 ? scaled : fadd(scaled, fixedAdd);
  return clampFast(attrClampKind[attrIdx], raw3, isHpSnapshot);
}

function preparePrefix1234(
  sc: EvalScratch,
  s1: CompiledEquipRef,
  s2: CompiledEquipRef,
  s3: CompiledEquipRef,
  s4: CompiledEquipRef,
): void {
  sc.pct2_1234.fill(0);
  sc.fix2_1234.fill(0);
  sc.affixLvs1234.fill(0);
  sc.setCnts1234.fill(0);

  for (const eq of [s1, s2, s3, s4]) {
    if (!eq.cand) continue;
    for (let i = 0; i < eq.mainPctIdx.length; i++) {
      const idx = eq.mainPctIdx[i];
      sc.pct2_1234[idx] = fadd(sc.pct2_1234[idx], eq.mainPctVal[i]);
    }
    for (let i = 0; i < eq.mainFixIdx.length; i++) {
      const idx = eq.mainFixIdx[i];
      sc.fix2_1234[idx] = fadd(sc.fix2_1234[idx], eq.mainFixVal[i]);
    }
    for (let i = 0; i < eq.affixIdxList.length; i++) {
      sc.affixLvs1234[eq.affixIdxList[i]] += eq.affixLvList[i];
    }
    if (eq.setIdx >= 0) {
      sc.setCnts1234[eq.setIdx] += 1;
    }
  }
}

interface FastEvalOut {
  valid: boolean;
  score: number;
  nonCrit: number;
  crit: number;
  expected: number;
  effectiveCritRate: number;
  bucket: LoadoutBucket;
}

const SCRATCH_OUT: FastEvalOut = {
  valid: false,
  score: 0,
  nonCrit: 0,
  crit: 0,
  expected: 0,
  effectiveCritRate: 0,
  bucket: 'rainbow',
};

function evaluateFastCandidate(
  ev: CompiledEvaluator,
  sc: EvalScratch,
  s5: CompiledEquipRef,
  soul: CompiledSoulRef,
): FastEvalOut {
  sc.pct2.set(sc.pct2_1234);
  sc.fix2.set(sc.fix2_1234);
  sc.affixLvs.set(sc.affixLvs1234);
  sc.setCnts.set(sc.setCnts1234);

  if (s5.cand) {
    for (let i = 0; i < s5.mainPctIdx.length; i++) {
      const idx = s5.mainPctIdx[i];
      sc.pct2[idx] = fadd(sc.pct2[idx], s5.mainPctVal[i]);
    }
    for (let i = 0; i < s5.mainFixIdx.length; i++) {
      const idx = s5.mainFixIdx[i];
      sc.fix2[idx] = fadd(sc.fix2[idx], s5.mainFixVal[i]);
    }
    for (let i = 0; i < s5.affixIdxList.length; i++) {
      sc.affixLvs[s5.affixIdxList[i]] += s5.affixLvList[i];
    }
    if (s5.setIdx >= 0) {
      sc.setCnts[s5.setIdx] += 1;
    }
  }

  for (let i = 0; i < ev.lockedAffixOverrides.length; i++) {
    const [aIdx, lv] = ev.lockedAffixOverrides[i];
    sc.affixLvs[aIdx] = lv;
  }

  for (let aIdx = 0; aIdx < sc.affixLvs.length; aIdx++) {
    let lv = sc.affixLvs[aIdx];
    if (lv <= 0) continue;
    const maxLv = ev.affixMaxLevel[aIdx];
    if (lv > maxLv) {
      lv = maxLv;
      sc.affixLvs[aIdx] = lv;
    }
    const stats = ev.affixUncondByLv[aIdx][lv];
    for (let j = 0; j < stats.length; j++) {
      const st = stats[j];
      if (st.isPct) sc.pct2[st.attrIdx] = fadd(sc.pct2[st.attrIdx], st.value);
      else sc.fix2[st.attrIdx] = fadd(sc.fix2[st.attrIdx], st.value);
    }
  }

  let fourPcSetIdx = -1;
  let twoPlusCount = 0;
  for (let sIdx = 0; sIdx < sc.setCnts.length; sIdx++) {
    const cnt = sc.setCnts[sIdx];
    if (cnt < 2) continue;
    if (cnt >= 4) fourPcSetIdx = sIdx;
    twoPlusCount++;
    const stats = ev.set2pcStats[sIdx];
    for (let j = 0; j < stats.length; j++) {
      const st = stats[j];
      if (st.isPct) sc.pct2[st.attrIdx] = fadd(sc.pct2[st.attrIdx], st.value);
      else sc.fix2[st.attrIdx] = fadd(sc.fix2[st.attrIdx], st.value);
    }
  }
  const bucket: LoadoutBucket =
    fourPcSetIdx >= 0
      ? '4pc'
      : twoPlusCount >= 2
        ? '2+2'
        : twoPlusCount === 1
          ? '2pc'
          : 'rainbow';

  for (let i = 0; i < soul.stage2PctIdx.length; i++) {
    const idx = soul.stage2PctIdx[i];
    sc.pct2[idx] = fadd(sc.pct2[idx], soul.stage2PctVal[i]);
  }
  for (let i = 0; i < soul.stage2FixIdx.length; i++) {
    const idx = soul.stage2FixIdx[i];
    sc.fix2[idx] = fadd(sc.fix2[idx], soul.stage2FixVal[i]);
  }

  for (let i = 0; i < ev.favPctIdx.length; i++) {
    const idx = ev.favPctIdx[i];
    sc.pct2[idx] = fadd(sc.pct2[idx], ev.favPctVal[i]);
  }
  for (let i = 0; i < ev.favFixIdx.length; i++) {
    const idx = ev.favFixIdx[i];
    sc.fix2[idx] = fadd(sc.fix2[idx], ev.favFixVal[i]);
  }
  for (let i = 0; i < ev.customPctIdx.length; i++) {
    const idx = ev.customPctIdx[i];
    sc.pct2[idx] = fadd(sc.pct2[idx], ev.customPctVal[i]);
  }
  for (let i = 0; i < ev.customFixIdx.length; i++) {
    const idx = ev.customFixIdx[i];
    sc.fix2[idx] = fadd(sc.fix2[idx], ev.customFixVal[i]);
  }

  const s1Arr = soul.heroStage1;
  const fb = ev.bondFeedback;
  for (let idx = 0; idx < ev.numAttrs; idx++) {
    const s1 = s1Arr[idx];
    const p2 = sc.pct2[idx];
    const fx2 = sc.fix2[idx];
    const scaled = p2 === 0 ? s1 : fmul(s1, fadd(1, p2));
    const pre = fadd(scaled, fx2);
    sc.stage2Pre[idx] = pre;
    sc.stage2[idx] = fb[idx] === 0 ? pre : fadd(pre, fb[idx]);
  }

  if (ev.petRequiresUpdate && ev.petBondRatio > 0) {
    const inherited = ev.petInheritedIdx;
    for (let k = 0; k < inherited.length; k++) {
      const idx = inherited[k];
      const inherit = fmul(sc.stage2Pre[idx], ev.petBondRatio);
      let val = fadd(ev.petBaseScaled[idx], fadd(ev.petFixed2[idx], inherit));
      if (ev.petDecayFactor !== 1) val = fmul(val, ev.petDecayFactor);
      sc.petStage2[idx] = val;
    }
  }

  const hLen = sc.heroBucketLen;
  const hMode = sc.heroBucketMode;
  const hVal = sc.heroBucketVal;
  const hMask = sc.heroBucketMask;
  const pLen = sc.petBucketLen;
  const pMode = sc.petBucketMode;
  const pVal = sc.petBucketVal;
  const pMask = sc.petBucketMask;
  const eLen = sc.enemyBucketLen;
  const eMode = sc.enemyBucketMode;
  const eVal = sc.enemyBucketVal;
  const eMask = sc.enemyBucketMask;

  hLen.fill(0);
  if (ev.petRequiresUpdate) pLen.fill(0);
  if (ev.hasDynamicEnemyMod) eLen.fill(0);

  pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, ev.extHeroMods);
  if (ev.petRequiresUpdate) pushCompiledBlockToBuckets(pLen, pMode, pVal, pMask, ev.extPetMods);
  if (ev.hasDynamicEnemyMod) pushCompiledBlockToBuckets(eLen, eMode, eVal, eMask, ev.extEnemyMods);

  const bugToggles = ev.bugToggles;
  for (let i = 0; i < ev.mainHeroConvs.length; i++) {
    const hc = ev.mainHeroConvs[i];
    const res = evaluateHeroConversionMath(hc.def, sc.stage2[hc.srcIdx], hc.stacks, bugToggles);
    if (res.totalValue !== 0) {
      const mode = hc.def.injectMode === 'pct' ? MODE_PCT : MODE_FIXED_ADD;
      if (hc.injectsToMainDps) {
        for (const tIdx of hc.targetAttrIndices) {
          pushBucketMod(hLen, hMode, hVal, hMask, tIdx, mode, res.totalValue, 0);
        }
      }
      if (hc.injectsToMainPet && ev.petRequiresUpdate) {
        for (const tIdx of hc.targetAttrIndices) {
          pushBucketMod(pLen, pMode, pVal, pMask, tIdx, mode, res.totalValue, 0);
        }
      }
    }
  }
  for (let i = 0; i < ev.mainPetConvs.length; i++) {
    const pc = ev.mainPetConvs[i];
    const srcVal = pc.readsMainHeroDefOnly ? sc.stage2[pc.srcIdx] : sc.petStage2[pc.srcIdx];
    const res = evaluatePetConversionMath(
      pc.def,
      pc.skillLv,
      srcVal,
      pc.stacks,
      bugToggles,
    );
    if (res.totalValue !== 0) {
      const mode = res.injectMode === 'pct' ? MODE_PCT : MODE_FIXED_ADD;
      if (pc.injectsToMainDps) {
        pushBucketMod(hLen, hMode, hVal, hMask, pc.targetAttrIdx, mode, res.totalValue, 0);
      }
      if (pc.injectsToMainPet && ev.petRequiresUpdate) {
        pushBucketMod(pLen, pMode, pVal, pMask, pc.targetAttrIdx, mode, res.totalValue, 0);
      }
      if (pc.injectsToEnemy && ev.hasDynamicEnemyMod) {
        pushBucketMod(eLen, eMode, eVal, eMask, pc.targetAttrIdx, mode, res.totalValue, 0);
      }
    }
  }

  if (ev.bug3DefSlope > 0) {
    const val = fmul(sc.stage2[ev.idxDEF], ev.bug3DefSlope);
    pushBucketMod(hLen, hMode, hVal, hMask, ev.idxATK, MODE_FIXED_ADD, val, 0);
  }

  pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, ev.heroCatalogMods);
  if (ev.petRequiresUpdate && ev.petHeroCatalogMods.length > 0) {
    pushCompiledBlockToBuckets(pLen, pMode, pVal, pMask, ev.petHeroCatalogMods);
  }
  if (ev.hasDynamicEnemyMod && ev.enemyCatalogMods.length > 0) {
    pushCompiledBlockToBuckets(eLen, eMode, eVal, eMask, ev.enemyCatalogMods);
  }

  if (fourPcSetIdx >= 0) {
    pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, ev.set4pcHeroMods[fourPcSetIdx]);
    if (ev.petRequiresUpdate) {
      pushCompiledBlockToBuckets(pLen, pMode, pVal, pMask, ev.set4pcPetMods[fourPcSetIdx]);
    }
    if (ev.hasDynamicEnemyMod && ev.set4pcEnemyMods[fourPcSetIdx].length > 0) {
      pushCompiledBlockToBuckets(eLen, eMode, eVal, eMask, ev.set4pcEnemyMods[fourPcSetIdx]);
    }
  }

  for (let aIdx = 0; aIdx < sc.affixLvs.length; aIdx++) {
    const lv = sc.affixLvs[aIdx];
    if (lv <= 0) continue;
    const mods = ev.affixCondByLv[aIdx][lv];
    if (mods.length > 0) pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, mods);
  }

  if (soul.passiveHeroMods.length > 0) pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, soul.passiveHeroMods);
  if (ev.petRequiresUpdate && soul.passivePetMods.length > 0) {
    pushCompiledBlockToBuckets(pLen, pMode, pVal, pMask, soul.passivePetMods);
  }
  if (ev.hasDynamicEnemyMod && soul.passiveEnemyMods.length > 0) {
    pushCompiledBlockToBuckets(eLen, eMode, eVal, eMask, soul.passiveEnemyMods);
  }

  pushCompiledBlockToBuckets(hLen, hMode, hVal, hMask, ev.petAuraHeroMods);
  if (ev.petRequiresUpdate) pushCompiledBlockToBuckets(pLen, pMode, pVal, pMask, ev.petAuraPetMods);
  if (ev.hasDynamicEnemyMod && ev.petAuraEnemyMods.length > 0) {
    pushCompiledBlockToBuckets(eLen, eMode, eVal, eMask, ev.petAuraEnemyMods);
  }

  const ck = ev.attrClampKind;

  if (ev.minHp !== undefined) {
    const hp3 = resolveStage3FromBuckets(ck, ev.idxHP, sc.stage2[ev.idxHP], 0, hLen, hMode, hVal, hMask, false);
    if (hp3 < ev.minHp) {
      SCRATCH_OUT.valid = false;
      return SCRATCH_OUT;
    }
  }
  if (ev.minDef !== undefined) {
    const def3 = resolveStage3FromBuckets(ck, ev.idxDEF, sc.stage2[ev.idxDEF], 0, hLen, hMode, hVal, hMask);
    if (def3 < ev.minDef) {
      SCRATCH_OUT.valid = false;
      return SCRATCH_OUT;
    }
  }
  if (ev.minOverdrive !== undefined) {
    const od3 = resolveStage3FromBuckets(ck, ev.idxOD, sc.stage2[ev.idxOD], 0, hLen, hMode, hVal, hMask);
    if (od3 < ev.minOverdrive) {
      SCRATCH_OUT.valid = false;
      return SCRATCH_OUT;
    }
  }

  const {
    idxOD,
    idxCR,
    idxCD,
    idxOdCR,
    idxGen,
    idxNorm,
    idxHeavy,
    idxSkill,
    idxPlunge,
    idxUlt,
    idxFlatPen,
    idxPctPen,
    idxCounterDmg,
    idxEnemyDef,
    idxEnemyGenRed,
    idxEnemyCritRed,
    idxEnemyCritDmgRed,
    idxEnemyBreakBase,
    idxEnemyNonOdBreak,
    hasDynamicEnemyMod,
    enemySnap,
  } = ev;

  let totalNonCrit = 0;
  let totalCrit = 0;
  let totalExpected = 0;
  let weightedTrack1CrSum = 0;
  let weightedTrack1ExpSum = 0;
  let firstNormalNetCr: number | null = null;

  for (let a = 0; a < ev.actions.length; a++) {
    const act = ev.actions[a];
    if (act.kind === 'counterParry' || act.count <= 0) continue;

    if (act.kind === 'coop') {
      const players: 2 | 3 = act.entry.specialAction === 'coop2p' ? 2 : 3;
      const fireIdx = ev.attrToIdx.get(ATTR_ID.ELEM_DMG_FIRE)!;
      const fireResIdx = ev.attrToIdx.get(ATTR_ID.ELEM_RES_FIRE)!;
      const tm = act.coopTagMask;
      const od3 = resolveStage3FromBuckets(ck, idxOD, sc.stage2[idxOD], tm, hLen, hMode, hVal, hMask);
      const fireDmg3 = resolveStage3FromBuckets(ck, fireIdx, sc.stage2[fireIdx], tm, hLen, hMode, hVal, hMask);
      let genDmg3 = resolveStage3FromBuckets(ck, idxGen, sc.stage2[idxGen], tm, hLen, hMode, hVal, hMask);
      if (act.coopHasNormal) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxNorm, sc.stage2[idxNorm], tm, hLen, hMode, hVal, hMask));
      if (act.coopHasHeavy) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxHeavy, sc.stage2[idxHeavy], tm, hLen, hMode, hVal, hMask));
      if (act.coopHasSkill) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxSkill, sc.stage2[idxSkill], tm, hLen, hMode, hVal, hMask));
      if (act.coopHasPlunge) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxPlunge, sc.stage2[idxPlunge], tm, hLen, hMode, hVal, hMask));
      if (act.coopHasUlt) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxUlt, sc.stage2[idxUlt], tm, hLen, hMode, hVal, hMask));
      const cr3 = resolveStage3FromBuckets(ck, idxCR, sc.stage2[idxCR], tm, hLen, hMode, hVal, hMask);
      const cd3 = resolveStage3FromBuckets(ck, idxCD, sc.stage2[idxCD], tm, hLen, hMode, hVal, hMask);
      const def3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyDef, ev.enemyBaseDef, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticDef3;
      const fireRes3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, fireResIdx, ev.enemyElementResOverrides['火'] ?? 0, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticFireRes3;
      const genRed3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyGenRed, ev.enemyGenericDmgRedOverride, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticGenRed3;
      const critRed3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyCritRed, ev.enemyCritResOverride, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticCritRed3;
      const extraBaseBreakVuln3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyBreakBase, ev.enemyBaseBreakVulnBonus, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticBreakBase3;
      const nonOdBreakVuln3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyNonOdBreak, ev.enemyNonOdBreakVuln, tm, eLen, eMode, eVal, eMask)
        : act.coopEnemyStaticNonOdBreak3;

      const baseAccum = act.entry.customMult ?? 100000;
      const args = {
        players,
        serverAccumulatedBaseDmg: baseAccum,
        lastResponderLevel: ev.effectiveTeam.mainDps.level,
        fireDmgBonus3: fireDmg3,
        genDmgBonus3: genDmg3,
        overdrive3: od3,
        critRate3: cr3,
        critDmg3: cd3,
        targetLevel: enemySnap.level,
        targetDef3: def3,
        targetFireRes3: fireRes3,
        targetGenDmgRed3: genRed3,
        targetElements: enemySnap.elements,
        targetBroken: enemySnap.isBroken,
        targetExtraBaseBreakVuln3: extraBaseBreakVuln3,
        targetNonOdBreakVuln3: nonOdBreakVuln3,
        stageExemptsLvPressure: enemySnap.stageExemptsLvPressure,
        targetHasLvPressure: enemySnap.levelSuppressionEnabled,
      };
      const nc = computeCoopStarResonance({ ...args, isCrit: false }).totalDamage;
      const cr = computeCoopStarResonance({ ...args, isCrit: true }).totalDamage;
      const netCR = act.entry.canCrit === false ? 0 : fclamp(fsub(cr3, critRed3), 0, 1);
      const ex = Math.round(nc + netCR * (cr - nc));
      totalNonCrit += nc * act.count;
      totalCrit += cr * act.count;
      totalExpected += ex * act.count;
      if (firstNormalNetCr === null) firstNormalNetCr = netCR;
      weightedTrack1CrSum += netCR * ex * act.count;
      weightedTrack1ExpSum += ex * act.count;
      continue;
    }

    const isPet = act.kind === 'pet';
    const indepMult = isPet ? ev.petSpecialIndepMult : ev.heroSpecialIndepMult;
    const srcS2 = isPet ? sc.petStage2 : sc.stage2;
    const bLen = isPet ? pLen : hLen;
    const bMode = isPet ? pMode : hMode;
    const bVal = isPet ? pVal : hVal;
    const bMask = isPet ? pMask : hMask;

    let actNonCrit = 0;
    let actCrit = 0;
    let actExpected = 0;

    let cachedBasisVal = 0;
    let cachedMasteryNormal = 0;
    let cachedDefZone = 0;
    let cachedElemZone = 0;
    let cachedGenZone = 0;
    let cachedCounterZone = 1.0;
    let cachedBaseBreakZone = 1.0;
    let cachedNonOdBreakZone = 1.0;
    let cachedCzNC = 1.0;
    let cachedCzC = 1.0;
    let cachedCzE = 1.0;
    let cachedNetCr = 0;
    let cachedMasteryOd = 1.0;
    let cachedSkillMult = 0;
    let cachedFlatDmg = 0;
    let cachedDmg6 = 0;
    let cachedT1NC = 0;
    let cachedT1C = 0;
    let cachedT1E = 0;
    let cachedT2NC = 0;
    let cachedT2C = 0;
    let cachedT2E = 0;

    for (let gi = 0; gi < act.groups.length; gi++) {
      const g = act.groups[gi];

      if (g.reusePrevEnv) {
        const gh = g.hitCount;
        if (g.damageType === 6) {
          let dmg: number;
          if (g.skillMult === cachedSkillMult && g.flatDmg === cachedFlatDmg) {
            dmg = cachedDmg6;
          } else {
            const baseDmg = fadd(fmul(cachedBasisVal, g.skillMult), g.flatDmg);
            let acc = fr(Math.max(1.0, baseDmg));
            acc = fmul(acc, g.worldConflictMult);
            acc = fmul(acc, g.partMult);
            acc = fmul(acc, cachedMasteryNormal);
            acc = fmul(acc, indepMult);
            acc = fmul(fmul(acc, cachedBaseBreakZone), cachedNonOdBreakZone);
            dmg = fbankersRound(acc);
            cachedSkillMult = g.skillMult;
            cachedFlatDmg = g.flatDmg;
            cachedDmg6 = dmg;
          }
          actNonCrit += dmg * gh;
          actCrit += dmg * gh;
          actExpected += dmg * gh;
          continue;
        }

        if (g.damageType === 10) {
          if (g.skillMult === cachedSkillMult && g.flatDmg === cachedFlatDmg) {
            actNonCrit += cachedT2NC * gh;
            actCrit += cachedT2C * gh;
            actExpected += cachedT2E * gh;
            continue;
          }
          const baseDmg = fadd(fmul(cachedBasisVal, g.skillMult), g.flatDmg);
          let baseAcc = fr(Math.max(1.0, baseDmg));
          baseAcc = fmul(baseAcc, g.worldConflictMult);
          baseAcc = fmul(baseAcc, cachedDefZone);

          cachedSkillMult = g.skillMult;
          cachedFlatDmg = g.flatDmg;
          cachedT2NC = finishTrack2Damage(baseAcc, cachedCzNC, cachedElemZone, cachedGenZone, cachedMasteryOd, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone);
          cachedT2C = finishTrack2Damage(baseAcc, cachedCzC, cachedElemZone, cachedGenZone, cachedMasteryOd, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone);
          cachedT2E = finishTrack2Damage(baseAcc, cachedCzE, cachedElemZone, cachedGenZone, cachedMasteryOd, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone);
          actNonCrit += cachedT2NC * gh;
          actCrit += cachedT2C * gh;
          actExpected += cachedT2E * gh;
          continue;
        }

        if (g.skillMult === cachedSkillMult && g.flatDmg === cachedFlatDmg) {
          actNonCrit += cachedT1NC * gh;
          actCrit += cachedT1C * gh;
          actExpected += cachedT1E * gh;
          if (firstNormalNetCr === null) firstNormalNetCr = cachedNetCr;
          weightedTrack1CrSum += cachedNetCr * (cachedT1E * gh) * act.hitMult * act.count;
          weightedTrack1ExpSum += (cachedT1E * gh) * act.hitMult * act.count;
          continue;
        }

        const baseDmg = fadd(fmul(cachedBasisVal, g.skillMult), g.flatDmg);
        let preCritAcc = fr(Math.max(1.0, baseDmg));
        preCritAcc = fmul(preCritAcc, g.worldConflictMult);
        preCritAcc = fmul(preCritAcc, cachedDefZone);
        preCritAcc = fmul(preCritAcc, cachedElemZone);
        preCritAcc = fmul(preCritAcc, cachedGenZone);
        preCritAcc = fmul(preCritAcc, cachedMasteryNormal);
        preCritAcc = fmul(preCritAcc, g.partMult);

        cachedSkillMult = g.skillMult;
        cachedFlatDmg = g.flatDmg;
        cachedT1NC = finishTrack1Damage(preCritAcc, cachedCzNC, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone, cachedNonOdBreakZone);
        cachedT1C = finishTrack1Damage(preCritAcc, cachedCzC, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone, cachedNonOdBreakZone);
        cachedT1E = finishTrack1Damage(preCritAcc, cachedCzE, g.lvSuppress, cachedCounterZone, indepMult, cachedBaseBreakZone, cachedNonOdBreakZone);
        actNonCrit += cachedT1NC * gh;
        actCrit += cachedT1C * gh;
        actExpected += cachedT1E * gh;
        if (firstNormalNetCr === null) firstNormalNetCr = cachedNetCr;
        weightedTrack1CrSum += cachedNetCr * (cachedT1E * gh) * act.hitMult * act.count;
        weightedTrack1ExpSum += (cachedT1E * gh) * act.hitMult * act.count;
        continue;
      }

      const tm = g.tagMask;
      const basisVal = resolveStage3FromBuckets(ck, g.basisAttrIdx, srcS2[g.basisAttrIdx], tm, bLen, bMode, bVal, bMask);
      const od3 = resolveStage3FromBuckets(ck, idxOD, srcS2[idxOD], tm, bLen, bMode, bVal, bMask);

      const baseDmg = fadd(fmul(basisVal, g.skillMult), g.flatDmg);
      const masteryNormal = fadd(1.0, fdiv(od3, NORMAL_MASTERY_DIVISOR));
      const baseBreakZone =
        hasDynamicEnemyMod && g.isBroken
          ? fadd(1.0, fadd(DEFAULT_BREAK_VULN_BONUS, resolveStage3FromBuckets(ck, idxEnemyBreakBase, ev.enemyBaseBreakVulnBonus, tm, eLen, eMode, eVal, eMask)))
          : g.baseBreakZone;
      const nonOdBreakZone =
        hasDynamicEnemyMod && g.isBroken
          ? fadd(1.0, resolveStage3FromBuckets(ck, idxEnemyNonOdBreak, ev.enemyNonOdBreakVuln, tm, eLen, eMode, eVal, eMask))
          : g.nonOdBreakZone;

      cachedBasisVal = basisVal;
      cachedMasteryNormal = masteryNormal;
      cachedBaseBreakZone = baseBreakZone;
      cachedNonOdBreakZone = nonOdBreakZone;
      cachedSkillMult = g.skillMult;
      cachedFlatDmg = g.flatDmg;

      const gh = g.hitCount;
      if (g.damageType === 6) {
        let acc = fr(Math.max(1.0, baseDmg));
        acc = fmul(acc, g.worldConflictMult);
        acc = fmul(acc, g.partMult);
        acc = fmul(acc, masteryNormal);
        acc = fmul(acc, indepMult);
        acc = fmul(fmul(acc, baseBreakZone), nonOdBreakZone);
        const dmg = fbankersRound(acc);
        cachedDmg6 = dmg;
        actNonCrit += dmg * gh;
        actCrit += dmg * gh;
        actExpected += dmg * gh;
        continue;
      }

      const elemDmg3 = resolveStage3FromBuckets(ck, g.elemDmgAttrIdx, srcS2[g.elemDmgAttrIdx], tm, bLen, bMode, bVal, bMask);
      let genDmg3 = resolveStage3FromBuckets(ck, idxGen, srcS2[idxGen], tm, bLen, bMode, bVal, bMask);
      if (g.hasNormal) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxNorm, srcS2[idxNorm], tm, bLen, bMode, bVal, bMask));
      if (g.hasHeavy) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxHeavy, srcS2[idxHeavy], tm, bLen, bMode, bVal, bMask));
      if (g.hasSkill) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxSkill, srcS2[idxSkill], tm, bLen, bMode, bVal, bMask));
      if (g.hasPlunge) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxPlunge, srcS2[idxPlunge], tm, bLen, bMode, bVal, bMask));
      if (g.hasUlt) genDmg3 = fadd(genDmg3, resolveStage3FromBuckets(ck, idxUlt, srcS2[idxUlt], tm, bLen, bMode, bVal, bMask));

      const flatPen3 = resolveStage3FromBuckets(ck, idxFlatPen, srcS2[idxFlatPen], tm, bLen, bMode, bVal, bMask);
      const pctPen3 = resolveStage3FromBuckets(ck, idxPctPen, srcS2[idxPctPen], tm, bLen, bMode, bVal, bMask);

      let counterZone = g.counterZone;
      if (g.counterCoeff > 0) {
        const counterDmg3 = resolveStage3FromBuckets(ck, idxCounterDmg, srcS2[idxCounterDmg], tm, bLen, bMode, bVal, bMask);
        if (counterDmg3 !== 0) counterZone = fadd(counterZone, counterDmg3);
      }

      const def3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyDef, ev.enemyBaseDef, tm, eLen, eMode, eVal, eMask)
        : g.enemyStaticDef3;
      const elemRes3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, g.enemyResAttrIdx, ev.enemyElementResOverrides[g.elem] ?? 0, tm, eLen, eMode, eVal, eMask)
        : g.enemyStaticElemRes3;
      const genRed3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyGenRed, ev.enemyGenericDmgRedOverride, tm, eLen, eMode, eVal, eMask)
        : g.enemyStaticGenDmgRed3;

      const effDef = Math.max(0, fmul(fsub(def3, flatPen3), fsub(1.0, pctPen3)));
      const defZone = fdiv(g.atkLevelBase, fadd(g.atkLevelBase, effDef));
      const elemDiff = fsub(fmul(g.elemWeight, elemDmg3), fmul(g.elemWeight, elemRes3));
      const elemZone = Math.max(0, fadd(1.0, elemDiff));
      const genZone = Math.max(0, fadd(1.0, fsub(genDmg3, genRed3)));

      cachedDefZone = defZone;
      cachedElemZone = elemZone;
      cachedGenZone = genZone;
      cachedCounterZone = counterZone;

      if (g.damageType === 10) {
        const odCr3 = resolveStage3FromBuckets(ck, idxOdCR, srcS2[idxOdCR], tm, bLen, bMode, bVal, bMask);
        const effOdCr = g.canCrit ? fclamp(odCr3, 0, 1) : 0;
        const czNC = 1.0;
        const czC = g.canCrit ? OVERDRIVE_CRIT_MULT : 1.0;
        const czE = g.canCrit ? fadd(1.0, effOdCr) : 1.0;
        const masteryOd = Math.max(1.0, fadd(1.0, fdiv(od3, OVERDRIVE_MASTERY_DIVISOR)));

        cachedCzNC = czNC;
        cachedCzC = czC;
        cachedCzE = czE;
        cachedMasteryOd = masteryOd;

        let baseAcc = fr(Math.max(1.0, baseDmg));
        baseAcc = fmul(baseAcc, g.worldConflictMult);
        baseAcc = fmul(baseAcc, defZone);

        cachedT2NC = finishTrack2Damage(baseAcc, czNC, elemZone, genZone, masteryOd, g.lvSuppress, counterZone, indepMult, baseBreakZone);
        cachedT2C = finishTrack2Damage(baseAcc, czC, elemZone, genZone, masteryOd, g.lvSuppress, counterZone, indepMult, baseBreakZone);
        cachedT2E = finishTrack2Damage(baseAcc, czE, elemZone, genZone, masteryOd, g.lvSuppress, counterZone, indepMult, baseBreakZone);
        actNonCrit += cachedT2NC * gh;
        actCrit += cachedT2C * gh;
        actExpected += cachedT2E * gh;
        continue;
      }

      const cr3 = resolveStage3FromBuckets(ck, idxCR, srcS2[idxCR], tm, bLen, bMode, bVal, bMask);
      const cd3 = resolveStage3FromBuckets(ck, idxCD, srcS2[idxCD], tm, bLen, bMode, bVal, bMask);
      const critRed3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyCritRed, ev.enemyCritResOverride, tm, eLen, eMode, eVal, eMask)
        : g.enemyStaticCritRed3;
      const critDmgRed3 = hasDynamicEnemyMod
        ? resolveStage3FromBuckets(ck, idxEnemyCritDmgRed, ev.enemyCritDmgRedOverride, tm, eLen, eMode, eVal, eMask)
        : g.enemyStaticCritDmgRed3;

      const netCR = g.canCrit ? fclamp(fsub(cr3, critRed3), 0, 1) : 0;
      const effCD = g.canCrit ? Math.max(1.0, fsub(cd3, critDmgRed3)) : 1.0;
      const czNC = 1.0;
      const czC = g.canCrit ? effCD : 1.0;
      const czE = g.canCrit ? fadd(1.0, fmul(netCR, fsub(effCD, 1.0))) : 1.0;

      cachedNetCr = netCR;
      cachedCzNC = czNC;
      cachedCzC = czC;
      cachedCzE = czE;

      let preCritAcc = fr(Math.max(1.0, baseDmg));
      preCritAcc = fmul(preCritAcc, g.worldConflictMult);
      preCritAcc = fmul(preCritAcc, defZone);
      preCritAcc = fmul(preCritAcc, elemZone);
      preCritAcc = fmul(preCritAcc, genZone);
      preCritAcc = fmul(preCritAcc, masteryNormal);
      preCritAcc = fmul(preCritAcc, g.partMult);

      const gNC = finishTrack1Damage(preCritAcc, czNC, g.lvSuppress, counterZone, indepMult, baseBreakZone, nonOdBreakZone);
      const gC = finishTrack1Damage(preCritAcc, czC, g.lvSuppress, counterZone, indepMult, baseBreakZone, nonOdBreakZone);
      const gE = finishTrack1Damage(preCritAcc, czE, g.lvSuppress, counterZone, indepMult, baseBreakZone, nonOdBreakZone);
      cachedT1NC = gNC;
      cachedT1C = gC;
      cachedT1E = gE;
      actNonCrit += gNC * gh;
      actCrit += gC * gh;
      actExpected += gE * gh;

      if (firstNormalNetCr === null) firstNormalNetCr = netCR;
      weightedTrack1CrSum += netCR * (gE * gh) * act.hitMult * act.count;
      weightedTrack1ExpSum += (gE * gh) * act.hitMult * act.count;
    }

    totalNonCrit += actNonCrit * act.hitMult * act.count;
    totalCrit += actCrit * act.hitMult * act.count;
    totalExpected += actExpected * act.hitMult * act.count;
  }

  let effectiveCritRate: number;
  if (ev.targetMode === 'single' && firstNormalNetCr !== null) {
    effectiveCritRate = firstNormalNetCr;
  } else if (weightedTrack1ExpSum > 0) {
    effectiveCritRate = weightedTrack1CrSum / weightedTrack1ExpSum;
  } else {
    const globalCr = resolveStage3FromBuckets(ck, idxCR, sc.stage2[idxCR], 0, hLen, hMode, hVal, hMask);
    const globalCritRed = hasDynamicEnemyMod
      ? resolveStage3FromBuckets(ck, idxEnemyCritRed, ev.enemyCritResOverride, 0, eLen, eMode, eVal, eMask)
      : ev.enemyStaticGlobalCritRed3;
    effectiveCritRate = fclamp(fsub(globalCr, globalCritRed), 0, 1);
  }

  if (ev.minCritRate !== undefined && effectiveCritRate + 1e-7 < ev.minCritRate) {
    SCRATCH_OUT.valid = false;
    return SCRATCH_OUT;
  }

  const score =
    ev.sortMetric === 'crit'
      ? totalCrit
      : ev.sortMetric === 'nonCrit'
        ? totalNonCrit
        : totalExpected;

  SCRATCH_OUT.valid = true;
  SCRATCH_OUT.score = score;
  SCRATCH_OUT.nonCrit = totalNonCrit;
  SCRATCH_OUT.crit = totalCrit;
  SCRATCH_OUT.expected = totalExpected;
  SCRATCH_OUT.effectiveCritRate = effectiveCritRate;
  SCRATCH_OUT.bucket = bucket;
  return SCRATCH_OUT;
}

// ============================================================================
// Top-N Ranked Bucket Maintenance
// ============================================================================

interface RawWinner {
  s1: CompiledEquipRef;
  s2: CompiledEquipRef;
  s3: CompiledEquipRef;
  s4: CompiledEquipRef;
  s5: CompiledEquipRef;
  soul: CompiledSoulRef;
  score: number;
  nonCrit: number;
  crit: number;
  expected: number;
  effectiveCritRate: number;
  bucket: LoadoutBucket;
  tieKey: string;
}

function makeTieKey(
  s1: CompiledEquipRef,
  s2: CompiledEquipRef,
  s3: CompiledEquipRef,
  s4: CompiledEquipRef,
  s5: CompiledEquipRef,
  soul: CompiledSoulRef,
): string {
  return `${s1.cand?.equip.id ?? ''}|${s2.cand?.equip.id ?? ''}|${s3.cand?.equip.id ?? ''}|${s4.cand?.equip.id ?? ''}|${s5.cand?.equip.id ?? ''}|${soul.cand.config?.soulId ?? ''}`;
}

function compareWinnerDesc(a: RawWinner, b: RawWinner): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.expected !== a.expected) return b.expected - a.expected;
  if (b.crit !== a.crit) return b.crit - a.crit;
  if (b.nonCrit !== a.nonCrit) return b.nonCrit - a.nonCrit;
  if (b.effectiveCritRate !== a.effectiveCritRate) return b.effectiveCritRate - a.effectiveCritRate;
  return a.tieKey.localeCompare(b.tieKey);
}

function insertTopN(list: RawWinner[], cand: RawWinner, topN: number): void {
  if (list.length >= topN) {
    const worst = list[list.length - 1];
    if (cand.score < worst.score) return;
    if (cand.score === worst.score && compareWinnerDesc(cand, worst) >= 0) return;
  }
  let pos = list.length;
  while (pos > 0 && compareWinnerDesc(cand, list[pos - 1]) < 0) {
    pos--;
  }
  list.splice(pos, 0, cand);
  if (list.length > topN) {
    list.length = topN;
  }
}

function buildLoadoutEquips(
  s1: CompiledEquipRef,
  s2: CompiledEquipRef,
  s3: CompiledEquipRef,
  s4: CompiledEquipRef,
  s5: CompiledEquipRef,
): Partial<Record<EquipSlot, EquipSlotConfig>> {
  const equips: Partial<Record<EquipSlot, EquipSlotConfig>> = {};
  if (s1.cand) equips[1] = { ...s1.cand.config };
  if (s2.cand) equips[2] = { ...s2.cand.config };
  if (s3.cand) equips[3] = { ...s3.cand.config };
  if (s4.cand) equips[4] = { ...s4.cand.config };
  if (s5.cand) equips[5] = { ...s5.cand.config };
  return equips;
}

function classifySetSummary(setCounts: Record<string, number>): {
  bucket: LoadoutBucket;
  setSummary: string;
} {
  const activeTwoPlus = Object.entries(setCounts)
    .filter(([, cnt]) => cnt >= 2)
    .sort((a, b) => b[1] - a[1] || Number(a[0]) - Number(b[0]));

  const fourPc = activeTwoPlus.find(([, cnt]) => cnt >= 4);
  if (fourPc) {
    const name = getEquipSet(fourPc[0])?.name ?? `套装${fourPc[0]}`;
    return { bucket: '4pc', setSummary: `4件套 · ${name}` };
  }
  if (activeTwoPlus.length >= 2) {
    const n1 = getEquipSet(activeTwoPlus[0][0])?.name ?? `套装${activeTwoPlus[0][0]}`;
    const n2 = getEquipSet(activeTwoPlus[1][0])?.name ?? `套装${activeTwoPlus[1][0]}`;
    return { bucket: '2+2', setSummary: `2+2 · ${n1} + ${n2}` };
  }
  if (activeTwoPlus.length === 1) {
    const n1 = getEquipSet(activeTwoPlus[0][0])?.name ?? `套装${activeTwoPlus[0][0]}`;
    return { bucket: '2pc', setSummary: `2件套+强散 · ${n1}` };
  }
  return { bucket: 'rainbow', setSummary: '纯强散（无套装）' };
}

function materializeCandidate(
  config: OptimizerConfig,
  effectiveTeam: TeamConfig,
  frozenEnv: FrozenTeamEnv,
  equips: Partial<Record<EquipSlot, EquipSlotConfig>>,
  soul: SoulConfig | null,
  baselineScore: number,
): OptimizerCandidate {
  const evalRes = evaluateMainDpsWithFrozenEnv(frozenEnv, equips, soul);
  const candidateHero: HeroBuildConfig = {
    ...effectiveTeam.mainDps,
    equips,
    soul,
  };
  const candidateTeam: TeamConfig = {
    ...effectiveTeam,
    mainDps: candidateHero,
  };
  const teamRes: TeamResolutionResult = {
    heroes: {
      mainDps: evalRes.mainHeroSnapshot,
      teammate1: null,
      teammate2: null,
    },
    pets: {
      mainDps: evalRes.mainPetSnapshot,
      teammate1: null,
      teammate2: null,
    },
    conversions: evalRes.conversions,
    heroPools: {
      mainDps: evalRes.heroPool,
      teammate1: evalRes.heroPool,
      teammate2: evalRes.heroPool,
    },
    petPools: {
      mainDps: evalRes.petPool,
      teammate1: evalRes.petPool,
      teammate2: evalRes.petPool,
    },
    enemyPool: evalRes.enemyPool,
    bugToggles: resolveBugToggles(effectiveTeam),
    mainDpsAffixLevels: evalRes.affixLevels,
    mainDpsSetCounts: evalRes.setCounts,
  };

  let nonCrit = 0;
  let crit = 0;
  let expected = 0;
  let effectiveCritRate = 0;

  if (config.targetMode === 'single' && config.singleEntry) {
    const res = evaluateSingleSkill(config.singleEntry, candidateTeam, config.enemyConfig, teamRes);
    nonCrit = res.totalNonCrit;
    crit = res.totalCrit;
    expected = res.totalExpected;
    const singleDmg: DamageResult = res.single;
    if (singleDmg.track === 'normal') {
      effectiveCritRate =
        singleDmg.perGroupResults && singleDmg.perGroupResults.length > 0
          ? singleDmg.perGroupResults[0].breakdown.effectiveCritRate
          : singleDmg.breakdown.effectiveCritRate;
    } else {
      const enemySnap = resolveEnemySnapshot(config.enemyConfig);
      const critRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_RED,
        enemySnap.critResOverride,
        evalRes.enemyPool,
        [],
      );
      effectiveCritRate = clamp(
        f32Sub(evalRes.mainHeroSnapshot.stage3Preview[ATTR_ID.CRIT_RATE] ?? DEFAULT_BASE_CRIT_RATE, critRed3),
        0,
        1,
      );
    }
  } else {
    const entries = config.comboEntries ?? [];
    const comboRes: ComboResult = evaluateCombo(entries, candidateTeam, config.enemyConfig, teamRes);
    nonCrit = comboRes.totalNonCrit;
    crit = comboRes.totalCrit;
    expected = comboRes.totalExpected;
    let t1CrSum = 0;
    let t1ExpSum = 0;
    for (const item of comboRes.entries) {
      if (item.entry.count <= 0) continue;
      const groups = item.single.perGroupResults;
      if (groups && groups.length > 0) {
        const hitMult =
          !item.entry.groupHitCounts && item.entry.override?.hitCount && groups.length === 1
            ? item.entry.override.hitCount
            : 1;
        for (const g of groups) {
          if (g.track === 'normal') {
            t1CrSum += g.breakdown.effectiveCritRate * g.expected * hitMult * item.entry.count;
            t1ExpSum += g.expected * hitMult * item.entry.count;
          }
        }
      } else if (item.single.track === 'normal') {
        t1CrSum += item.single.breakdown.effectiveCritRate * item.totalExpected;
        t1ExpSum += item.totalExpected;
      }
    }
    if (t1ExpSum > 0) {
      effectiveCritRate = t1CrSum / t1ExpSum;
    } else {
      const enemySnap = resolveEnemySnapshot(config.enemyConfig);
      const critRed3 = resolveStage3Attribute(
        ATTR_ID.CRIT_RED,
        enemySnap.critResOverride,
        evalRes.enemyPool,
        [],
      );
      effectiveCritRate = clamp(
        f32Sub(evalRes.mainHeroSnapshot.stage3Preview[ATTR_ID.CRIT_RATE] ?? DEFAULT_BASE_CRIT_RATE, critRed3),
        0,
        1,
      );
    }
  }

  const score =
    config.sortMetric === 'crit' ? crit : config.sortMetric === 'nonCrit' ? nonCrit : expected;
  const { bucket, setSummary } = classifySetSummary(evalRes.setCounts);
  const vsBaselinePct = baselineScore > 0 ? ((score - baselineScore) / baselineScore) * 100 : 0;

  return {
    equips,
    soul: soul ? { ...soul } : null,
    bucket,
    setSummary,
    activeSetCounts: { ...evalRes.setCounts },
    activeAffixLevels: { ...evalRes.affixLevels },
    score,
    nonCrit,
    crit,
    expected,
    effectiveCritRate,
    stage3Preview: { ...evalRes.mainHeroSnapshot.stage3Preview },
    vsBaselinePct,
    vsBestPct: 0,
  };
}

// ============================================================================
// Top-K (Weapon, Soul) Shortlist Selection for Large 6-Slot Spaces
// ============================================================================

function makeEmptyEquipRef(slot: EquipSlot): CompiledEquipRef {
  return {
    slot,
    cand: null,
    setIdx: -1,
    mainPctIdx: new Int32Array(0),
    mainPctVal: new Float32Array(0),
    mainFixIdx: new Int32Array(0),
    mainFixVal: new Float32Array(0),
    affixIdxList: new Int32Array(0),
    affixLvList: new Int32Array(0),
  };
}

function buildRepresentativeArmorAnchors(
  ev: CompiledEvaluator,
  sc: EvalScratch,
  slots2: CompiledEquipRef[],
  slots3: CompiledEquipRef[],
  slots4: CompiledEquipRef[],
  slots5: CompiledEquipRef[],
  neutralWeapon: CompiledEquipRef,
  neutralSoul: CompiledSoulRef,
): Array<[CompiledEquipRef, CompiledEquipRef, CompiledEquipRef, CompiledEquipRef]> {
  const anchors: Array<[CompiledEquipRef, CompiledEquipRef, CompiledEquipRef, CompiledEquipRef]> = [];
  const seen = new Set<string>();
  const pushAnchor = (
    a2: CompiledEquipRef,
    a3: CompiledEquipRef,
    a4: CompiledEquipRef,
    a5: CompiledEquipRef,
  ) => {
    const key = `${a2.cand?.equip.id}|${a3.cand?.equip.id}|${a4.cand?.equip.id}|${a5.cand?.equip.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      anchors.push([a2, a3, a4, a5]);
    }
  };

  const empty2 = makeEmptyEquipRef(2);
  const empty3 = makeEmptyEquipRef(3);
  const empty4 = makeEmptyEquipRef(4);
  const empty5 = makeEmptyEquipRef(5);

  const evalUnconstrained = (
    w: CompiledEquipRef,
    p2: CompiledEquipRef,
    p3: CompiledEquipRef,
    p4: CompiledEquipRef,
    p5: CompiledEquipRef,
    s: CompiledSoulRef,
  ): number => {
    preparePrefix1234(sc, w, p2, p3, p4);
    const prevMinCr = ev.minCritRate;
    const prevMinHp = ev.minHp;
    const prevMinDef = ev.minDef;
    const prevMinOd = ev.minOverdrive;
    ev.minCritRate = undefined;
    ev.minHp = undefined;
    ev.minDef = undefined;
    ev.minOverdrive = undefined;
    const out = evaluateFastCandidate(ev, sc, p5, s);
    ev.minCritRate = prevMinCr;
    ev.minHp = prevMinHp;
    ev.minDef = prevMinDef;
    ev.minOverdrive = prevMinOd;
    return out.score;
  };

  const scoreSinglePiece = (slot: 2 | 3 | 4 | 5, piece: CompiledEquipRef): number =>
    evalUnconstrained(
      neutralWeapon,
      slot === 2 ? piece : empty2,
      slot === 3 ? piece : empty3,
      slot === 4 ? piece : empty4,
      slot === 5 ? piece : empty5,
      neutralSoul,
    );

  const bestBySlot = (list: CompiledEquipRef[], slot: 2 | 3 | 4 | 5) =>
    [...list].sort((a, b) => scoreSinglePiece(slot, b) - scoreSinglePiece(slot, a));

  const sorted2 = bestBySlot(slots2, 2);
  const sorted3 = bestBySlot(slots3, 3);
  const sorted4 = bestBySlot(slots4, 4);
  const sorted5 = bestBySlot(slots5, 5);

  if (sorted2[0] && sorted3[0] && sorted4[0] && sorted5[0]) {
    pushAnchor(sorted2[0], sorted3[0], sorted4[0], sorted5[0]);
  }

  const setBestAnchors: Array<{
    score: number;
    tuple: [CompiledEquipRef, CompiledEquipRef, CompiledEquipRef, CompiledEquipRef];
  }> = [];
  for (let sIdx = 0; sIdx < ev.setIdsAsc.length; sIdx++) {
    const p2 = sorted2.find((x) => x.setIdx === sIdx);
    const p3 = sorted3.find((x) => x.setIdx === sIdx);
    const p4 = sorted4.find((x) => x.setIdx === sIdx);
    const p5 = sorted5.find((x) => x.setIdx === sIdx);
    if (!p2 || !p3 || !p4 || !p5) continue;
    setBestAnchors.push({
      score: evalUnconstrained(neutralWeapon, p2, p3, p4, p5, neutralSoul),
      tuple: [p2, p3, p4, p5],
    });
  }
  setBestAnchors.sort((a, b) => b.score - a.score);
  for (let i = 0; i < Math.min(3, setBestAnchors.length); i++) {
    const [a2, a3, a4, a5] = setBestAnchors[i].tuple;
    pushAnchor(a2, a3, a4, a5);
  }

  const pickMaxCr = (list: CompiledEquipRef[]) => {
    let best = list[0];
    let bestScore = -1;
    for (const item of list) {
      let crVal = item.cand?.statVector[`fix:${ATTR_ID.CRIT_RATE}`] ?? 0;
      const crAffixLv = item.cand?.affixContrib['1009'] ?? 0;
      const crAffix2Lv = item.cand?.affixContrib['1022'] ?? 0;
      const setBonus = item.cand?.setId === '9' ? 0.08 : 0;
      crVal += crAffixLv * 0.02 + crAffix2Lv * 0.03 + setBonus;
      if (crVal > bestScore) {
        bestScore = crVal;
        best = item;
      }
    }
    return best;
  };
  pushAnchor(pickMaxCr(slots2), pickMaxCr(slots3), pickMaxCr(slots4), pickMaxCr(slots5));

  return anchors;
}

function shortlistWeaponSoulPairs(
  ev: CompiledEvaluator,
  sc: EvalScratch,
  slots1: CompiledEquipRef[],
  slots2: CompiledEquipRef[],
  slots3: CompiledEquipRef[],
  slots4: CompiledEquipRef[],
  slots5: CompiledEquipRef[],
  souls: CompiledSoulRef[],
  maxPairs: number,
): Array<[CompiledEquipRef, CompiledSoulRef]> {
  const neutralWeapon = makeEmptyEquipRef(1);
  const neutralSoul = souls[0];
  const anchors = buildRepresentativeArmorAnchors(
    ev,
    sc,
    slots2,
    slots3,
    slots4,
    slots5,
    neutralWeapon,
    neutralSoul,
  );

  const ranked: Array<{
    s1: CompiledEquipRef;
    soul: CompiledSoulRef;
    feasible: boolean;
    bestFeasibleScore: number;
    bestRawScore: number;
  }> = [];

  const hasConstraints =
    ev.minCritRate !== undefined ||
    ev.minHp !== undefined ||
    ev.minDef !== undefined ||
    ev.minOverdrive !== undefined;

  for (const soul of souls) {
    for (const s1 of slots1) {
      let bestFeasibleScore = -1;
      let bestRawScore = -1;
      let feasible = false;
      for (const [a2, a3, a4, a5] of anchors) {
        preparePrefix1234(sc, s1, a2, a3, a4);
        const out = evaluateFastCandidate(ev, sc, a5, soul);
        if (out.valid) {
          feasible = true;
          if (out.score > bestFeasibleScore) bestFeasibleScore = out.score;
          if (out.score > bestRawScore) bestRawScore = out.score;
        } else if (hasConstraints) {
          const prevMinCr = ev.minCritRate;
          const prevMinHp = ev.minHp;
          const prevMinDef = ev.minDef;
          const prevMinOd = ev.minOverdrive;
          ev.minCritRate = undefined;
          ev.minHp = undefined;
          ev.minDef = undefined;
          ev.minOverdrive = undefined;
          const rawOut = evaluateFastCandidate(ev, sc, a5, soul);
          ev.minCritRate = prevMinCr;
          ev.minHp = prevMinHp;
          ev.minDef = prevMinDef;
          ev.minOverdrive = prevMinOd;
          if (rawOut.score > bestRawScore) bestRawScore = rawOut.score;
        }
      }
      ranked.push({ s1, soul, feasible, bestFeasibleScore, bestRawScore });
    }
  }

  ranked.sort((a, b) => {
    if (a.feasible !== b.feasible) return a.feasible ? -1 : 1;
    if (a.feasible) return b.bestFeasibleScore - a.bestFeasibleScore;
    return b.bestRawScore - a.bestRawScore;
  });

  const k = Math.max(1, Math.min(ranked.length, maxPairs));
  return ranked.slice(0, k).map((r) => [r.s1, r.soul]);
}

// ============================================================================
// Shared Generator Core (Sync & Cooperative Async Execution)
// ============================================================================

function* createOptimizationGenerator(
  config: OptimizerConfig,
  callbacks: OptimizerCallbacks | undefined,
  outHolder: { result?: OptimizerResult },
): Generator<void, void, unknown> {
  const startTime = performance.now();
  const effectiveTeam = prepareOptimizerTeamConfig(config);
  const frozenEnv = buildFrozenTeamEnv(effectiveTeam, config.enemyConfig);

  const baselineInit = materializeCandidate(
    config,
    effectiveTeam,
    frozenEnv,
    effectiveTeam.mainDps.equips,
    effectiveTeam.mainDps.soul,
    0,
  );
  const baselineScore = baselineInit.score;
  const baselineLoadout: OptimizerCandidate = {
    ...baselineInit,
    vsBaselinePct: 0,
    vsBestPct: 0,
  };

  const pruned = prepareSlotCandidates(config, effectiveTeam);
  const ev = compileEvaluator(config, effectiveTeam, frozenEnv, pruned);
  const sc = createEvalScratch(ev);

  const slots1 = pruned.slots[1].map((c) => compileEquipRef(1, c, ev));
  const slots2 = pruned.slots[2].map((c) => compileEquipRef(2, c, ev));
  const slots3 = pruned.slots[3].map((c) => compileEquipRef(3, c, ev));
  const slots4 = pruned.slots[4].map((c) => compileEquipRef(4, c, ev));
  const slots5 = pruned.slots[5].map((c) => compileEquipRef(5, c, ev));
  const compiledSouls = ev.compiledSouls;

  const topN = Math.max(1, Math.trunc(config.topN || 10));
  const overallTop: RawWinner[] = [];
  const best4pcTop: RawWinner[] = [];
  const best2plus2Top: RawWinner[] = [];
  const bestRainbowTop: RawWinner[] = [];

  const exactLimit = config.exactExhaustiveLimit ?? 100_000;
  const armorCount = slots2.length * slots3.length * slots4.length * slots5.length;
  const pairCount = slots1.length * compiledSouls.length;
  const totalCombos = armorCount * pairCount;

  let pairsToSearch: Array<[CompiledEquipRef, CompiledSoulRef]>;
  let truncated = false;

  if (totalCombos <= exactLimit || pairCount <= 1) {
    pairsToSearch = [];
    for (const soul of compiledSouls) {
      for (const s1 of slots1) {
        pairsToSearch.push([s1, soul]);
      }
    }
  } else {
    const maxPairs = config.maxWeaponSoulPairs ?? 28;
    pairsToSearch = shortlistWeaponSoulPairs(
      ev,
      sc,
      slots1,
      slots2,
      slots3,
      slots4,
      slots5,
      compiledSouls,
      maxPairs,
    );
    truncated = pairsToSearch.length < pairCount;
  }

  const estimatedTotal = pairsToSearch.length * armorCount;
  let evaluatedCount = 0;

  for (let pIdx = 0; pIdx < pairsToSearch.length; pIdx++) {
    const [s1, soul] = pairsToSearch[pIdx];
    for (let i2 = 0; i2 < slots2.length; i2++) {
      const s2 = slots2[i2];
      for (let i3 = 0; i3 < slots3.length; i3++) {
        const s3 = slots3[i3];
        for (let i4 = 0; i4 < slots4.length; i4++) {
          const s4 = slots4[i4];
          preparePrefix1234(sc, s1, s2, s3, s4);

          for (let i5 = 0; i5 < slots5.length; i5++) {
            const s5 = slots5[i5];
            const res = evaluateFastCandidate(ev, sc, s5, soul);
            evaluatedCount++;

            if (res.valid) {
              const overallQualifies =
                overallTop.length < topN || res.score >= overallTop[overallTop.length - 1].score;
              const bucketList =
                res.bucket === '4pc'
                  ? best4pcTop
                  : res.bucket === '2+2'
                    ? best2plus2Top
                    : res.bucket === 'rainbow'
                      ? bestRainbowTop
                      : null;
              const bucketQualifies =
                bucketList !== null &&
                (bucketList.length < topN || res.score >= bucketList[bucketList.length - 1].score);
              if (overallQualifies || bucketQualifies) {
                const winner: RawWinner = {
                  s1,
                  s2,
                  s3,
                  s4,
                  s5,
                  soul,
                  score: res.score,
                  nonCrit: res.nonCrit,
                  crit: res.crit,
                  expected: res.expected,
                  effectiveCritRate: res.effectiveCritRate,
                  bucket: res.bucket,
                  tieKey: makeTieKey(s1, s2, s3, s4, s5, soul),
                };
                if (overallQualifies) insertTopN(overallTop, winner, topN);
                if (bucketQualifies) insertTopN(bucketList, winner, topN);
              }
            }

            if (evaluatedCount % PROGRESS_INTERVAL === 0) {
              if (callbacks?.shouldCancel?.()) {
                throw new OptimizerCancelledError();
              }
              callbacks?.onProgress?.(evaluatedCount, estimatedTotal, performance.now() - startTime);
            }
            if (evaluatedCount % YIELD_INTERVAL === 0) {
              yield;
              if (callbacks?.shouldCancel?.()) {
                throw new OptimizerCancelledError();
              }
            }
          }
        }
      }
    }
  }

  if (callbacks?.shouldCancel?.()) {
    throw new OptimizerCancelledError();
  }

  callbacks?.onProgress?.(evaluatedCount, estimatedTotal, performance.now() - startTime);

  const materializedMap = new Map<string, OptimizerCandidate>();
  const materializeWinner = (w: RawWinner): OptimizerCandidate => {
    const existing = materializedMap.get(w.tieKey);
    if (existing) return existing;
    const equips = buildLoadoutEquips(w.s1, w.s2, w.s3, w.s4, w.s5);
    const mat = materializeCandidate(
      config,
      effectiveTeam,
      frozenEnv,
      equips,
      w.soul.cand.config,
      baselineScore,
    );
    materializedMap.set(w.tieKey, mat);
    return mat;
  };

  const overall = overallTop.map(materializeWinner);
  const best4pc = best4pcTop.map(materializeWinner);
  const best2plus2 = best2plus2Top.map(materializeWinner);
  const bestRainbow = bestRainbowTop.map(materializeWinner);

  const bestScore = overall[0]?.score ?? 0;
  const finalizeVsBest = (list: OptimizerCandidate[]) => {
    for (const item of list) {
      item.vsBestPct = bestScore > 0 ? ((item.score - bestScore) / bestScore) * 100 : 0;
    }
  };
  finalizeVsBest(overall);
  finalizeVsBest(best4pc);
  finalizeVsBest(best2plus2);
  finalizeVsBest(bestRainbow);
  baselineLoadout.vsBestPct =
    bestScore > 0 ? ((baselineLoadout.score - bestScore) / bestScore) * 100 : 0;

  let recommendation: OptimizerRecommendation;
  if (overall.length === 0) {
    recommendation = {
      winnerBucket: 'rainbow',
      leadVsSecondPct: 0,
      summaryText: '当前约束条件下无满足条件的配装方案',
    };
  } else {
    const winner = overall[0];
    const bucketBestMap: Partial<Record<LoadoutBucket, OptimizerCandidate>> = {};
    if (best4pc[0]) bucketBestMap['4pc'] = best4pc[0];
    if (best2plus2[0]) bucketBestMap['2+2'] = best2plus2[0];
    if (bestRainbow[0]) bucketBestMap['rainbow'] = bestRainbow[0];
    const best2pc = overall.find((c) => c.bucket === '2pc');
    if (best2pc) bucketBestMap['2pc'] = best2pc;

    let runnerUp: OptimizerCandidate | null = null;
    for (const [b, cand] of Object.entries(bucketBestMap) as Array<[LoadoutBucket, OptimizerCandidate]>) {
      if (b === winner.bucket) continue;
      if (!runnerUp || cand.score > runnerUp.score) {
        runnerUp = cand;
      }
    }

    const leadVsSecondPct =
      runnerUp && runnerUp.score > 0
        ? ((winner.score - runnerUp.score) / runnerUp.score) * 100
        : 0;
    const bucketLabel = (b: LoadoutBucket) =>
      b === '4pc' ? '4件套' : b === '2+2' ? '2+2套装' : b === '2pc' ? '2件套+强散' : '纯强散';
    const baseGainStr = `${winner.vsBaselinePct >= 0 ? '+' : ''}${winner.vsBaselinePct.toFixed(2)}%`;
    const summaryText = runnerUp
      ? `推荐 ${winner.setSummary}（${bucketLabel(winner.bucket)}），领先次优方案（${bucketLabel(runnerUp.bucket)}）+${leadVsSecondPct.toFixed(2)}%，较当前配装 ${baseGainStr}`
      : `推荐 ${winner.setSummary}（${bucketLabel(winner.bucket)}），较当前配装 ${baseGainStr}`;

    recommendation = {
      winnerBucket: winner.bucket,
      leadVsSecondPct,
      summaryText,
    };
  }

  outHolder.result = {
    baselineScore,
    baselineLoadout,
    overall,
    best4pc,
    best2plus2,
    bestRainbow,
    recommendation,
    stats: {
      evaluatedCount,
      prunedCandidatesPerSlot: pruned.prunedCountsPerSlot,
      elapsedMs: performance.now() - startTime,
      truncated,
    },
  };
}

/**
 * Synchronous bucketed gear optimization (for Vitest, Node benchmarks, and direct calls).
 */
export function solveGearOptimization(
  config: OptimizerConfig,
  callbacks?: OptimizerCallbacks,
): OptimizerResult {
  const outHolder: { result?: OptimizerResult } = {};
  const gen = createOptimizationGenerator(config, callbacks, outHolder);
  while (!gen.next().done) {
    // Synchronous execution
  }
  return outHolder.result!;
}

function yieldToEventLoop(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(undefined);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Cooperative async bucketed gear optimization for Web Workers so cancel messages
 * and UI frame budgets remain responsive during large 6-slot searches.
 */
export async function solveGearOptimizationAsync(
  config: OptimizerConfig,
  callbacks?: OptimizerCallbacks,
): Promise<OptimizerResult> {
  const outHolder: { result?: OptimizerResult } = {};
  const gen = createOptimizationGenerator(config, callbacks, outHolder);
  while (true) {
    const step = gen.next();
    if (step.done) break;
    await yieldToEventLoop();
  }
  return outHolder.result!;
}

/**
 * Evaluate a single explicit loadout under the optimizer's effective team assumptions.
 */
export function evaluateLoadoutWithOptimizerEnv(
  config: OptimizerConfig,
  equips: Partial<Record<EquipSlot, EquipSlotConfig>>,
  soul: SoulConfig | null,
): OptimizerCandidate {
  const effectiveTeam = prepareOptimizerTeamConfig(config);
  const frozenEnv = buildFrozenTeamEnv(effectiveTeam, config.enemyConfig);
  const base = materializeCandidate(
    config,
    effectiveTeam,
    frozenEnv,
    effectiveTeam.mainDps.equips,
    effectiveTeam.mainDps.soul,
    0,
  );
  return materializeCandidate(config, effectiveTeam, frozenEnv, equips, soul, base.score);
}

export { buildEquipCandidate };
