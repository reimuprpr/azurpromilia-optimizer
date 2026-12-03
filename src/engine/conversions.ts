import { getHero, getOverrides, getPet } from '@/data/loader';
import {
  ATTR_ID,
  ELEMENT_NAME_TO_ID,
} from './constants';
import { f32, f32Add, f32Mul } from './math';
import type {
  AttrMap,
  BugToggles,
  CheckedBuffConfig,
  ConversionEvalResult,
  ElementName,
  HeroBuildConfig,
  KnownBugId,
  PetBuildConfig,
  ScopedStage3Pool,
  StagePanelSnapshot,
  PetStagePanelSnapshot,
  TeamMemberRole,
} from './types';

export interface HeroConversionDef {
  id: string;
  heroId: string;
  heroName: string;
  skillId: string;
  skillName?: string;
  constellationRange: string;
  constellationRequired: number;
  constellationId?: string;
  constellationName?: string;
  replacesConversionId?: string;
  sourceAttrId: string;
  sourceAttrName: string;
  targetAttrIds: string[];
  targetAttrName: string;
  readStage: 'stage2';
  injectStage: 'stage3';
  injectMode: 'fixedAdd' | 'pct';
  scope: 'allAllies' | 'mainControl' | 'buffHolder';
  base: number;
  exactSlopePerPoint: number;
  cap: number | null;
  maxStacks: number;
  bugId?: KnownBugId;
  liveBehavior?: Record<string, unknown>;
  fixedBehavior?: Record<string, unknown>;
}

export interface PetConversionLevelDef {
  level: number;
  base: number;
  exactSlopePerUnit?: number;
  exactSlopePerPoint: number;
  cap: number | null;
  displayCap?: number | null;
  thresholdSourceValue?: number | null;
}

export interface PetConversionDef {
  id: string;
  petId: string;
  petName: string;
  sharedPetIds?: string[];
  sharedSkillIds?: string[];
  petSkillId: string;
  petSkillName: string;
  petSkillSource: 'battle' | 'trait';
  duelSupported: boolean;
  sourceAttrId: string;
  sourceAttrName: string;
  targetAttrId: string;
  targetAttrName: string;
  targetElement: ElementName | null;
  readStage: 'stage2';
  injectStage: 'stage3';
  injectMode: 'fixedAdd' | 'pct';
  scope:
    | 'allAllies'
    | 'elementPartner'
    | 'fieldAllies'
    | 'otherAllies'
    | 'enemy'
    | 'elementAllies'
    | 'selfAndPartner'
    | 'selfAndElementPartner'
    | 'self';
  unitSize?: number;
  maxStacks: number;
  levels: PetConversionLevelDef[];
  bugId?: KnownBugId;
  liveBehavior?: Record<string, unknown>;
  fixedBehavior?: Record<string, unknown>;
}

export function getAllHeroConversions(): HeroConversionDef[] {
  return (getOverrides().statConversions.heroConversions as unknown as HeroConversionDef[]) ?? [];
}

export function getAllPetConversions(): PetConversionDef[] {
  return (getOverrides().statConversions.petConversions as unknown as PetConversionDef[]) ?? [];
}

/** Check whether a specific live-game bug is active under the given BugToggles. */
export function isBugActive(bugId: KnownBugId | undefined, toggles: BugToggles): boolean {
  if (!bugId) return false;
  if (toggles.overrides && toggles.overrides[bugId] !== undefined) {
    return Boolean(toggles.overrides[bugId]);
  }
  return toggles.mode === 'live';
}

/**
 * Determine active hero conversion definitions for a given hero & constellation level,
 * automatically superseding lower-constellation entries via `replacesConversionId`.
 */
export function resolveHeroConversionDefsForHero(
  heroId: string,
  constellation: number,
): HeroConversionDef[] {
  const all = getAllHeroConversions().filter(
    (c) => c.heroId === heroId && constellation >= c.constellationRequired,
  );
  const replaced = new Set<string>();
  for (const c of all) {
    if (c.replacesConversionId) {
      replaced.add(c.replacesConversionId);
    }
  }
  return all.filter((c) => !replaced.has(c.id));
}

/**
 * Determine pet conversion definitions belonging to a given petId (including shared evolutionary lines).
 */
export function resolvePetConversionDefsForPet(petId: string): PetConversionDef[] {
  return getAllPetConversions().filter(
    (c) => c.petId === petId || (Array.isArray(c.sharedPetIds) && c.sharedPetIds.includes(petId)),
  );
}

/**
 * Derive pet skill level (1..5) from pet build config (pulseNodes +4 skill level bonus) or explicit override.
 */
export function getPetConversionSkillLevel(
  petConfig: PetBuildConfig,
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

/**
 * Evaluate a single hero conversion linearly in float32, respecting Bug 6 (Luluka C6).
 */
export function evaluateHeroConversionMath(
  conv: HeroConversionDef,
  sourceStage2Value: number,
  stacks: number,
  toggles: BugToggles,
): { perStackValue: number; totalValue: number; capApplied: number | null; bugActive: boolean } {
  const bugActive = isBugActive(conv.bugId, toggles);
  let base = conv.base;
  const slope = conv.exactSlopePerPoint;
  let cap = conv.cap;

  // Bug 6: Luluka C6 simultaneously raises base (0.15 -> 0.45) and cap (0.30 -> 0.60) in live mode;
  // in fixed mode, base remains 0.15 while cap rises to 0.60.
  if (conv.bugId === 'bug-6-luluka-g6-base-and-cap') {
    const behavior = bugActive ? conv.liveBehavior : conv.fixedBehavior;
    if (behavior) {
      if (typeof behavior.base === 'number') base = behavior.base;
      if (typeof behavior.cap === 'number') cap = behavior.cap;
    }
  }

  const raw = f32Add(f32(base), f32Mul(f32(sourceStage2Value), f32(slope)));
  let perStack = raw;
  let capApplied: number | null = null;
  if (cap !== null) {
    const fCap = f32(cap);
    if (slope >= 0) {
      if (raw >= fCap) {
        perStack = fCap;
        capApplied = fCap;
      }
    } else {
      if (raw <= fCap) {
        perStack = fCap;
        capApplied = fCap;
      }
    }
  }
  const clampedStacks = Math.max(0, Math.min(conv.maxStacks, stacks));
  const totalValue = clampedStacks === 1 ? perStack : f32Mul(perStack, clampedStacks);
  return { perStackValue: perStack, totalValue, capApplied, bugActive };
}

/**
 * Evaluate a single pet conversion linearly in float32, respecting Bugs 1, 2, 4, 5.
 * (Bug 3 source-entity selection is handled by the team resolver before calling this.)
 */
export function evaluatePetConversionMath(
  conv: PetConversionDef,
  level: number,
  sourceStage2Value: number,
  stacks: number,
  toggles: BugToggles,
): {
  perStackValue: number;
  totalValue: number;
  capApplied: number | null;
  injectMode: 'fixedAdd' | 'pct';
  bugActive: boolean;
  isUiIconSwapped: boolean;
} {
  const bugActive = isBugActive(conv.bugId, toggles);
  const lvDef =
    conv.levels.find((l) => l.level === level) ??
    conv.levels[Math.max(0, Math.min(conv.levels.length - 1, level - 1))];

  let base = lvDef.base;
  let slope = lvDef.exactSlopePerPoint;
  let cap = lvDef.cap;
  let injectMode: 'fixedAdd' | 'pct' = conv.injectMode;
  let isUiIconSwapped = false;

  // Bug 1: Yulinxuanlong inverted clamp (Math.min instead of Math.max) -> always -0.027/stack
  if (conv.bugId === 'bug-1-yulinxuanlong-inverted-clamp') {
    if (bugActive) {
      const perStackVal = f32(
        typeof conv.liveBehavior?.perStackValue === 'number'
          ? conv.liveBehavior.perStackValue
          : -0.027,
      );
      const clampedStacks = Math.max(0, Math.min(conv.maxStacks, stacks));
      const totalValue = clampedStacks === 1 ? perStackVal : f32Mul(perStackVal, clampedStacks);
      return {
        perStackValue: perStackVal,
        totalValue,
        capApplied: perStackVal,
        injectMode,
        bugActive: true,
        isUiIconSwapped: false,
      };
    }
    if (conv.fixedBehavior) {
      if (typeof conv.fixedBehavior.base === 'number') base = conv.fixedBehavior.base;
      if (typeof conv.fixedBehavior.exactSlopePer100Od === 'number') {
        slope = conv.fixedBehavior.exactSlopePer100Od / 100;
      }
      if (typeof conv.fixedBehavior.perStackCap === 'number') cap = conv.fixedBehavior.perStackCap;
    }
  }

  // Bug 2: Flower 6 pets uncapped in live mode
  if (conv.bugId === 'bug-2-flower-pets-uncapped' && bugActive) {
    cap = null;
  }

  // Bug 4: Black/White critDmg uses Stage 3 pct in live mode, fixedAdd in fixed mode
  if (conv.bugId === 'bug-4-blackwhite-critdmg-pct') {
    injectMode = bugActive ? 'pct' : 'fixedAdd';
  }

  // Bug 5: Keruixia icon swap flag (math targets '1'/'3' cleanly in both modes)
  if (conv.bugId === 'bug-5-keruixia-icon-swap') {
    isUiIconSwapped = bugActive;
  }

  const raw = f32Add(f32(base), f32Mul(f32(sourceStage2Value), f32(slope)));
  let perStack = raw;
  let capApplied: number | null = null;
  if (cap !== null) {
    const fCap = f32(cap);
    if (slope >= 0) {
      if (raw >= fCap) {
        perStack = fCap;
        capApplied = fCap;
      }
    } else {
      if (raw <= fCap) {
        perStack = fCap;
        capApplied = fCap;
      }
    }
  }

  const clampedStacks = Math.max(0, Math.min(conv.maxStacks, stacks));
  const totalValue = clampedStacks === 1 ? perStack : f32Mul(perStack, clampedStacks);

  return {
    perStackValue: perStack,
    totalValue,
    capApplied,
    injectMode,
    bugActive,
    isUiIconSwapped,
  };
}

export interface TeamConversionContext {
  heroConfigs: Record<TeamMemberRole, HeroBuildConfig | null>;
  heroSnapshots: Record<TeamMemberRole, StagePanelSnapshot | null>;
  petSnapshots: Record<TeamMemberRole, PetStagePanelSnapshot | null>;
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>;
  petPools: Record<TeamMemberRole, ScopedStage3Pool>;
  enemyPool: ScopedStage3Pool;
  checkedBuffs: CheckedBuffConfig[];
  toggles: BugToggles;
  /** Optional explicit presence flags (used by buildFrozenTeamEnv when mainDps snapshot is deferred) */
  activeHeroRoles?: Record<TeamMemberRole, boolean>;
  activePetRoles?: Record<TeamMemberRole, boolean>;
}

const ROLES: readonly TeamMemberRole[] = ['mainDps', 'teammate1', 'teammate2'] as const;

export function resolveHeroElements(heroId: string): ElementName[] {
  const hero = getHero(heroId);
  if (hero && hero.elementNames.length > 0) {
    return hero.elementNames as ElementName[];
  }
  // Fallback to buff-catalog heroTeamBuffs element string (e.g. "火/地") when generated hero elementNames is empty
  const catalog = (getOverrides().buffCatalog.heroTeamBuffs as Array<{ heroId: string; element?: string }>) ?? [];
  const entry = catalog.find((h) => h.heroId === heroId);
  if (entry?.element) {
    return entry.element.split('/').map((s) => s.trim()).filter(Boolean) as ElementName[];
  }
  return [];
}

function heroHasElement(heroId: string, element: ElementName | null): boolean {
  if (!element || element === '无') return true;
  const hero = getHero(heroId);
  const elems = resolveHeroElements(heroId);
  if (elems.includes(element)) return true;
  const targetId = ELEMENT_NAME_TO_ID[element];
  return hero && targetId ? hero.elementIds.includes(targetId) : false;
}

function petHasElement(petId: string, element: ElementName | null): boolean {
  if (!element || element === '无') return true;
  const pet = getPet(petId);
  if (!pet) return false;
  return pet.primaryElementName === element || pet.elements.includes(element);
}

/**
 * Helper: map buff-catalog hero conversion wrapper IDs (e.g. `hb-108002-e`) to conversion IDs
 * so either checking the buff catalog entry or the conversion entry activates it once.
 */
const BUFF_TO_CONVERSION_MAP: Record<string, string[]> = {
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

function findCheckedConversion(
  checkedBuffs: CheckedBuffConfig[],
  convId: string,
  role: TeamMemberRole,
): CheckedBuffConfig | undefined {
  // Direct conversionId match
  const direct = checkedBuffs.find(
    (b) => b.enabled && b.id === convId && (!b.sourceRole || b.sourceRole === role),
  );
  if (direct) return direct;
  // Via buff-catalog wrapper ID
  for (const b of checkedBuffs) {
    if (!b.enabled) continue;
    if (b.sourceRole && b.sourceRole !== role) continue;
    const mapped = BUFF_TO_CONVERSION_MAP[b.id];
    if (mapped && mapped.includes(convId)) return b;
  }
  return undefined;
}

function injectToPool(
  pool: ScopedStage3Pool,
  attrIds: readonly string[],
  injectMode: 'fixedAdd' | 'pct',
  value: number,
  sourceLabel: string,
): void {
  if (value === 0) return;
  for (const attrId of attrIds) {
    pool.modifiers.push({
      attrId,
      injectMode,
      value,
      requiredTags: [],
      sourceLabel,
    });
  }
}

/**
 * Step 5 & 6 of Team Evaluation Sequence:
 * Evaluate all active 88-catalog conversions ONCE from Stage 2 panels and inject into Stage 3 pools.
 */
export function evaluateTeamConversions(ctx: TeamConversionContext): ConversionEvalResult[] {
  const results: ConversionEvalResult[] = [];
  const evaluatedKeys = new Set<string>();

  // 1. Hero Conversions (14 catalog entries)
  for (const role of ROLES) {
    const heroCfg = ctx.heroConfigs[role];
    const heroSnap = ctx.heroSnapshots[role];
    if (!heroCfg || !heroSnap) continue;

    const defs = resolveHeroConversionDefsForHero(heroCfg.heroId, heroCfg.constellation);
    for (const conv of defs) {
      const checked = findCheckedConversion(ctx.checkedBuffs, conv.id, role);
      if (!checked) continue;

      const dedupKey = `${role}:${conv.id}`;
      if (evaluatedKeys.has(dedupKey)) continue;
      evaluatedKeys.add(dedupKey);

      const srcVal = heroSnap.stage2[conv.sourceAttrId] ?? 0;
      const stacks = checked.stacks ?? conv.maxStacks;
      const evalRes = evaluateHeroConversionMath(conv, srcVal, stacks, ctx.toggles);

      const resultEntry: ConversionEvalResult = {
        id: conv.id,
        name: `${conv.heroName}·${conv.skillName ?? conv.constellationName ?? conv.targetAttrName}`,
        sourceEntityId: conv.heroId,
        sourceEntityRole: role,
        sourceAttrId: conv.sourceAttrId,
        sourceValue: srcVal,
        targetAttrIds: conv.targetAttrIds,
        targetScope: conv.scope,
        targetElement: null,
        injectMode: conv.injectMode,
        perStackValue: evalRes.perStackValue,
        stacks: Math.max(0, Math.min(conv.maxStacks, stacks)),
        totalValue: evalRes.totalValue,
        capApplied: evalRes.capApplied,
        bugApplied: conv.bugId ?? null,
        bugActive: evalRes.bugActive,
      };
      results.push(resultEntry);

      if (conv.scope === 'allAllies') {
        for (const r of ROLES) {
          if (ctx.heroSnapshots[r] || ctx.activeHeroRoles?.[r]) {
            injectToPool(ctx.heroPools[r], conv.targetAttrIds, conv.injectMode, evalRes.totalValue, conv.id);
          }
          if (ctx.petSnapshots[r] || ctx.activePetRoles?.[r]) {
            injectToPool(ctx.petPools[r], conv.targetAttrIds, conv.injectMode, evalRes.totalValue, conv.id);
          }
        }
      } else if (conv.scope === 'mainControl') {
        injectToPool(ctx.heroPools.mainDps, conv.targetAttrIds, conv.injectMode, evalRes.totalValue, conv.id);
      } else if (conv.scope === 'buffHolder') {
        const targetRole = checked.targetRole ?? 'mainDps';
        injectToPool(ctx.heroPools[targetRole], conv.targetAttrIds, conv.injectMode, evalRes.totalValue, conv.id);
      }
    }
  }

  // 2. Pet Conversions (74 catalog entries)
  for (const role of ROLES) {
    const heroCfg = ctx.heroConfigs[role];
    const petCfg = heroCfg?.pet ?? null;
    const petSnap = ctx.petSnapshots[role];
    if (!heroCfg || !petCfg || !petSnap || petCfg.mode === 'arena') continue;

    const defs = resolvePetConversionDefsForPet(petCfg.petId);
    for (const conv of defs) {
      const petRole = `pet:${role}` as const;
      const checked = ctx.checkedBuffs.find(
        (b) =>
          b.enabled &&
          (b.id === conv.id || b.id === conv.petSkillId) &&
          (!b.sourceRole || b.sourceRole === role),
      );
      if (!checked) continue;

      const dedupKey = `${petRole}:${conv.id}`;
      if (evaluatedKeys.has(dedupKey)) continue;
      evaluatedKeys.add(dedupKey);

      const skillLv = getPetConversionSkillLevel(petCfg, conv, checked.level);
      const stacks = checked.stacks ?? conv.maxStacks;

      // Bug 3 special handling: Puilong / Panjiashou reads target Earth ally's Stage 2 DEF in live mode
      if (conv.bugId === 'bug-3-puyilong-reads-target-def' && isBugActive(conv.bugId, ctx.toggles)) {
        for (const allyRole of ROLES) {
          const allyHeroCfg = ctx.heroConfigs[allyRole];
          const allyHeroSnap = ctx.heroSnapshots[allyRole];
          if (allyHeroCfg && allyHeroSnap && heroHasElement(allyHeroCfg.heroId, conv.targetElement)) {
            const allyDef2 = allyHeroSnap.stage2[ATTR_ID.DEF] ?? 0;
            const evalRes = evaluatePetConversionMath(conv, skillLv, allyDef2, stacks, ctx.toggles);
            results.push({
              id: `${conv.id}:${allyRole}`,
              name: `${conv.petName}·${conv.petSkillName}`,
              sourceEntityId: allyHeroCfg.heroId,
              sourceEntityRole: 'targetAlly',
              sourceAttrId: conv.sourceAttrId,
              sourceValue: allyDef2,
              targetAttrIds: [conv.targetAttrId],
              targetScope: conv.scope,
              targetElement: conv.targetElement,
              injectMode: evalRes.injectMode,
              perStackValue: evalRes.perStackValue,
              stacks: Math.max(0, Math.min(conv.maxStacks, stacks)),
              totalValue: evalRes.totalValue,
              capApplied: evalRes.capApplied,
              bugApplied: conv.bugId,
              bugActive: true,
            });
            injectToPool(
              ctx.heroPools[allyRole],
              [conv.targetAttrId],
              evalRes.injectMode,
              evalRes.totalValue,
              conv.id,
            );
          }
        }
        continue;
      }

      // Normal pet conversion evaluation: read source pet's Stage 2
      const srcVal = petSnap.stage2[conv.sourceAttrId] ?? 0;
      const evalRes = evaluatePetConversionMath(conv, skillLv, srcVal, stacks, ctx.toggles);

      results.push({
        id: conv.id,
        name: `${conv.petName}·${conv.petSkillName}`,
        sourceEntityId: petCfg.petId,
        sourceEntityRole: petRole,
        sourceAttrId: conv.sourceAttrId,
        sourceValue: srcVal,
        targetAttrIds: [conv.targetAttrId],
        targetScope: conv.scope,
        targetElement: conv.targetElement,
        injectMode: evalRes.injectMode,
        perStackValue: evalRes.perStackValue,
        stacks: Math.max(0, Math.min(conv.maxStacks, stacks)),
        totalValue: evalRes.totalValue,
        capApplied: evalRes.capApplied,
        bugApplied: conv.bugId ?? null,
        bugActive: evalRes.bugActive,
        isUiIconSwapped: evalRes.isUiIconSwapped,
      });

      switch (conv.scope) {
        case 'allAllies':
          for (const r of ROLES) {
            if (ctx.heroSnapshots[r] || ctx.activeHeroRoles?.[r]) {
              injectToPool(ctx.heroPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
            if (ctx.petSnapshots[r] || ctx.activePetRoles?.[r]) {
              injectToPool(ctx.petPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
          }
          break;
        case 'fieldAllies':
          injectToPool(ctx.heroPools.mainDps, [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          if (ctx.petSnapshots.mainDps || ctx.activePetRoles?.mainDps) {
            injectToPool(ctx.petPools.mainDps, [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          }
          break;
        case 'otherAllies':
          for (const r of ROLES) {
            if (ctx.heroSnapshots[r] || ctx.activeHeroRoles?.[r]) {
              injectToPool(ctx.heroPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
            if (r !== role && (ctx.petSnapshots[r] || ctx.activePetRoles?.[r])) {
              injectToPool(ctx.petPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
          }
          break;
        case 'enemy':
          injectToPool(ctx.enemyPool, [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          break;
        case 'elementAllies':
          for (const r of ROLES) {
            const allyHero = ctx.heroConfigs[r];
            if (allyHero && heroHasElement(allyHero.heroId, conv.targetElement)) {
              injectToPool(ctx.heroPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
            const allyPet = allyHero?.pet;
            if (allyPet && petHasElement(allyPet.petId, conv.targetElement)) {
              injectToPool(ctx.petPools[r], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
            }
          }
          break;
        case 'elementPartner':
          if (heroHasElement(heroCfg.heroId, conv.targetElement)) {
            injectToPool(ctx.heroPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          }
          break;
        case 'selfAndPartner':
          injectToPool(ctx.petPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          injectToPool(ctx.heroPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          break;
        case 'selfAndElementPartner':
          injectToPool(ctx.petPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          if (heroHasElement(heroCfg.heroId, conv.targetElement)) {
            injectToPool(ctx.heroPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          }
          break;
        case 'self':
          injectToPool(ctx.petPools[role], [conv.targetAttrId], evalRes.injectMode, evalRes.totalValue, conv.id);
          break;
      }
    }
  }

  return results;
}
