import {
  dataset,
  getAffix,
  getEquip,
  getEquipsBySlot,
  getHero,
  getOverrides,
  getPet,
  getSoul,
} from '@/data/loader';
import type { EquipData, SoulData } from '@/data/types';
import {
  ATTR_ID,
  ELEMENT_ID_TO_NAME,
  ELEMENT_TO_DMG_ATTR,
  EQUIP_QUALITY_MULTIPLIERS,
  STAGE2_FIXED_TO_BASE,
  STAGE2_PCT_TO_BASE,
  bpsToRatio,
  f32,
  f32Mul,
  getAllHeroConversions,
  getAllPetConversions,
  isBugActive,
  resolveBugToggles,
  resolveComboEntryOverdrivePlan,
  resolveHeroElements,
  resolveSkillActionTags,
  truncToZero,
} from '@/engine';
import type {
  ComboEntry,
  ElementName,
  EquipSlot,
  EquipSlotConfig,
  SoulConfig,
  TeamConfig,
} from '@/engine';
import type { OptimizerConfig } from './types';

export interface EquipCandidate {
  slot: EquipSlot;
  config: EquipSlotConfig;
  equip: EquipData;
  setId: string | null;
  /** Ordered Stage 2 pct additions [baseAttrId, f32Ratio] matching computeHeroEquipAndSetStage2 */
  mainPct2: Array<[string, number]>;
  /** Ordered Stage 2 fixed additions [baseAttrId, f32Value] matching computeHeroEquipAndSetStage2 */
  mainFixed2: Array<[string, number]>;
  /** Unordered lookup map for dominance checks: key = `pct:${baseId}` | `fix:${baseId}` */
  statVector: Record<string, number>;
  /** Affix contributions from this slot (affixId -> level) */
  affixContrib: Record<string, number>;
  /** Explicit affix level overrides from locked slot config, if any */
  affixLevelOverrides?: Record<string, number>;
  /** Sorted unique affix IDs + setId grouping key */
  groupKey: string;
}

export interface SoulCandidate {
  config: SoulConfig | null;
  soul: SoulData | null;
  /** Stage 1 additions [attrId, f32Value] for '1' | '3' | '5' */
  stage1Adds: Array<[string, number]>;
  /** Stage 2 pct2 additions [baseAttrId, f32Value] */
  stage2Pct2: Array<[string, number]>;
  /** Stage 2 fixed2 additions [attrId, f32Value] */
  stage2Fixed2: Array<[string, number]>;
}

export interface PrunedSlotCandidates {
  slots: Record<EquipSlot, Array<EquipCandidate | null>>;
  souls: SoulCandidate[];
  rawCountsPerSlot: Record<string, number>;
  prunedCountsPerSlot: Record<string, number>;
  relevantBaseAttrs: Set<string>;
}

interface AffixPolarityInfo {
  negativeBaseAttrs: Set<string>;
}

const affixPolarityCache = new Map<string, AffixPolarityInfo>();

function getAffixPolarity(affixId: string): AffixPolarityInfo {
  const cached = affixPolarityCache.get(affixId);
  if (cached) return cached;
  const neg = new Set<string>();
  const affix = getAffix(affixId);
  if (affix) {
    for (const lv of affix.levels) {
      for (const [attrId, val] of Object.entries(lv.attributes)) {
        if (val < 0) {
          const base = STAGE2_PCT_TO_BASE[attrId] ?? STAGE2_FIXED_TO_BASE[attrId] ?? attrId;
          neg.add(base);
        }
      }
    }
  }
  const info = { negativeBaseAttrs: neg };
  affixPolarityCache.set(affixId, info);
  return info;
}

function resolveBaseAttr(attrId: string): string {
  return STAGE2_PCT_TO_BASE[attrId] ?? STAGE2_FIXED_TO_BASE[attrId] ?? attrId;
}

function getBasisAttrId(basis: string): string {
  if (basis === 'MAXHP' || basis === 'HP') return ATTR_ID.HP;
  if (basis === 'DEF') return ATTR_ID.DEF;
  return ATTR_ID.ATK;
}

/**
 * Collect the exact set of base attribute IDs that can influence the optimization
 * objective, active conversions, or user constraints.
 * Any equip stat outside this set has zero effect on score/constraints and can be
 * safely ignored during intra-group dominance checks.
 */
export function collectRelevantAttrIds(
  config: OptimizerConfig,
  effectiveTeam: TeamConfig,
): Set<string> {
  const relevant = new Set<string>();
  const mainDps = effectiveTeam.mainDps;
  const hero = getHero(mainDps.heroId);
  const pet = mainDps.pet ? getPet(mainDps.pet.petId) : undefined;

  // Constraints
  if (config.minCritRate !== undefined) relevant.add(ATTR_ID.CRIT_RATE);
  if (config.minHp !== undefined) relevant.add(ATTR_ID.HP);
  if (config.minDef !== undefined) relevant.add(ATTR_ID.DEF);
  if (config.minOverdrive !== undefined) relevant.add(ATTR_ID.OVERDRIVE);

  // Target entries
  const entries: ComboEntry[] =
    config.targetMode === 'single'
      ? config.singleEntry
        ? [config.singleEntry]
        : []
      : (config.comboEntries ?? []);

  const addActionDmgAttrs = (tags: string[]) => {
    relevant.add(ATTR_ID.GEN_DMG_BONUS);
    if (tags.includes('普攻')) relevant.add(ATTR_ID.NORMAL_DMG_BONUS);
    if (tags.includes('重击')) relevant.add(ATTR_ID.HEAVY_DMG_BONUS);
    if (tags.includes('星鸣技')) relevant.add(ATTR_ID.SKILL_DMG_BONUS);
    if (tags.includes('下落攻击')) relevant.add(ATTR_ID.PLUNGE_DMG_BONUS);
    if (tags.includes('星决技')) relevant.add(ATTR_ID.ULT_DMG_BONUS);
  };

  for (const entry of entries) {
    if (entry.specialAction) {
      if (entry.specialAction === 'counterParry') {
        continue;
      }
      if (entry.specialAction === 'coop2p' || entry.specialAction === 'coop3p') {
        relevant.add(ATTR_ID.OVERDRIVE);
        relevant.add(ATTR_ID.ELEM_DMG_FIRE);
        relevant.add(ATTR_ID.GEN_DMG_BONUS);
        relevant.add(ATTR_ID.CRIT_RATE);
        relevant.add(ATTR_ID.CRIT_DMG);
        continue;
      }
      relevant.add(ATTR_ID.ATK);
      relevant.add(ATTR_ID.OVERDRIVE);
      relevant.add(ATTR_ID.GEN_DMG_BONUS);
      if (entry.specialAction !== 'lightOverdriveTrue') {
        const el: ElementName =
          entry.specialAction === 'fireOverdriveBurn'
            ? '火'
            : entry.specialAction === 'lightMarkPeriodic'
              ? '光'
              : (entry.specialElement ?? '火');
        relevant.add(ELEMENT_TO_DMG_ATTR[el]);
        relevant.add(ATTR_ID.OVERDRIVE_CRIT_RATE);
        relevant.add(ATTR_ID.DEF_PEN_FLAT);
        relevant.add(ATTR_ID.DEF_PEN_PCT);
        relevant.add(ATTR_ID.COUNTER_DMG_MULT);
      }
      continue;
    }

    if (entry.actor === 'pet') {
      // Pet inherits ATK/DEF/HP from hero Stage 2 preFeedback & shares allAllies/partner buffs
      relevant.add(ATTR_ID.ATK);
      relevant.add(ATTR_ID.DEF);
      relevant.add(ATTR_ID.HP);
      relevant.add(ATTR_ID.OVERDRIVE);
      if (pet) {
        const skill = pet.battleSkills.find((s) => s.id === entry.skillId);
        if (skill) {
          const groups =
            entry.groupIndices && entry.groupIndices.length > 0
              ? skill.groups.filter((g) => entry.groupIndices!.includes(g.index))
              : skill.groups.filter((g) => g.damageType !== 12 && g.damageType !== 5);
          for (const g of groups) {
            const elem: ElementName =
              entry.elementOverride ?? (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
            relevant.add(ELEMENT_TO_DMG_ATTR[elem]);
            relevant.add(ATTR_ID.GEN_DMG_BONUS);
          }
        }
      }
      continue;
    }

    // Hero skill
    if (hero) {
      const skill = hero.skills.find((s) => s.id === entry.skillId);
      if (skill) {
        const groups =
          entry.groupIndices && entry.groupIndices.length > 0
            ? skill.groups.filter((g) => entry.groupIndices!.includes(g.index))
            : skill.groups.filter((g) => g.damageType !== 12 && g.damageType !== 8 && g.damageType !== 5);

        for (const g of groups) {
          const elem: ElementName =
            entry.elementOverride ?? (ELEMENT_ID_TO_NAME[String(g.damageElementalType)] ?? '无');
          const tags =
            entry.actionTagsOverride ??
            resolveSkillActionTags(skill.kind, `${g.actionLabel} ${g.names.join(' ')}`, elem, g.damageType, g.type);

          relevant.add(getBasisAttrId(g.basis));
          relevant.add(ATTR_ID.OVERDRIVE);
          relevant.add(ELEMENT_TO_DMG_ATTR[elem]);
          addActionDmgAttrs(tags);

          if (g.damageType !== 6) {
            relevant.add(ATTR_ID.DEF_PEN_FLAT);
            relevant.add(ATTR_ID.DEF_PEN_PCT);
            relevant.add(ATTR_ID.COUNTER_DMG_MULT);
            if (g.damageType === 10) {
              relevant.add(ATTR_ID.OVERDRIVE_CRIT_RATE);
            } else if (entry.canCrit ?? (g.damageType !== 7)) {
              relevant.add(ATTR_ID.CRIT_RATE);
              relevant.add(ATTR_ID.CRIT_DMG);
            }
          }
        }
      }
      if (entry.includeTriggeredOverdrive) {
        const odPlan = resolveComboEntryOverdrivePlan(mainDps.heroId, entry, mainDps.constellation);
        for (const item of odPlan) {
          relevant.add(ATTR_ID.ATK);
          relevant.add(ATTR_ID.OVERDRIVE);
          relevant.add(ATTR_ID.GEN_DMG_BONUS);
          relevant.add(ELEMENT_TO_DMG_ATTR[item.element]);
          relevant.add(ATTR_ID.OVERDRIVE_CRIT_RATE);
          relevant.add(ATTR_ID.DEF_PEN_FLAT);
          relevant.add(ATTR_ID.DEF_PEN_PCT);
          relevant.add(ATTR_ID.COUNTER_DMG_MULT);
        }
      }
    }
  }

  // MainDPS hero conversions & mainPet conversions & live Bug 3
  const toggles = resolveBugToggles(effectiveTeam);
  for (const hc of getAllHeroConversions()) {
    if (hc.heroId === mainDps.heroId && mainDps.constellation >= hc.constellationRequired) {
      relevant.add(resolveBaseAttr(hc.sourceAttrId));
    }
  }
  if (mainDps.pet) {
    for (const pc of getAllPetConversions()) {
      const matchesPet =
        pc.petId === mainDps.pet.petId ||
        (Array.isArray(pc.sharedPetIds) && pc.sharedPetIds.includes(mainDps.pet.petId));
      if (matchesPet) {
        const srcBase = resolveBaseAttr(pc.sourceAttrId);
        if (srcBase === ATTR_ID.ATK || srcBase === ATTR_ID.DEF || srcBase === ATTR_ID.HP) {
          // Pet inherits ATK/DEF/HP from hero stage2PreFeedback
          relevant.add(srcBase);
        }
      }
    }
  }
  if (isBugActive('bug-3-puyilong-reads-target-def', toggles)) {
    for (const t of [effectiveTeam.teammate1, effectiveTeam.teammate2]) {
      if (t?.pet && (t.pet.petId === '500135' || t.pet.petId === '500137')) {
        if (resolveHeroElements(mainDps.heroId).includes('地')) {
          relevant.add(ATTR_ID.DEF);
        }
      }
    }
  }

  return relevant;
}

/**
 * Materialize an EquipCandidate with precomputed Stage 2 main stats and affix levels.
 */
export function buildEquipCandidate(
  slot: EquipSlot,
  slotCfg: EquipSlotConfig,
): EquipCandidate | null {
  const equip = getEquip(slotCfg.equipId);
  if (!equip) return null;

  const qualityMult = EQUIP_QUALITY_MULTIPLIERS[slotCfg.quality] ?? EQUIP_QUALITY_MULTIPLIERS[5];
  const enhLv = Math.max(0, Math.min(equip.maxLevel, Math.trunc(slotCfg.enhanceLevel)));
  const star = Math.max(0, Math.min(equip.maxStar, Math.trunc(slotCfg.star ?? equip.maxStar)));

  const mainPct2: Array<[string, number]> = [];
  const mainFixed2: Array<[string, number]> = [];
  const statVector: Record<string, number> = {};

  for (const main of equip.main) {
    const baseAtLv = main.valuesByLevel[enhLv] ?? 0;
    const scaled = truncToZero(f32Mul(baseAtLv, qualityMult));
    const battleId = main.battleInfo;
    const pctBase = STAGE2_PCT_TO_BASE[battleId];
    if (pctBase) {
      const val = bpsToRatio(scaled);
      mainPct2.push([pctBase, val]);
      const k = `pct:${pctBase}`;
      statVector[k] = (statVector[k] ?? 0) + val;
    } else {
      const fixedBase = STAGE2_FIXED_TO_BASE[battleId];
      if (fixedBase) {
        const val = f32(scaled);
        mainFixed2.push([fixedBase, val]);
        const k = `fix:${fixedBase}`;
        statVector[k] = (statVector[k] ?? 0) + val;
      } else {
        const val = main.ratio ? bpsToRatio(scaled) : f32(scaled);
        mainFixed2.push([battleId, val]);
        const k = `fix:${battleId}`;
        statVector[k] = (statVector[k] ?? 0) + val;
      }
    }
  }

  const affixContrib: Record<string, number> = {};
  for (const entry of equip.entries) {
    if (entry.star <= star) {
      affixContrib[entry.id] = (affixContrib[entry.id] ?? 0) + entry.level;
    }
  }

  const sigIds = Object.keys(affixContrib).sort().join(',');
  const groupKey = `${equip.setId ?? 'none'}|${sigIds}`;

  return {
    slot,
    config: slotCfg,
    equip,
    setId: equip.setId,
    mainPct2,
    mainFixed2,
    statVector,
    affixContrib,
    affixLevelOverrides: slotCfg.affixLevelOverrides,
    groupKey,
  };
}

/**
 * Materialize a SoulCandidate with precomputed Stage 1 & Stage 2 stat contributions.
 */
export function buildSoulCandidate(soulCfg: SoulConfig | null): SoulCandidate {
  if (!soulCfg) {
    return { config: null, soul: null, stage1Adds: [], stage2Pct2: [], stage2Fixed2: [] };
  }
  const soul = getSoul(soulCfg.soulId);
  if (!soul) {
    return { config: soulCfg, soul: null, stage1Adds: [], stage2Pct2: [], stage2Fixed2: [] };
  }
  const lvIdx = Math.max(1, Math.min(soul.maxLevel, Math.trunc(soulCfg.level))) - 1;
  const stage1Adds: Array<[string, number]> = [];
  const stage2Pct2: Array<[string, number]> = [];
  const stage2Fixed2: Array<[string, number]> = [];

  for (const attr of soul.attributes) {
    const val = attr.values[lvIdx] ?? 0;
    if (attr.id === ATTR_ID.ATK || attr.id === ATTR_ID.DEF || attr.id === ATTR_ID.HP) {
      stage1Adds.push([attr.id, attr.isRatio ? bpsToRatio(val) : f32(val)]);
    } else {
      const pctBase = STAGE2_PCT_TO_BASE[attr.id];
      if (pctBase) {
        stage2Pct2.push([pctBase, bpsToRatio(val)]);
      } else {
        const fixedBase = STAGE2_FIXED_TO_BASE[attr.id];
        if (fixedBase) {
          stage2Fixed2.push([fixedBase, f32(val)]);
        } else {
          stage2Fixed2.push([attr.id, attr.isRatio ? bpsToRatio(val) : f32(val)]);
        }
      }
    }
  }

  return { config: soulCfg, soul, stage1Adds, stage2Pct2, stage2Fixed2 };
}

/**
 * Determine whether candidate A dominates candidate B within the SAME
 * (setId || 'none', sortedAffixIdSignature) group.
 * Both items are guaranteed to have the same setId and exact same set of affix IDs.
 */
function dominatesWithinGroup(
  a: EquipCandidate,
  b: EquipCandidate,
  relevantBaseAttrs: Set<string>,
): boolean {
  let strictlyBetter = false;

  // 1. Compare all relevant Stage 2 main stats (pct and fixed separately)
  for (const baseId of relevantBaseAttrs) {
    const aPct = a.statVector[`pct:${baseId}`] ?? 0;
    const bPct = b.statVector[`pct:${baseId}`] ?? 0;
    if (aPct < bPct) return false;
    if (aPct > bPct) strictlyBetter = true;

    const aFix = a.statVector[`fix:${baseId}`] ?? 0;
    const bFix = b.statVector[`fix:${baseId}`] ?? 0;
    if (aFix < bFix) return false;
    if (aFix > bFix) strictlyBetter = true;
  }

  // 2. Compare affix levels for each shared affix ID in the group signature
  for (const affixId of Object.keys(a.affixContrib)) {
    const aLv = a.affixContrib[affixId] ?? 0;
    const bLv = b.affixContrib[affixId] ?? 0;

    // If this affix has a negative attribute affecting a relevant base stat (e.g. 1018 -HP% or 1019 -DEF%),
    // only allow exact equality of affix level so trade-offs are never prematurely pruned.
    const polarity = getAffixPolarity(affixId);
    let hasRelevantNegative = false;
    for (const negBase of polarity.negativeBaseAttrs) {
      if (relevantBaseAttrs.has(negBase)) {
        hasRelevantNegative = true;
        break;
      }
    }
    if (hasRelevantNegative) {
      if (aLv !== bLv) return false;
    } else {
      if (aLv < bLv) return false;
      if (aLv > bLv) strictlyBetter = true;
    }
  }

  // If strictly better somewhere (and >= everywhere), A dominates B.
  // If 100% tied on ALL relevant stats and affix levels, deterministically keep the smaller equipId.
  if (strictlyBetter) return true;
  return a.equip.id < b.equip.id;
}

/**
 * Prune candidates within each slot while protecting distinct (setId, sortedAffixIdSignature) groups
 * so items unlocking different set bonuses or nonlinear Lv 1/5/9/10/15 affix steps are NEVER
 * compared against each other.
 */
export function pruneSlotEquips(
  candidates: EquipCandidate[],
  relevantBaseAttrs: Set<string>,
  disablePruning = false,
): EquipCandidate[] {
  if (disablePruning || candidates.length <= 1) {
    return candidates;
  }

  // Group by (setId || 'none', sortedAffixIdSignature)
  const groups = new Map<string, EquipCandidate[]>();
  for (const cand of candidates) {
    const list = groups.get(cand.groupKey);
    if (list) {
      list.push(cand);
    } else {
      groups.set(cand.groupKey, [cand]);
    }
  }

  const kept: EquipCandidate[] = [];
  for (const group of groups.values()) {
    if (group.length === 1) {
      kept.push(group[0]);
      continue;
    }

    // Keep maximal (Pareto non-dominated) elements within the exact same group
    for (let i = 0; i < group.length; i++) {
      const cand = group[i];
      let dominated = false;
      for (let j = 0; j < group.length; j++) {
        if (i === j) continue;
        if (dominatesWithinGroup(group[j], cand, relevantBaseAttrs)) {
          dominated = true;
          break;
        }
      }
      if (!dominated) {
        kept.push(cand);
      }
    }
  }

  return kept;
}

/**
 * Filter & prune all 5 equip slots and the soul slot according to OptimizerConfig.
 */
export function prepareSlotCandidates(
  config: OptimizerConfig,
  effectiveTeam: TeamConfig,
): PrunedSlotCandidates {
  const hero = getHero(effectiveTeam.mainDps.heroId);
  if (!hero) {
    throw new Error(`[optimizer] Unknown heroId: ${effectiveTeam.mainDps.heroId}`);
  }

  const minRarity = config.rarityFilter === '4and5star' ? 4 : 5;
  const equipIdAllowlist = config.candidateEquipIds ? new Set(config.candidateEquipIds) : null;
  const soulIdAllowlist = config.candidateSoulIds ? new Set(config.candidateSoulIds) : null;

  const relevantBaseAttrs = collectRelevantAttrIds(config, effectiveTeam);

  // Check if any active equip affix conditional buff exists in effectiveTeam;
  // note 1014 and 1015 are ALWAYS active in engine regardless of checkedBuffs,
  // and 1001/1003/1005/1007/1020/1022/1023/1024/1025 depend on affix levels.
  // Adding relevant affix stats isn't needed for dominance because dominatesWithinGroup
  // already compares affix levels directly inside each identical-affix-signature group!
  // Wait: make sure any affix-triggered relevant stat is respected via affix level comparison (already done!).
  void getOverrides();

  const slots = {} as Record<EquipSlot, Array<EquipCandidate | null>>;
  const rawCountsPerSlot: Record<string, number> = {};
  const prunedCountsPerSlot: Record<string, number> = {};

  for (const slot of [1, 2, 3, 4, 5] as const) {
    if (config.lockedSlots[slot]) {
      const existing = effectiveTeam.mainDps.equips[slot];
      const cand = existing ? buildEquipCandidate(slot, existing) : null;
      slots[slot] = [cand];
      rawCountsPerSlot[String(slot)] = 1;
      prunedCountsPerSlot[String(slot)] = 1;
      continue;
    }

    const rawEquips = getEquipsBySlot(slot).filter((eq) => {
      if (eq.rarity < minRarity) return false;
      if (equipIdAllowlist && !equipIdAllowlist.has(eq.id)) return false;
      return true;
    });

    const materialized: EquipCandidate[] = [];
    for (const eq of rawEquips) {
      const slotCfg: EquipSlotConfig = {
        equipId: eq.id,
        quality: config.quality,
        enhanceLevel: Math.max(0, Math.min(eq.maxLevel, Math.trunc(config.enhanceLevel))),
        star: config.useMaxStar ? eq.maxStar : 0,
      };
      const cand = buildEquipCandidate(slot, slotCfg);
      if (cand) materialized.push(cand);
    }

    const pruned = pruneSlotEquips(materialized, relevantBaseAttrs, config.disablePruning);
    rawCountsPerSlot[String(slot)] = materialized.length;
    prunedCountsPerSlot[String(slot)] = pruned.length;
    slots[slot] = pruned;
  }

  // Souls
  let souls: SoulCandidate[];
  if (config.lockedSlots.soul) {
    souls = [buildSoulCandidate(effectiveTeam.mainDps.soul ?? null)];
    rawCountsPerSlot.soul = 1;
    prunedCountsPerSlot.soul = 1;
  } else {
    const filteredSouls = dataset.souls.filter((s) => {
      if (s.rarity < minRarity) return false;
      if (s.professionId !== '0' && s.professionId !== '' && s.professionId !== hero.professionId) {
        return false;
      }
      if (soulIdAllowlist && !soulIdAllowlist.has(s.id)) return false;
      return true;
    });
    souls = filteredSouls.map((s) => {
      const cfg: SoulConfig = {
        soulId: s.id,
        level: Math.max(1, Math.min(s.maxLevel, Math.trunc(config.soulLevel))),
        stage: Math.max(1, Math.min(s.grades.length || 5, Math.trunc(config.soulStage))),
        activePassive: true,
      };
      return buildSoulCandidate(cfg);
    });
    if (souls.length === 0) {
      souls = [buildSoulCandidate(null)];
    }
    rawCountsPerSlot.soul = souls.length;
    prunedCountsPerSlot.soul = souls.length;
  }

  return {
    slots,
    souls,
    rawCountsPerSlot,
    prunedCountsPerSlot,
    relevantBaseAttrs,
  };
}
