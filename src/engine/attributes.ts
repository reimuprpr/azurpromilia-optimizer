import {
  dataset,
  getAffix,
  getAttribute,
  getEquip,
  getEquipSet,
  getHero,
  getPet,
  getPetFactor,
  getSoul,
} from '@/data/loader';
import {
  ARENA_PET_CRIT_RATE_ADD,
  ARENA_PET_POTENTIAL_MULT,
  ATTR_ID,
  EQUIP_QUALITY_MULTIPLIERS,
  HERO_BREAK_VALUE_560,
  HERO_BREAK_VALUE_770,
  PET_BOND_FEEDBACK_PER_LEVEL,
  PET_BOND_INHERITED_ATTR_IDS,
  PET_PULSE_ID_TO_BASE,
  STAGE2_FIXED_TO_BASE,
  STAGE2_PCT_TO_BASE,
  STANDARD_PET_CRIT_RATE_ADD,
  STANDARD_PET_POTENTIAL_MULT,
} from './constants';
import {
  applyAttributeClamp,
  bankersRound,
  bpsToRatio,
  f32,
  f32Add,
  f32Mul,
  pctToRatio,
  truncToZero,
} from './math';
import type {
  AttrMap,
  HeroBuildConfig,
  PetBuildConfig,
  PetStagePanelSnapshot,
  ScopedStage3Pool,
  StagePanelSnapshot,
  TaggedModifier,
} from './types';

function addAttr(map: AttrMap, key: string, delta: number): void {
  if (delta === 0) return;
  map[key] = f32Add(map[key] ?? 0, delta);
}

function isRatioAttr(attrId: string): boolean {
  return getAttribute(attrId)?.ratio ?? false;
}

/** Normalize raw dataset attribute value into engine units (decimals for ratios, raw for flats). */
function normalizeDatasetAttrValue(attrId: string, rawVal: number, forceRatio?: boolean): number {
  const ratio = forceRatio ?? isRatioAttr(attrId);
  return ratio ? bpsToRatio(rawVal) : f32(rawVal);
}

/**
 * Route an arbitrary dataset attribute map (containing 1/3/5/7/8/..., 1001/1003/1005/1229, 2001/2003/2005/2229)
 * into Stage 2 pct2 and fixed2 buckets.
 */
function routeStage2AttributeMap(
  attrs: Record<string, number>,
  pct2: AttrMap,
  fixed2: AttrMap,
): void {
  for (const [attrId, rawVal] of Object.entries(attrs)) {
    if (rawVal === 0) continue;
    const pctBase = STAGE2_PCT_TO_BASE[attrId];
    if (pctBase) {
      addAttr(pct2, pctBase, bpsToRatio(rawVal));
      continue;
    }
    const fixedBase = STAGE2_FIXED_TO_BASE[attrId];
    if (fixedBase) {
      addAttr(fixed2, fixedBase, f32(rawVal));
      continue;
    }
    addAttr(fixed2, attrId, normalizeDatasetAttrValue(attrId, rawVal));
  }
}

export interface HeroStage1Result {
  stage1: AttrMap;
  /** Stage 1 excluding constellation 3 & 5 flat attributes (used for UI white display) */
  stage1ExclConstellation: AttrMap;
  /** Constellation 3 & 5 flat base attributes included in stage1 */
  constellationStage1: AttrMap;
}

export function getHeroBaseBreakValue(heroId: string): number {
  if (HERO_BREAK_VALUE_770.has(heroId)) return 770;
  if (HERO_BREAK_VALUE_560.has(heroId)) return 560;
  return 375;
}

/**
 * Compute Hero Stage 1:
 *   levelBase + linjie (0..12 ranks) + starGift (0..60 runes) + soulMain (1,3,5) + constellation G3/G5
 * HP ('5') is truncated toward zero on Stage 1 write; ATK/DEF/OD template bases are banker's-rounded.
 */
export function computeHeroStage1(config: HeroBuildConfig): HeroStage1Result {
  const hero = getHero(config.heroId);
  if (!hero) {
    throw new Error(`[engine] Unknown heroId: ${config.heroId}`);
  }

  const lvIdx = Math.max(1, Math.min(hero.baseLevels.length, Math.trunc(config.level))) - 1;
  const rawBase = hero.baseLevels[lvIdx] ?? {};

  const stage1ExclConstellation: AttrMap = {};
  for (const [attrId, rawVal] of Object.entries(rawBase)) {
    if (attrId === ATTR_ID.HP) {
      stage1ExclConstellation[attrId] = truncToZero(rawVal);
    } else if (attrId === ATTR_ID.ATK || attrId === ATTR_ID.DEF || attrId === ATTR_ID.OVERDRIVE) {
      stage1ExclConstellation[attrId] = bankersRound(rawVal);
    } else if (attrId === ATTR_ID.BREAK_VALUE) {
      stage1ExclConstellation[attrId] = f32(rawVal);
    } else {
      stage1ExclConstellation[attrId] = normalizeDatasetAttrValue(attrId, rawVal);
    }
  }
  if (stage1ExclConstellation[ATTR_ID.BREAK_VALUE] === undefined) {
    stage1ExclConstellation[ATTR_ID.BREAK_VALUE] = getHeroBaseBreakValue(hero.id);
  }

  // 12-rank 临阶 promotions
  const rankLimit = Math.max(0, Math.min(hero.ranks.length, Math.trunc(config.rank)));
  for (let i = 0; i < rankLimit; i++) {
    const r = hero.ranks[i];
    if (!r) continue;
    for (const [attrId, val] of Object.entries(r.attributes)) {
      addAttr(stage1ExclConstellation, attrId, normalizeDatasetAttrValue(attrId, val));
    }
  }

  // 60-node 星赐 runes
  const allRunes = hero.ranks.flatMap((r) => r.runes.map((rune) => ({ rank: r.rank, rune })));
  if (typeof config.starGiftNodes === 'number') {
    const count = Math.max(0, Math.min(allRunes.length, Math.trunc(config.starGiftNodes)));
    for (let i = 0; i < count; i++) {
      for (const [attrId, val] of Object.entries(allRunes[i].rune.attributes)) {
        addAttr(stage1ExclConstellation, attrId, normalizeDatasetAttrValue(attrId, val));
      }
    }
  } else if (Array.isArray(config.starGiftNodes)) {
    const selected = new Set(config.starGiftNodes);
    for (const { rank, rune } of allRunes) {
      const compositeKey = `${rank}-${rune.slot}`;
      if (selected.has(compositeKey) || selected.has(rune.id)) {
        for (const [attrId, val] of Object.entries(rune.attributes)) {
          addAttr(stage1ExclConstellation, attrId, normalizeDatasetAttrValue(attrId, val));
        }
      }
    }
  }

  // Soul Stage 1 main attributes (1 = ATK, 3 = DEF, 5 = HP)
  if (config.soul) {
    const soul = getSoul(config.soul.soulId);
    if (soul) {
      const soulLvIdx = Math.max(1, Math.min(soul.maxLevel, Math.trunc(config.soul.level))) - 1;
      for (const attr of soul.attributes) {
        if (attr.id === ATTR_ID.ATK || attr.id === ATTR_ID.DEF || attr.id === ATTR_ID.HP) {
          const val = attr.values[soulLvIdx] ?? 0;
          addAttr(stage1ExclConstellation, attr.id, attr.isRatio ? bpsToRatio(val) : f32(val));
        }
      }
    }
  }

  // Constellation 3 & 5 base attributes enter Stage 1 (amplified by pct2, displayed as UI green)
  const constellationStage1: AttrMap = {};
  const constellation = Math.max(0, Math.min(6, Math.trunc(config.constellation)));
  for (const grade of hero.grades) {
    if (grade.grade <= constellation && (grade.grade === 3 || grade.grade === 5)) {
      for (const [attrId, rawVal] of Object.entries(grade.attributes)) {
        addAttr(constellationStage1, attrId, normalizeDatasetAttrValue(attrId, rawVal));
      }
    }
  }

  const stage1: AttrMap = { ...stage1ExclConstellation };
  for (const [attrId, val] of Object.entries(constellationStage1)) {
    addAttr(stage1, attrId, val);
  }

  return {
    stage1,
    stage1ExclConstellation,
    constellationStage1,
  };
}

export interface HeroEquipAndSetSummary {
  pct2: AttrMap;
  fixed2: AttrMap;
  affixLevels: Record<string, number>;
  setCounts: Record<string, number>;
}

/**
 * Resolve a single equipment piece's active affix levels at the given star rating.
 * Each entry `{ id, level, star }` in equip data specifies the new absolute level of
 * that affix unlocked/upgraded at `star` (not an additive delta on the same piece).
 * Across different equipped slots (1..5), resolved per-piece levels are summed.
 */
export function resolveSingleEquipAffixLevels(
  entries: ReadonlyArray<{ id: string; level: number; star: number }>,
  star: number,
): Record<string, number> {
  const pieceLevels: Record<string, number> = {};
  const pieceStars: Record<string, number> = {};
  for (const entry of entries) {
    if (entry.star > star) continue;
    const prevStar = pieceStars[entry.id];
    if (
      prevStar === undefined ||
      entry.star > prevStar ||
      (entry.star === prevStar && entry.level > (pieceLevels[entry.id] ?? 0))
    ) {
      pieceStars[entry.id] = entry.star;
      pieceLevels[entry.id] = entry.level;
    }
  }
  return pieceLevels;
}

/**
 * Aggregate equipment main stats (with quality scaling + truncToZero),
 * combined affix unconditional stats, and 2-piece set stats for a hero's 5 equip slots.
 */
export function computeHeroEquipAndSetStage2(config: HeroBuildConfig): HeroEquipAndSetSummary {
  const pct2: AttrMap = {};
  const fixed2: AttrMap = {};
  const affixLevels: Record<string, number> = {};
  const setCounts: Record<string, number> = {};

  const affixOverrides: Record<string, number> = {};
  for (const slotKey of [1, 2, 3, 4, 5] as const) {
    const slotCfg = config.equips[slotKey];
    if (!slotCfg) continue;
    const equip = getEquip(slotCfg.equipId);
    if (!equip) continue;

    const qualityMult = EQUIP_QUALITY_MULTIPLIERS[slotCfg.quality] ?? EQUIP_QUALITY_MULTIPLIERS[5];
    const enhLv = Math.max(0, Math.min(equip.maxLevel, Math.trunc(slotCfg.enhanceLevel)));

    // Main stats: single-piece truncToZero(f32(baseAtLv * qualityMult))
    for (const main of equip.main) {
      const baseAtLv = main.valuesByLevel[enhLv] ?? 0;
      const scaled = truncToZero(f32Mul(baseAtLv, qualityMult));
      const battleId = main.battleInfo;
      const pctBase = STAGE2_PCT_TO_BASE[battleId];
      if (pctBase) {
        addAttr(pct2, pctBase, bpsToRatio(scaled));
      } else {
        const fixedBase = STAGE2_FIXED_TO_BASE[battleId];
        if (fixedBase) {
          addAttr(fixed2, fixedBase, f32(scaled));
        } else {
          addAttr(fixed2, battleId, main.ratio ? bpsToRatio(scaled) : f32(scaled));
        }
      }
    }

    // Resolve single-piece affix levels up to equip star (replace on higher star), then sum across slots
    const star = Math.max(0, Math.min(equip.maxStar, Math.trunc(slotCfg.star ?? equip.maxStar)));
    const pieceAffixLevels = resolveSingleEquipAffixLevels(equip.entries, star);
    for (const [id, lv] of Object.entries(pieceAffixLevels)) {
      affixLevels[id] = (affixLevels[id] ?? 0) + lv;
    }
    if (slotCfg.affixLevelOverrides) {
      for (const [id, lv] of Object.entries(slotCfg.affixLevelOverrides)) {
        affixOverrides[id] = lv;
      }
    }

    // Set count
    if (equip.setId) {
      setCounts[equip.setId] = (setCounts[equip.setId] ?? 0) + 1;
    }
  }

  for (const [id, lv] of Object.entries(affixOverrides)) {
    affixLevels[id] = lv;
  }

  // Apply unconditional affix stats at combined level (capped at affix.maxLevel)
  for (const [affixId, rawLv] of Object.entries(affixLevels)) {
    const affix = getAffix(affixId);
    if (!affix || rawLv <= 0) continue;
    const clampedLv = Math.min(affix.maxLevel, Math.trunc(rawLv));
    affixLevels[affixId] = clampedLv;
    const lvData = affix.levels.find((l) => l.level === clampedLv) ?? affix.levels[clampedLv - 1];
    if (lvData) {
      routeStage2AttributeMap(lvData.attributes, pct2, fixed2);
    }
  }

  // Apply unconditional 2-piece set stats
  for (const [setId, count] of Object.entries(setCounts)) {
    if (count < 2) continue;
    const equipSet = getEquipSet(setId);
    if (!equipSet) continue;
    const twoPiece = equipSet.effects.find((ef) => ef.pieces === 2);
    if (twoPiece && !twoPiece.conditional) {
      routeStage2AttributeMap(twoPiece.attributes, pct2, fixed2);
    }
  }

  return { pct2, fixed2, affixLevels, setCounts };
}

export interface HeroStage2PreResult {
  stage1: AttrMap;
  stage1ExclConstellation: AttrMap;
  stage2PreFeedback: AttrMap;
  affixLevels: Record<string, number>;
  setCounts: Record<string, number>;
}

/**
 * Compute Hero Stage 2 EXCLUDING pet bond feedback (Step 2 of team order).
 * HP is NOT truncated here so pet bond inheritance and 88 conversions read exact float32.
 */
export function computeHeroStage2PreFeedback(
  config: HeroBuildConfig,
  extraStage2Pct?: AttrMap,
  extraStage2Fixed?: AttrMap,
): HeroStage2PreResult {
  const hero = getHero(config.heroId);
  if (!hero) {
    throw new Error(`[engine] Unknown heroId: ${config.heroId}`);
  }

  const s1Res = computeHeroStage1(config);
  const { pct2, fixed2, affixLevels, setCounts } = computeHeroEquipAndSetStage2(config);

  // Soul Stage 2 substats (1001/1003/1005/2229/7/8/230)
  if (config.soul) {
    const soul = getSoul(config.soul.soulId);
    if (soul) {
      const soulLvIdx = Math.max(1, Math.min(soul.maxLevel, Math.trunc(config.soul.level))) - 1;
      for (const attr of soul.attributes) {
        if (attr.id === ATTR_ID.ATK || attr.id === ATTR_ID.DEF || attr.id === ATTR_ID.HP) {
          continue; // Already in Stage 1
        }
        const val = attr.values[soulLvIdx] ?? 0;
        const pctBase = STAGE2_PCT_TO_BASE[attr.id];
        if (pctBase) {
          addAttr(pct2, pctBase, bpsToRatio(val));
        } else {
          const fixedBase = STAGE2_FIXED_TO_BASE[attr.id];
          if (fixedBase) {
            addAttr(fixed2, fixedBase, f32(val));
          } else {
            addAttr(fixed2, attr.id, attr.isRatio ? bpsToRatio(val) : f32(val));
          }
        }
      }
    }
  }

  // Affinity Lv 1..10 fixed Stage 2 bonuses
  const affLv = Math.max(0, Math.min(10, Math.trunc(config.affinityLevel)));
  for (const fav of hero.favorability) {
    if (fav.level <= affLv) {
      routeStage2AttributeMap(fav.attributes, pct2, fixed2);
    }
  }

  // Optional custom Stage 2 overrides (e.g. from CustomBuffInput with stage2Pct / stage2Fixed)
  if (extraStage2Pct) {
    for (const [k, v] of Object.entries(extraStage2Pct)) {
      addAttr(pct2, k, v);
    }
  }
  if (extraStage2Fixed) {
    for (const [k, v] of Object.entries(extraStage2Fixed)) {
      addAttr(fixed2, k, v);
    }
  }

  const allKeys = new Set([
    ...Object.keys(s1Res.stage1),
    ...Object.keys(pct2),
    ...Object.keys(fixed2),
  ]);
  const stage2PreFeedback: AttrMap = {};
  for (const k of allKeys) {
    const s1 = f32(s1Res.stage1[k] ?? 0);
    const p2 = f32(pct2[k] ?? 0);
    const fx2 = f32(fixed2[k] ?? 0);
    const scaled = p2 === 0 ? s1 : f32Mul(s1, f32Add(1, p2));
    stage2PreFeedback[k] = f32Add(scaled, fx2);
  }

  return {
    stage1: s1Res.stage1,
    stage1ExclConstellation: s1Res.stage1ExclConstellation,
    stage2PreFeedback,
    affixLevels,
    setCounts,
  };
}

/**
 * Compute pet bond feedback fixed stats for hero Stage 2 (Step 4 of team order).
 */
export function computePetBondFeedback(pet: PetBuildConfig | null): AttrMap {
  if (!pet || pet.mode === 'arena' || pet.bondLevel <= 0) {
    return {};
  }
  const lv = Math.max(0, Math.min(10, Math.trunc(pet.bondLevel)));
  return {
    [ATTR_ID.ATK]: f32Mul(PET_BOND_FEEDBACK_PER_LEVEL[ATTR_ID.ATK], lv),
    [ATTR_ID.DEF]: f32Mul(PET_BOND_FEEDBACK_PER_LEVEL[ATTR_ID.DEF], lv),
    [ATTR_ID.HP]: f32Mul(PET_BOND_FEEDBACK_PER_LEVEL[ATTR_ID.HP], lv),
    [ATTR_ID.OVERDRIVE]: f32Mul(PET_BOND_FEEDBACK_PER_LEVEL[ATTR_ID.OVERDRIVE], lv),
  };
}

/**
 * Build final Hero StagePanelSnapshot by injecting pet bond feedback into Stage 2 (Step 4).
 */
export function finalizeHeroStage2Snapshot(
  pre: HeroStage2PreResult,
  bondFeedback: AttrMap,
): StagePanelSnapshot {
  const stage2: AttrMap = { ...pre.stage2PreFeedback };
  for (const [k, v] of Object.entries(bondFeedback)) {
    stage2[k] = f32Add(stage2[k] ?? 0, v);
  }

  const buildUiTriple = (attrId: '1' | '3' | '5') => {
    const whiteRaw = pre.stage1ExclConstellation[attrId] ?? 0;
    const totalRaw = stage2[attrId] ?? 0;
    const white = attrId === '5' ? truncToZero(whiteRaw) : bankersRound(whiteRaw);
    const total = attrId === '5' ? truncToZero(totalRaw) : bankersRound(totalRaw);
    return {
      white,
      green: total - white,
      total,
    };
  };

  const merged: AttrMap = {};
  for (const [k, v] of Object.entries(stage2)) {
    if (k === '1' || k === '3' || k === '5') continue;
    if (k === ATTR_ID.OVERDRIVE || k === ATTR_ID.BREAK_VALUE) {
      merged[k] = bankersRound(v);
    } else {
      merged[k] = v;
    }
  }

  return {
    stage1: pre.stage1,
    stage2PreFeedback: pre.stage2PreFeedback,
    bondFeedback,
    stage2,
    stage3Preview: { ...stage2 },
    uiDisplay: {
      '1': buildUiTriple('1'),
      '3': buildUiTriple('3'),
      '5': buildUiTriple('5'),
      merged,
    },
  };
}

function getPetPotentialValue(
  attrId: string,
  potentials: PetBuildConfig['potentials'],
  mode: PetBuildConfig['mode'],
): { mult: number; additive: number } {
  const multTable = mode === 'arena' ? ARENA_PET_POTENTIAL_MULT : STANDARD_PET_POTENTIAL_MULT;
  const crTable = mode === 'arena' ? ARENA_PET_CRIT_RATE_ADD : STANDARD_PET_CRIT_RATE_ADD;

  switch (attrId) {
    case ATTR_ID.ATK:
      return { mult: multTable[Math.max(1, Math.min(9, potentials.atk)) - 1], additive: 0 };
    case ATTR_ID.DEF:
      return { mult: multTable[Math.max(1, Math.min(9, potentials.def)) - 1], additive: 0 };
    case ATTR_ID.HP:
      return { mult: multTable[Math.max(1, Math.min(9, potentials.hp)) - 1], additive: 0 };
    case ATTR_ID.OVERDRIVE:
      return { mult: multTable[Math.max(1, Math.min(9, potentials.overdrive)) - 1], additive: 0 };
    case ATTR_ID.BREAK_VALUE:
      return { mult: multTable[Math.max(1, Math.min(9, potentials.breakValue)) - 1], additive: 0 };
    case ATTR_ID.CRIT_RATE:
      return { mult: 1, additive: crTable[Math.max(1, Math.min(9, potentials.critRate)) - 1] };
    default:
      return { mult: 1, additive: 0 };
  }
}

/**
 * Compute Pet Stage 1 & Stage 2 (including bond inheritance from heroStage2PreFeedback).
 * Handles both 'standard' (2001/2003/2005 -> Stage 1) and 'arena' (2001/2003/2005 -> Stage 2) modes.
 */
export function computePetStagePanel(
  config: PetBuildConfig,
  heroStage2PreFeedback: AttrMap | null,
  extraStage2Pct?: AttrMap,
  extraStage2Fixed?: AttrMap,
): PetStagePanelSnapshot {
  const pet = getPet(config.petId);
  if (!pet) {
    throw new Error(`[engine] Unknown petId: ${config.petId}`);
  }

  const mode = config.mode;
  const lv = Math.max(1, Math.min(100, Math.trunc(config.level)));
  const lvIdx = lv - 1;

  const speciesLvBase: AttrMap = {};
  if (mode === 'arena') {
    const arenaMetaLv = (dataset.petArenaMeta.levelAttributes as Array<Record<string, number>>)[lvIdx] ?? {};
    const arenaPetBase = pet.arena?.baseAttributes ?? {};
    const scaledSet = new Set(dataset.petArenaMeta.scaledAttributes);
    const arenaRatioKeys = new Set([
      ATTR_ID.CRIT_RATE,
      ATTR_ID.CRIT_DMG,
      ATTR_ID.OVERDRIVE_CRIT_RATE,
      '61',
      '62',
      '63',
      '64',
      '65',
      '66',
      '67',
      '68',
      '69',
      '70',
      '221',
      '222',
    ]);

    const allKeys = new Set([...Object.keys(arenaMetaLv), ...Object.keys(arenaPetBase)]);
    for (const k of allKeys) {
      if (scaledSet.has(k)) {
        const lvVal = arenaMetaLv[k] ?? 0;
        const coeffRaw = arenaPetBase[k] ?? 10000;
        const coeff = bpsToRatio(coeffRaw);
        speciesLvBase[k] = f32Mul(lvVal, coeff);
      } else if (arenaPetBase[k] !== undefined) {
        const raw = arenaPetBase[k];
        speciesLvBase[k] = arenaRatioKeys.has(k) ? bpsToRatio(raw) : f32(raw);
      } else if (arenaMetaLv[k] !== undefined) {
        speciesLvBase[k] = f32(arenaMetaLv[k]);
      }
    }
    // Standardize arena Crit Damage to 150% (1.5)
    speciesLvBase[ATTR_ID.CRIT_DMG] = f32(1.5);
  } else {
    for (const [k, curve] of Object.entries(pet.baseAttributes)) {
      const rawVal = curve[lvIdx] ?? 0;
      speciesLvBase[k] = normalizeDatasetAttrValue(k, rawVal);
    }
  }

  // Pulse nodes (0..20)
  const pulseStage1: AttrMap = {};
  const pulseStage2: AttrMap = {};
  const allPulseNodes = pet.pulseStages.flatMap((s) => s.nodes);
  const pulseCount = Math.max(0, Math.min(allPulseNodes.length, Math.trunc(config.pulseNodes)));
  if (pulseCount > 0) {
    const selectedNode = allPulseNodes[pulseCount - 1];
    for (const bonus of selectedNode.cumulativeBonuses) {
      const targetStage = mode === 'arena' ? bonus.arenaStage : bonus.standardStage;
      const baseAttrId = PET_PULSE_ID_TO_BASE[bonus.id] ?? bonus.id;
      const val = bonus.isRatio ? pctToRatio(bonus.value) : f32(bonus.value);
      if (targetStage === 1) {
        addAttr(pulseStage1, baseAttrId, val);
      } else {
        addAttr(pulseStage2, baseAttrId, val);
      }
    }
  }

  // Stage 1: ((speciesLvBase * personalityMult) * potentialMult) + pulseStage1 + potentialAdditive
  const stage1: AttrMap = {};
  const stage1Keys = new Set([
    ...Object.keys(speciesLvBase),
    ...Object.keys(pulseStage1),
  ]);
  for (const k of stage1Keys) {
    const base = f32(speciesLvBase[k] ?? 0);
    const pers = f32(config.personalityMultiplier?.[k] ?? 1.0);
    const { mult: potMult, additive: potAdd } = getPetPotentialValue(k, config.potentials, mode);
    const scaled = f32Mul(f32Mul(base, pers), potMult);
    const combined = f32Add(f32Add(scaled, pulseStage1[k] ?? 0), potAdd);
    stage1[k] = k === ATTR_ID.HP ? truncToZero(combined) : combined;
  }

  // Stage 2 pct2 & fixed2 from static factors, research, arena pulseStage2, and extras
  const petPct2: AttrMap = {};
  const petFixed2: AttrMap = { ...pulseStage2 };

  for (const factorId of config.factors) {
    const factor = getPetFactor(factorId);
    if (!factor || !factor.static) continue;
    routeStage2AttributeMap(factor.attributes, petPct2, petFixed2);
  }

  if (mode === 'standard' && (config.researchLevel ?? 0) > 0) {
    const resLv = Math.trunc(config.researchLevel ?? 0);
    for (const r of pet.researchLevels) {
      if (r.level <= resLv) {
        for (const item of r.personal) {
          const val = item.isRatio ? bpsToRatio(item.value) : f32(item.value);
          const pctBase = STAGE2_PCT_TO_BASE[item.id];
          const fixedBase = STAGE2_FIXED_TO_BASE[item.id];
          if (pctBase) addAttr(petPct2, pctBase, val);
          else if (fixedBase) addAttr(petFixed2, fixedBase, val);
          else addAttr(petFixed2, item.id, val);
        }
      }
    }
  }

  if (extraStage2Pct) {
    for (const [k, v] of Object.entries(extraStage2Pct)) addAttr(petPct2, k, v);
  }
  if (extraStage2Fixed) {
    for (const [k, v] of Object.entries(extraStage2Fixed)) addAttr(petFixed2, k, v);
  }

  // Bond inheritance (8% + 1% * bondLv strictly for ATK/DEF/HP from heroStage2PreFeedback)
  const bondInheritExact: AttrMap = {};
  const bondInheritFloored: AttrMap = {};
  if (mode === 'standard' && heroStage2PreFeedback && config.bondLevel > 0) {
    const bondLv = Math.max(0, Math.min(10, Math.trunc(config.bondLevel)));
    const ratio = f32Add(0.08, f32Mul(0.01, bondLv));
    for (const k of PET_BOND_INHERITED_ATTR_IDS) {
      const heroVal = f32(heroStage2PreFeedback[k] ?? 0);
      const exact = f32Mul(heroVal, ratio);
      bondInheritExact[k] = exact;
      bondInheritFloored[k] = truncToZero(exact);
    }
  }

  // Combine Stage 2 + connection disorder decay (only standard mode ATK/DEF/HP)
  const decayRatio = mode === 'standard' ? Math.max(0, Math.min(1, config.connectionDecayRatio ?? 0)) : 0;
  const decayFactor = decayRatio > 0 ? f32(1 - decayRatio) : 1;

  const stage2Keys = new Set([
    ...Object.keys(stage1),
    ...Object.keys(petPct2),
    ...Object.keys(petFixed2),
    ...Object.keys(bondInheritExact),
  ]);
  const stage2: AttrMap = {};
  const stage2UiExact: AttrMap = {};

  for (const k of stage2Keys) {
    const s1 = f32(stage1[k] ?? 0);
    const p2 = f32(petPct2[k] ?? 0);
    const fx2 = f32(petFixed2[k] ?? 0);
    const scaled = p2 === 0 ? s1 : f32Mul(s1, f32Add(1, p2));

    let valExact = f32Add(scaled, f32Add(fx2, bondInheritExact[k] ?? 0));
    let valUi = f32Add(scaled, f32Add(fx2, bondInheritFloored[k] ?? 0));

    if (decayRatio > 0 && (k === ATTR_ID.ATK || k === ATTR_ID.DEF || k === ATTR_ID.HP)) {
      valExact = f32Mul(valExact, decayFactor);
      valUi = f32Mul(valUi, decayFactor);
    }
    stage2[k] = valExact;
    stage2UiExact[k] = valUi;
  }

  const buildPetUiTriple = (attrId: '1' | '3' | '5') => {
    const whiteRaw = stage1[attrId] ?? 0;
    const totalRaw = stage2UiExact[attrId] ?? 0;
    const white = attrId === '5' ? truncToZero(whiteRaw) : bankersRound(whiteRaw);
    const total = attrId === '5' ? truncToZero(totalRaw) : bankersRound(totalRaw);
    return {
      white,
      green: total - white,
      total,
    };
  };

  const merged: AttrMap = {};
  for (const [k, v] of Object.entries(stage2)) {
    if (k === '1' || k === '3' || k === '5') continue;
    merged[k] = k === ATTR_ID.OVERDRIVE || k === ATTR_ID.BREAK_VALUE ? bankersRound(v) : v;
  }

  return {
    stage1,
    bondInheritanceExact: bondInheritExact,
    bondInheritanceFloored: bondInheritFloored,
    stage2,
    stage2UiExact,
    stage3Preview: { ...stage2 },
    uiDisplay: {
      '1': buildPetUiTriple('1'),
      '3': buildPetUiTriple('3'),
      '5': buildPetUiTriple('5'),
      merged,
    },
  };
}

/**
 * Filter a Stage 3 modifier pool by actionTags and optional skill/segment context:
 * - requiredTags (OR): empty OR intersects actionTags
 * - requiredAllTags (AND): every tag must be present in actionTags
 * - requiredSkillIds: ctx.skillId must be included
 * - requiredSegmentIds: ctx.segmentId must be included
 */
export function doesModifierMatchTags(
  mod: TaggedModifier,
  actionTags: readonly string[],
  ctx?: { skillId?: string; segmentId?: string },
): boolean {
  if (mod.requiredTags.length > 0) {
    if (actionTags.length === 0) return false;
    let matchedOr = false;
    for (let i = 0; i < mod.requiredTags.length; i++) {
      if (actionTags.includes(mod.requiredTags[i])) {
        matchedOr = true;
        break;
      }
    }
    if (!matchedOr) return false;
  }

  if (mod.requiredAllTags && mod.requiredAllTags.length > 0) {
    if (actionTags.length === 0) return false;
    for (let i = 0; i < mod.requiredAllTags.length; i++) {
      if (!actionTags.includes(mod.requiredAllTags[i])) return false;
    }
  }

  if (mod.requiredSkillIds && mod.requiredSkillIds.length > 0) {
    if (!ctx?.skillId || !mod.requiredSkillIds.includes(ctx.skillId)) return false;
  }

  if (mod.requiredSegmentIds && mod.requiredSegmentIds.length > 0) {
    if (!ctx?.segmentId || !mod.requiredSegmentIds.includes(ctx.segmentId)) return false;
  }

  return true;
}

/**
 * Compute Stage 3 attribute value for a single attribute ID given Stage 2, Stage 3 pool, and actionTags.
 * Applies exact float32 formula:
 *   clamp(f32(f32(stage2[k] + baseAdd) * f32(1 + pct)) + fixedAdd)
 * and truncToZero on HP unless isSnapshotRead is true.
 */
export function resolveStage3Attribute(
  attrId: string,
  stage2Value: number,
  pool: ScopedStage3Pool,
  actionTags: readonly string[],
  isSnapshotRead = false,
  ctx?: { skillId?: string; segmentId?: string },
): number {
  let baseAdd = 0;
  let pct = 0;
  let fixedAdd = 0;

  for (let i = 0; i < pool.modifiers.length; i++) {
    const mod = pool.modifiers[i];
    if (mod.attrId !== attrId) continue;
    if (!doesModifierMatchTags(mod, actionTags, ctx)) continue;
    if (mod.injectMode === 'baseAdd') {
      baseAdd = f32Add(baseAdd, mod.value);
    } else if (mod.injectMode === 'pct') {
      pct = f32Add(pct, mod.value);
    } else {
      fixedAdd = f32Add(fixedAdd, mod.value);
    }
  }

  const s2 = baseAdd === 0 ? f32(stage2Value) : f32Add(stage2Value, baseAdd);
  const scaled = pct === 0 ? s2 : f32Mul(s2, f32Add(1, pct));
  const raw3 = fixedAdd === 0 ? scaled : f32Add(scaled, fixedAdd);
  const clamped = applyAttributeClamp(attrId, raw3);

  if (attrId === ATTR_ID.HP && !isSnapshotRead) {
    return truncToZero(clamped);
  }
  return clamped;
}

/**
 * Compute full Stage 3 snapshot across all relevant attributes for a given actionTags context.
 */
export function resolveStage3Snapshot(
  stage2: AttrMap,
  pool: ScopedStage3Pool,
  actionTags: readonly string[],
  isSnapshotRead = false,
  ctx?: { skillId?: string; segmentId?: string },
): AttrMap {
  const keys = new Set<string>(Object.keys(stage2));
  for (const mod of pool.modifiers) {
    if (doesModifierMatchTags(mod, actionTags, ctx)) {
      keys.add(mod.attrId);
    }
  }
  const result: AttrMap = {};
  for (const k of keys) {
    result[k] = resolveStage3Attribute(k, stage2[k] ?? 0, pool, actionTags, isSnapshotRead, ctx);
  }
  return result;
}
