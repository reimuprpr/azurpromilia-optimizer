import { getAffix, getHero, getOverrides, getPet, getSoul, getSoulPassiveLevel } from '@/data/loader';
import {
  computeHeroStage2PreFeedback,
  computePetBondFeedback,
  computePetStagePanel,
  finalizeHeroStage2Snapshot,
  resolveStage3Snapshot,
} from './attributes';
import {
  ALL_ELEM_DMG_ATTR_IDS,
  ATTR_ID,
  ELEMENT_TO_DMG_ATTR,
  ELEMENT_TO_RES_ATTR,
  OVERDRIVE_SECONDARY_BUFFS,
  TUNING_MARKS,
} from './constants';
import {
  evaluateTeamConversions,
  isBugActive,
  resolveHeroConversionDefsForHero,
  resolveHeroElements,
  resolvePetConversionDefsForPet,
} from './conversions';
import { bpsToRatio, f32, f32Add, f32Div, f32Mul, f32Sub, pctToRatio } from './math';
import type {
  AttrMap,
  BaseMultModifier,
  BugToggles,
  CheckedBuffConfig,
  ConversionEvalResult,
  CustomBuffInput,
  ElementName,
  EnemyConfig,
  FrozenTeamEnv,
  HeroBuildConfig,
  PetStagePanelSnapshot,
  ScopedStage3Pool,
  StagePanelSnapshot,
  TeamConfig,
  TeamMemberRole,
  TeamResolutionResult,
} from './types';

const ROLES: readonly TeamMemberRole[] = ['mainDps', 'teammate1', 'teammate2'] as const;

export function createEmptyPool(): ScopedStage3Pool {
  return {
    modifiers: [],
    xiaerHeavy2BaseFactor: 1.0,
    baseMultModifiers: [],
    specialIndepMult: 1.0,
  };
}

export function clonePool(pool: ScopedStage3Pool): ScopedStage3Pool {
  return {
    modifiers: [...pool.modifiers],
    xiaerHeavy2BaseFactor: pool.xiaerHeavy2BaseFactor,
    baseMultModifiers: [...pool.baseMultModifiers],
    specialIndepMult: pool.specialIndepMult,
  };
}

export function resolveBugToggles(team: TeamConfig): BugToggles {
  return {
    mode: team.bugMode,
    overrides: team.bugOverrides,
  };
}

interface BuffCatalogHeroEntry {
  heroId: string;
  buffs: Array<Record<string, unknown>>;
}

interface BuffCatalogSetEntry {
  setId: string;
  fourPiece?: {
    structured?: Record<string, unknown>;
  };
}

interface BuffCatalogSoulEntry {
  soulId: string;
  passiveEntryId: string;
  isTeamSupportPassive: boolean;
  passiveLevels: Array<{ level: number; description: string; conditional: boolean }>;
}

interface BuffCatalogPetNotableAura {
  petId: string;
  sourceId: string;
  sourceType: string;
  name: string;
  scope: string;
  attrId: string;
  injectMode: 'pct' | 'fixedAdd';
  value?: number;
  valuePerStack?: number;
  cap?: number;
  requiredDamageTags?: string[];
}

interface BuffCatalogCombatFactor {
  factorId: string;
  name: string;
  static: boolean;
  description: string;
}

interface BuffCatalogFoodTemplate {
  familyName: string;
  variants: Array<{ foodId: string; title: string; summary: string }>;
}

interface ModifierScopeOpts {
  requiredAllTags?: string[];
  requiredSkillIds?: string[];
  requiredSegmentIds?: string[];
}

function addModifier(
  pool: ScopedStage3Pool,
  attrId: string,
  injectMode: 'pct' | 'fixedAdd' | 'baseAdd',
  value: number,
  requiredTags: string[] = [],
  sourceLabel?: string,
  scopeOpts?: ModifierScopeOpts,
): void {
  if (value === 0) return;
  pool.modifiers.push({
    attrId,
    injectMode,
    value: f32(value),
    requiredTags,
    ...(scopeOpts?.requiredAllTags?.length ? { requiredAllTags: scopeOpts.requiredAllTags } : {}),
    ...(scopeOpts?.requiredSkillIds?.length ? { requiredSkillIds: scopeOpts.requiredSkillIds } : {}),
    ...(scopeOpts?.requiredSegmentIds?.length ? { requiredSegmentIds: scopeOpts.requiredSegmentIds } : {}),
    sourceLabel,
  });
}

function findChecked(
  checkedBuffs: CheckedBuffConfig[],
  id: string,
  role?: TeamMemberRole,
): CheckedBuffConfig | undefined {
  return checkedBuffs.find(
    (b) => b.enabled && b.id === id && (!role || !b.sourceRole || b.sourceRole === role),
  );
}

/**
 * Resolve hero Lv1..12 buff scaling when `lv1Value` and `lv11Value` are specified.
 */
function interpolateSkillBuffValue(lv1: number, lv11: number, skillLevel: number): number {
  const lv = Math.max(1, Math.min(12, Math.trunc(skillLevel)));
  if (lv === 1) return f32(lv1);
  if (lv === 11) return f32(lv11);
  const t = f32Div(lv - 1, 10);
  return f32Add(f32(lv1), f32Mul(f32Sub(lv11, lv1), t));
}

function getHeroSkillLevelForSource(heroCfg: HeroBuildConfig, sourceId: string): number {
  if (heroCfg.skillLevels?.[sourceId] !== undefined) {
    return heroCfg.skillLevels[sourceId];
  }
  // Star gift nodes grant +10 levels to first 4 active skills (Lv 1 -> Lv 11)
  const nodes = typeof heroCfg.starGiftNodes === 'number'
    ? heroCfg.starGiftNodes
    : heroCfg.starGiftNodes.length;
  return nodes >= 60 ? 11 : 1;
}

function applyBuffByScope(
  scope: string,
  sourceRole: TeamMemberRole,
  attrIds: string[],
  injectMode: 'pct' | 'fixedAdd' | 'baseAdd',
  value: number,
  requiredTags: string[],
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
  team: TeamConfig,
  sourceLabel?: string,
  targetRoleOverride?: TeamMemberRole,
  scopeOpts?: ModifierScopeOpts,
): void {
  const pushTo = (pool: ScopedStage3Pool) => {
    for (const attrId of attrIds) {
      addModifier(pool, attrId, injectMode, value, requiredTags, sourceLabel, scopeOpts);
    }
  };

  switch (scope) {
    case 'allAllies':
      for (const r of ROLES) {
        if (hasHero[r]) pushTo(heroPools[r]);
        if (hasPet[r]) pushTo(petPools[r]);
      }
      break;
    case 'self':
      pushTo(heroPools[sourceRole]);
      break;
    case 'mainControl':
    case 'fieldAllies':
      pushTo(heroPools.mainDps);
      if (scope === 'fieldAllies' && hasPet.mainDps) {
        pushTo(petPools.mainDps);
      }
      break;
    case 'enemy':
      pushTo(enemyPool);
      break;
    case 'shieldHolder':
      if (team.hasShield !== false) {
        pushTo(heroPools[targetRoleOverride ?? 'mainDps']);
      }
      break;
    case 'healedAllies':
      if (team.hasRecentHeal !== false) {
        for (const r of ROLES) {
          if (hasHero[r]) pushTo(heroPools[r]);
        }
      }
      break;
    case 'buffHolder':
      pushTo(heroPools[targetRoleOverride ?? 'mainDps']);
      break;
    case 'partner':
      if (hasPet[sourceRole]) pushTo(petPools[sourceRole]);
      break;
    default:
      pushTo(heroPools[sourceRole]);
      break;
  }
}

function resolveSelectableAttrIds(
  attrIds: string[],
  selectableElements: ElementName[] | undefined,
  selectedElement: ElementName | undefined,
): string[] {
  if (!selectedElement || !selectableElements || !selectableElements.includes(selectedElement)) {
    return attrIds;
  }
  const allRes = attrIds.length > 0 && attrIds.every((id) => Number(id) >= 61 && Number(id) <= 70);
  if (allRes) {
    const mapped = ELEMENT_TO_RES_ATTR[selectedElement];
    return mapped ? [mapped] : attrIds;
  }
  const allDmg = attrIds.length > 0 && attrIds.every((id) => Number(id) >= 51 && Number(id) <= 60);
  if (allDmg) {
    const mapped = ELEMENT_TO_DMG_ATTR[selectedElement];
    return mapped ? [mapped] : attrIds;
  }
  return attrIds;
}

function getExclusiveScopeRank(scope: string): number {
  if (scope === 'allAllies') return 3;
  if (scope === 'mainControl' || scope === 'fieldAllies') return 2;
  return 1;
}

function pushBaseMultByScope(
  scope: string,
  sourceRole: TeamMemberRole,
  mod: BaseMultModifier,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  hasHero: Record<TeamMemberRole, boolean>,
  team: TeamConfig,
  targetRoleOverride?: TeamMemberRole,
): void {
  if (mod.factor === 1.0) return;
  switch (scope) {
    case 'allAllies':
      for (const r of ROLES) {
        if (hasHero[r]) heroPools[r].baseMultModifiers.push(mod);
      }
      break;
    case 'mainControl':
    case 'fieldAllies':
      heroPools.mainDps.baseMultModifiers.push(mod);
      break;
    case 'shieldHolder':
      if (team.hasShield !== false) {
        heroPools[targetRoleOverride ?? 'mainDps'].baseMultModifiers.push(mod);
      }
      break;
    case 'buffHolder':
      heroPools[targetRoleOverride ?? 'mainDps'].baseMultModifiers.push(mod);
      break;
    case 'self':
    default:
      heroPools[sourceRole].baseMultModifiers.push(mod);
      break;
  }
}

/**
 * Apply hero team/self buffs from buff-catalog.json for a specific role.
 */
function applyHeroCatalogBuffs(
  role: TeamMemberRole,
  heroCfg: HeroBuildConfig,
  team: TeamConfig,
  enemy: EnemyConfig | undefined,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  const catalog = (getOverrides().buffCatalog.heroTeamBuffs as unknown as BuffCatalogHeroEntry[]) ?? [];
  const entry = catalog.find((h) => h.heroId === heroCfg.heroId);
  if (!entry) return;

  // Pre-filter eligible checked buffs so mutuallyExclusiveGroup resolves deterministically
  const eligible: Array<{ buff: Record<string, unknown>; checked: CheckedBuffConfig }> = [];
  for (const buff of entry.buffs) {
    const id = String(buff.id);
    const injectModeRaw = buff.injectMode as string | undefined;
    if (injectModeRaw === 'conversion') continue; // Already evaluated by conversions.ts

    const gradeReq = typeof buff.grade === 'number' ? buff.grade : 0;
    if (gradeReq > 0 && heroCfg.constellation < gradeReq) continue;

    const checked = findChecked(team.checkedBuffs, id, role);
    if (!checked) continue;

    if (buff.condition === 'targetBroken' && enemy && !enemy.isBroken) continue;
    if (buff.requiresShield === true && team.hasShield === false) continue;

    eligible.push({ buff, checked });
  }

  // Resolve mutuallyExclusiveGroup: prefer broader scope (allAllies > mainControl > self), then higher grade
  const exclusiveWinner = new Map<string, string>();
  for (const { buff } of eligible) {
    const grp = typeof buff.mutuallyExclusiveGroup === 'string' ? buff.mutuallyExclusiveGroup : '';
    if (!grp) continue;
    const prevId = exclusiveWinner.get(grp);
    if (!prevId) {
      exclusiveWinner.set(grp, String(buff.id));
      continue;
    }
    const prevBuff = eligible.find((x) => String(x.buff.id) === prevId)?.buff;
    if (!prevBuff) {
      exclusiveWinner.set(grp, String(buff.id));
      continue;
    }
    const curRank = getExclusiveScopeRank(String(buff.scope ?? 'self'));
    const prevRank = getExclusiveScopeRank(String(prevBuff.scope ?? 'self'));
    const curGrade = typeof buff.grade === 'number' ? buff.grade : 0;
    const prevGrade = typeof prevBuff.grade === 'number' ? prevBuff.grade : 0;
    if (curRank > prevRank || (curRank === prevRank && curGrade > prevGrade)) {
      exclusiveWinner.set(grp, String(buff.id));
    }
  }

  for (const { buff, checked } of eligible) {
    const id = String(buff.id);
    const grp = typeof buff.mutuallyExclusiveGroup === 'string' ? buff.mutuallyExclusiveGroup : '';
    if (grp && exclusiveWinner.get(grp) !== id) continue;

    const injectModeRaw = buff.injectMode as string | undefined;
    const scope = String(buff.scope ?? 'self');
    const selectableElements = Array.isArray(buff.selectableElements)
      ? (buff.selectableElements as ElementName[])
      : undefined;

    let maxStacks = typeof buff.maxStacks === 'number' ? buff.maxStacks : 1;
    if (typeof buff.c1MaxStacks === 'number' && heroCfg.constellation >= 1) {
      maxStacks = Math.max(maxStacks, buff.c1MaxStacks);
    }
    if (typeof buff.c4MaxStacks === 'number' && heroCfg.constellation >= 4) {
      maxStacks = Math.max(maxStacks, buff.c4MaxStacks);
    }
    const stacks = Math.max(0, Math.min(maxStacks, checked.stacks ?? maxStacks));

    // Unified scoped base-multiplier bonus (Xiaer C2, Peipei C6, Ruby C6, etc.)
    const bmb = buff.baseMultBonus as
      | {
          factor?: number;
          factorPerStack?: number;
          skillIds?: string[];
          segmentIds?: string[];
          actionCategories?: string[];
          groupIndices?: number[];
          requiredAllTags?: string[];
        }
      | undefined;
    if (bmb && (typeof bmb.factor === 'number' || typeof bmb.factorPerStack === 'number')) {
      const factor =
        typeof bmb.factorPerStack === 'number'
          ? f32Add(1.0, f32Mul(bmb.factorPerStack, stacks))
          : f32(bmb.factor ?? 1.0);
      pushBaseMultByScope(
        scope,
        role,
        {
          factor,
          ...(bmb.skillIds?.length ? { skillIds: bmb.skillIds } : {}),
          ...(bmb.segmentIds?.length ? { segmentIds: bmb.segmentIds } : {}),
          ...(bmb.actionCategories?.length ? { actionCategories: bmb.actionCategories } : {}),
          ...(bmb.groupIndices?.length ? { groupIndices: bmb.groupIndices } : {}),
          ...(bmb.requiredAllTags?.length ? { requiredAllTags: bmb.requiredAllTags } : {}),
          sourceLabel: id,
        },
        heroPools,
        hasHero,
        team,
        checked.targetRole,
      );
    } else if (typeof buff.baseMultFactorHeavy2 === 'number' && role === 'mainDps') {
      // Legacy fallback when only baseMultFactorHeavy2 is set without baseMultBonus
      heroPools[role].xiaerHeavy2BaseFactor = f32Mul(
        heroPools[role].xiaerHeavy2BaseFactor,
        f32(buff.baseMultFactorHeavy2),
      );
    }

    const baseReqTags = [
      ...((buff.requiredDamageTags as string[] | undefined) ?? []),
      ...((buff.requiredTags as string[] | undefined) ?? []),
      ...((buff.actionTags as string[] | undefined) ?? []),
    ];
    const baseScopeOpts: ModifierScopeOpts = {
      requiredAllTags: buff.requiredAllTags as string[] | undefined,
      requiredSkillIds: buff.requiredSkillIds as string[] | undefined,
      requiredSegmentIds: buff.requiredSegmentIds as string[] | undefined,
    };

    const skillLv =
      checked.level ??
      getHeroSkillLevelForSource(heroCfg, String(buff.sourceId ?? ''));

    // Multi-effect buffs (effects[]) take precedence over top-level single attrId/value
    if (Array.isArray(buff.effects) && buff.effects.length > 0) {
      for (const rawEf of buff.effects as Array<Record<string, unknown>>) {
        if (rawEf.requiresShield === true && team.hasShield === false) continue;
        const efScope = String(rawEf.scope ?? scope);
        const efInjectMode: 'pct' | 'fixedAdd' | 'baseAdd' =
          rawEf.injectMode === 'pct'
            ? 'pct'
            : rawEf.injectMode === 'baseAdd'
              ? 'baseAdd'
              : 'fixedAdd';
        const rawEfAttrs = Array.isArray(rawEf.attrIds)
          ? (rawEf.attrIds as string[])
          : rawEf.attrId
            ? [String(rawEf.attrId)]
            : [];
        const efAttrIds = resolveSelectableAttrIds(
          rawEfAttrs,
          selectableElements,
          checked.selectedElement,
        );
        if (efAttrIds.length === 0) continue;

        const efStacks =
          typeof rawEf.maxStacks === 'number'
            ? Math.max(0, Math.min(rawEf.maxStacks, checked.stacks ?? rawEf.maxStacks))
            : stacks;
        const efVal =
          typeof rawEf.valuePerStack === 'number'
            ? f32Mul(rawEf.valuePerStack, efStacks)
            : f32(typeof rawEf.value === 'number' ? rawEf.value : 0);

        const efReqTags = [
          ...((rawEf.requiredTags as string[] | undefined) ?? []),
          ...((rawEf.actionTags as string[] | undefined) ?? []),
        ];
        const efScopeOpts: ModifierScopeOpts = {
          requiredAllTags:
            (rawEf.requiredAllTags as string[] | undefined) ?? baseScopeOpts.requiredAllTags,
          requiredSkillIds:
            (rawEf.requiredSkillIds as string[] | undefined) ?? baseScopeOpts.requiredSkillIds,
          requiredSegmentIds:
            (rawEf.requiredSegmentIds as string[] | undefined) ?? baseScopeOpts.requiredSegmentIds,
        };

        applyBuffByScope(
          efScope,
          role,
          efAttrIds,
          efInjectMode,
          efVal,
          efReqTags,
          heroPools,
          petPools,
          enemyPool,
          hasHero,
          hasPet,
          team,
          id,
          checked.targetRole,
          efScopeOpts,
        );
      }
      continue;
    }

    if (injectModeRaw === 'baseMult') continue;

    const injectMode: 'pct' | 'fixedAdd' | 'baseAdd' =
      injectModeRaw === 'pct' ? 'pct' : injectModeRaw === 'baseAdd' ? 'baseAdd' : 'fixedAdd';

    // Determine attribute(s) and value(s)
    if (buff.values && typeof buff.values === 'object') {
      for (const [aId, v] of Object.entries(buff.values as Record<string, number>)) {
        applyBuffByScope(
          scope,
          role,
          [aId],
          injectMode,
          f32(v),
          baseReqTags,
          heroPools,
          petPools,
          enemyPool,
          hasHero,
          hasPet,
          team,
          id,
          checked.targetRole,
          baseScopeOpts,
        );
      }
      continue;
    }

    const rawAttrIds = Array.isArray(buff.attrIds)
      ? (buff.attrIds as string[])
      : buff.attrId
        ? [String(buff.attrId)]
        : [];
    const attrIds = resolveSelectableAttrIds(rawAttrIds, selectableElements, checked.selectedElement);
    if (attrIds.length === 0) continue;

    let val = 0;
    if (checked.customValue !== undefined) {
      val = checked.customValue;
    } else if (typeof buff.valuePerStack === 'number') {
      const perStack =
        typeof buff.c2UpgradeValuePerStack === 'number' && heroCfg.constellation >= 2
          ? buff.c2UpgradeValuePerStack
          : buff.valuePerStack;
      val = f32Mul(perStack, stacks);
    } else if (typeof buff.lv1Value === 'number' && typeof buff.lv11Value === 'number') {
      const baseVal = interpolateSkillBuffValue(buff.lv1Value, buff.lv11Value, skillLv);
      val = maxStacks > 1 ? f32Mul(baseVal, stacks) : baseVal;
    } else if (typeof buff.value === 'number') {
      val = buff.value;
      if (typeof buff.c1UpgradeValue === 'number' && heroCfg.constellation >= 1) {
        val = buff.c1UpgradeValue;
      }
      if (typeof buff.c4UpgradeValue === 'number' && heroCfg.constellation >= 4) {
        val = buff.c4UpgradeValue;
      }
      if (typeof buff.c6UpgradeValue === 'number' && heroCfg.constellation >= 6) {
        val = buff.c6UpgradeValue;
      }
      if (typeof buff.brokenExtraValue === 'number' && enemy?.isBroken) {
        val = f32Add(val, buff.brokenExtraValue);
      }
    }

    applyBuffByScope(
      scope,
      role,
      attrIds,
      injectMode,
      val,
      baseReqTags,
      heroPools,
      petPools,
      enemyPool,
      hasHero,
      hasPet,
      team,
      id,
      checked.targetRole,
      baseScopeOpts,
    );

    // Optional C4 extra per-stack effects (e.g. Ruby C4: +2% dmg per stack of 红温)
    if (heroCfg.constellation >= 4 && Array.isArray(buff.c4ExtraEffectsPerStack)) {
      for (const rawEf of buff.c4ExtraEffectsPerStack as Array<Record<string, unknown>>) {
        if (rawEf.requiresShield === true && team.hasShield === false) continue;
        const efScope = String(rawEf.scope ?? scope);
        const efInjectMode: 'pct' | 'fixedAdd' | 'baseAdd' =
          rawEf.injectMode === 'pct'
            ? 'pct'
            : rawEf.injectMode === 'baseAdd'
              ? 'baseAdd'
              : 'fixedAdd';
        const efAttrIds = Array.isArray(rawEf.attrIds)
          ? (rawEf.attrIds as string[])
          : rawEf.attrId
            ? [String(rawEf.attrId)]
            : [];
        if (efAttrIds.length === 0) continue;
        const efVal =
          typeof rawEf.valuePerStack === 'number'
            ? f32Mul(rawEf.valuePerStack, stacks)
            : f32(typeof rawEf.value === 'number' ? rawEf.value : 0);
        const efReqTags = [
          ...((rawEf.requiredTags as string[] | undefined) ?? []),
          ...((rawEf.actionTags as string[] | undefined) ?? []),
        ];
        const efScopeOpts: ModifierScopeOpts = {
          requiredAllTags: rawEf.requiredAllTags as string[] | undefined,
          requiredSkillIds: rawEf.requiredSkillIds as string[] | undefined,
          requiredSegmentIds: rawEf.requiredSegmentIds as string[] | undefined,
        };
        applyBuffByScope(
          efScope,
          role,
          efAttrIds,
          efInjectMode,
          efVal,
          efReqTags,
          heroPools,
          petPools,
          enemyPool,
          hasHero,
          hasPet,
          team,
          id,
          checked.targetRole,
          efScopeOpts,
        );
      }
    }
  }
}

/**
 * Apply 4-piece equipment set effects for a hero when setCounts[setId] >= 4.
 */
function applyEquipSet4PieceBuffs(
  role: TeamMemberRole,
  setCounts: Record<string, number>,
  team: TeamConfig,
  enemy: EnemyConfig | undefined,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  const catalog = (getOverrides().buffCatalog.equipmentSets as unknown as BuffCatalogSetEntry[]) ?? [];
  for (const [setId, count] of Object.entries(setCounts)) {
    if (count < 4) continue;
    const setEntry = catalog.find((s) => s.setId === setId);
    const structured = setEntry?.fourPiece?.structured;
    if (!structured) continue;

    // Checked via setId, fourPiece effectId, or `set-4pc-${setId}`, or via team.conditionalStacks
    const checked =
      findChecked(team.checkedBuffs, setId, role) ??
      findChecked(team.checkedBuffs, `set-${setId}`, role) ??
      findChecked(team.checkedBuffs, `set-4pc-${setId}`, role);
    const condStackOverride = team.conditionalStacks?.[setId];
    if (!checked && condStackOverride === undefined) continue;

    const scope = String(structured.scope ?? 'self');
    const applySingleEffect = (ef: Record<string, unknown>) => {
      if (ef.condition === 'targetBroken' && enemy && !enemy.isBroken) return;
      const injectMode: 'pct' | 'fixedAdd' = ef.injectMode === 'pct' ? 'pct' : 'fixedAdd';
      const reqTags = (ef.requiredDamageTags as string[] | undefined) ?? [];
      const attrIds = Array.isArray(ef.attrIds)
        ? (ef.attrIds as string[])
        : ef.attrId
          ? [String(ef.attrId)]
          : [];
      if (attrIds.length === 0) return;

      let val = 0;
      if (typeof ef.valuePerStack === 'number') {
        const maxS = typeof ef.maxStacks === 'number' ? ef.maxStacks : 1;
        const stacks = Math.max(
          0,
          Math.min(maxS, checked?.stacks ?? condStackOverride ?? maxS),
        );
        val = f32Mul(ef.valuePerStack, stacks);
      } else if (typeof ef.value === 'number') {
        val = ef.value;
      }
      applyBuffByScope(
        scope,
        role,
        attrIds,
        injectMode,
        val,
        reqTags,
        heroPools,
        petPools,
        enemyPool,
        hasHero,
        hasPet,
        team,
        `set4:${setId}`,
        checked?.targetRole,
      );
    };

    if (Array.isArray(structured.effects)) {
      for (const ef of structured.effects as Array<Record<string, unknown>>) {
        applySingleEffect(ef);
      }
    } else {
      applySingleEffect(structured);
    }
  }
}

/**
 * Apply conditional & action-tagged equipment affix effects for a hero's combined affix levels.
 * Note: `1014` (普攻与重击增伤) and `1015` (星鸣技与星决技增伤) are permanent action-tagged
 * multipliers and are ALWAYS active whenever affix level >= 1.
 */
function applyEquipAffixConditionalBuffs(
  role: TeamMemberRole,
  affixLevels: Record<string, number>,
  team: TeamConfig,
  heroPool: ScopedStage3Pool,
): void {
  const AFFIX_1014_PCT = [0.035, 0.045, 0.06, 0.08, 0.1, 0.13, 0.16, 0.185, 0.2, 0.22];
  const AFFIX_1015_PCT = [0.035, 0.045, 0.06, 0.08, 0.1, 0.13, 0.16, 0.185, 0.2, 0.22];
  const AFFIX_1020_ATK_PCT = [0.02, 0.03, 0.04, 0.055, 0.065, 0.075];
  const AFFIX_1022_CR = [0.035, 0.05, 0.07, 0.09, 0.1, 0.11];
  const AFFIX_1022_CD = [0.07, 0.1, 0.14, 0.18, 0.2, 0.22];
  const AFFIX_1023_OD_FLAT = [60, 85, 115, 150, 175, 190];
  const AFFIX_1023_OD_CR = [0.03, 0.04, 0.05, 0.07, 0.08, 0.1];
  const AFFIX_1024_OD_FLAT = [18, 36, 55];
  const AFFIX_1024_OD_CR = [0.03, 0.06, 0.1];
  const AFFIX_1025_ATK_PCT = [0.01, 0.02, 0.03];
  const AFFIX_1025_CD = [0.015, 0.03, 0.05];

  for (const [affixId, lv] of Object.entries(affixLevels)) {
    if (lv <= 0) continue;
    const affix = getAffix(affixId);
    if (!affix) continue;
    const clampedLv = Math.min(affix.maxLevel, lv);

    // Unconditional action-tagged affixes
    if (affixId === '1014') {
      const val = AFFIX_1014_PCT[clampedLv - 1] ?? 0;
      addModifier(heroPool, ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', val, ['普攻', '重击'], 'affix:1014');
      continue;
    }
    if (affixId === '1015') {
      const val = AFFIX_1015_PCT[clampedLv - 1] ?? 0;
      addModifier(heroPool, ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', val, ['星鸣技', '星决技'], 'affix:1015');
      continue;
    }

    // Conditional affixes (active when checked or conditionalStacks specified)
    const checked =
      findChecked(team.checkedBuffs, `affix-${affixId}`, role) ??
      findChecked(team.checkedBuffs, affixId, role);
    const stackOverride = team.conditionalStacks?.[`affix-${affixId}`] ?? team.conditionalStacks?.[affixId];
    if (!checked && stackOverride === undefined) continue;

    switch (affixId) {
      case '1001':
        if (clampedLv >= 10) {
          const stacks = Math.max(0, Math.min(10, checked?.stacks ?? stackOverride ?? 10));
          addModifier(heroPool, ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', f32Mul(0.012, stacks), [], 'affix:1001');
        }
        break;
      case '1003':
        if (clampedLv >= 10) {
          const stacks = Math.max(0, Math.min(4, checked?.stacks ?? stackOverride ?? 4));
          addModifier(heroPool, ATTR_ID.ATK, 'pct', f32Mul(0.025, stacks), [], 'affix:1003');
        }
        break;
      case '1007':
        if (clampedLv >= 10) {
          addModifier(heroPool, ATTR_ID.OVERDRIVE_CRIT_RATE, 'fixedAdd', 0.1, [], 'affix:1007');
        }
        break;
      case '1020': {
        const stacks = Math.max(0, Math.min(3, checked?.stacks ?? stackOverride ?? 3));
        const perStack = AFFIX_1020_ATK_PCT[clampedLv - 1] ?? 0;
        addModifier(heroPool, ATTR_ID.ATK, 'pct', f32Mul(perStack, stacks), [], 'affix:1020');
        break;
      }
      case '1022':
        addModifier(heroPool, ATTR_ID.CRIT_RATE, 'fixedAdd', AFFIX_1022_CR[clampedLv - 1] ?? 0, [], 'affix:1022');
        addModifier(heroPool, ATTR_ID.CRIT_DMG, 'fixedAdd', AFFIX_1022_CD[clampedLv - 1] ?? 0, [], 'affix:1022');
        break;
      case '1023':
        addModifier(heroPool, ATTR_ID.OVERDRIVE, 'fixedAdd', AFFIX_1023_OD_FLAT[clampedLv - 1] ?? 0, [], 'affix:1023');
        addModifier(
          heroPool,
          ATTR_ID.OVERDRIVE_CRIT_RATE,
          'fixedAdd',
          AFFIX_1023_OD_CR[clampedLv - 1] ?? 0,
          [],
          'affix:1023',
        );
        break;
      case '1024': {
        const stacks = Math.max(0, Math.min(4, checked?.stacks ?? stackOverride ?? 4));
        const perStack = AFFIX_1024_OD_FLAT[clampedLv - 1] ?? 0;
        addModifier(heroPool, ATTR_ID.OVERDRIVE, 'fixedAdd', f32Mul(perStack, stacks), [], 'affix:1024');
        if (stacks >= 4) {
          addModifier(
            heroPool,
            ATTR_ID.OVERDRIVE_CRIT_RATE,
            'fixedAdd',
            AFFIX_1024_OD_CR[clampedLv - 1] ?? 0,
            [],
            'affix:1024',
          );
        }
        break;
      }
      case '1025': {
        const stacks = Math.max(0, Math.min(5, checked?.stacks ?? stackOverride ?? 5));
        addModifier(
          heroPool,
          ATTR_ID.ATK,
          'pct',
          f32Mul(AFFIX_1025_ATK_PCT[clampedLv - 1] ?? 0, stacks),
          [],
          'affix:1025',
        );
        addModifier(
          heroPool,
          ATTR_ID.CRIT_DMG,
          'fixedAdd',
          f32Mul(AFFIX_1025_CD[clampedLv - 1] ?? 0, stacks),
          [],
          'affix:1025',
        );
        break;
      }
    }
  }
}

/**
 * Parse and apply soul passive effects (only active when hero profession matches soul profession).
 */
function applySoulPassiveBuffs(
  role: TeamMemberRole,
  heroCfg: HeroBuildConfig,
  team: TeamConfig,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  if (!heroCfg.soul || heroCfg.soul.activePassive === false) return;
  const hero = getHero(heroCfg.heroId);
  const soul = getSoul(heroCfg.soul.soulId);
  if (!hero || !soul) return;

  // Profession match gate per formulas-spec.md §7.3 ('0' = 全职业通用 universal soul)
  if (soul.professionId !== '0' && soul.professionId !== '' && hero.professionId !== soul.professionId) return;

  const gradeIdx = Math.max(0, Math.min(soul.grades.length - 1, Math.trunc(heroCfg.soul.stage) - 1));
  const gradeObj = soul.grades[gradeIdx];
  if (!gradeObj) return;
  const passiveLv = getSoulPassiveLevel(gradeObj.id, gradeObj.level);
  if (!passiveLv) return;

  const desc = passiveLv.description;
  const catalogSouls = (getOverrides().buffCatalog.souls as unknown as BuffCatalogSoulEntry[]) ?? [];
  const soulMeta = catalogSouls.find((s) => s.soulId === soul.id);
  const isAlwaysOnSelf =
    !soulMeta?.isTeamSupportPassive &&
    !desc.includes('持续') &&
    !desc.includes('时，') &&
    !desc.includes('后，') &&
    !desc.includes('拥有') &&
    !desc.includes('获得');

  const checked =
    findChecked(team.checkedBuffs, `soul-${soul.id}`, role) ??
    findChecked(team.checkedBuffs, soul.id, role) ??
    findChecked(team.checkedBuffs, gradeObj.id, role);

  if (!isAlwaysOnSelf && !checked) return;

  const clauses = desc.split(/[。；;]/).filter(Boolean);
  let carriedStacks = 1;

  for (const clause of clauses) {
    const clauseStackMatch = clause.match(/(?:可|至多)叠加(\d+)层/);
    const clauseMaxStacks = clauseStackMatch ? Number(clauseStackMatch[1]) : 1;
    if (clauseStackMatch) {
      carriedStacks = clauseMaxStacks;
    }

    const effectiveMaxStacks = clause.includes('每层') ? carriedStacks : clauseMaxStacks;
    const stacks =
      effectiveMaxStacks > 1
        ? Math.max(0, Math.min(effectiveMaxStacks, checked?.stacks ?? effectiveMaxStacks))
        : 1;

    const clauseScope = clause.includes('全队')
      ? 'allAllies'
      : clause.includes('受治疗角色')
        ? 'healedAllies'
        : clause.includes('奇波搭档') && !clause.includes('自身与奇波搭档')
          ? 'partner'
          : 'self';

    const subClauses = clause.split(/[，,：:]/).filter(Boolean);
    for (const sub of subClauses) {
      // Skip non-stat recovery/shield sub-clauses without dropping adjacent buff sub-clauses
      if (
        (sub.includes('恢复') && (sub.includes('生命值') || sub.includes('星决蓄能'))) ||
        sub.includes('护盾')
      ) {
        continue;
      }

      const pctMatches = [...sub.matchAll(/([+-]?\d+(?:\.\d+)?)%/g)];
      if (pctMatches.length === 0) continue;

      for (const m of pctMatches) {
        const val = f32Mul(pctToRatio(Number(m[1])), stacks);
        const prefix = sub.slice(0, m.index ?? 0);

        if (clause.includes('自身与奇波搭档')) {
          if (prefix.includes('火属性伤害')) {
            addModifier(heroPools[role], ELEMENT_TO_DMG_ATTR['火'], 'fixedAdd', val, [], `soul:${soul.id}`);
            if (hasPet[role]) {
              addModifier(petPools[role], ELEMENT_TO_DMG_ATTR['火'], 'fixedAdd', val, [], `soul:${soul.id}`);
            }
          }
          continue;
        }

        const subScope = sub.includes('全队')
          ? 'allAllies'
          : sub.includes('受治疗角色')
            ? 'healedAllies'
            : sub.includes('奇波搭档')
              ? 'partner'
              : sub.includes('自身')
                ? 'self'
                : clauseScope;

        let attrId: string | null = null;
        let injectMode: 'pct' | 'fixedAdd' = 'fixedAdd';
        const reqTags: string[] = [];

        if (prefix.includes('攻击力')) {
          attrId = ATTR_ID.ATK;
          injectMode = 'pct';
        } else if (prefix.includes('防御穿透')) {
          attrId = ATTR_ID.DEF_PEN_PCT;
        } else if (prefix.includes('防御力')) {
          attrId = ATTR_ID.DEF;
          injectMode = 'pct';
        } else if (prefix.includes('超限强度') || prefix.includes('超限伤害强度')) {
          attrId = ATTR_ID.OVERDRIVE;
          injectMode = 'pct';
        } else if (prefix.includes('超限会心率')) {
          attrId = ATTR_ID.OVERDRIVE_CRIT_RATE;
        } else if (prefix.includes('暴击伤害')) {
          attrId = ATTR_ID.CRIT_DMG;
          if (prefix.includes('普攻')) reqTags.push('普攻');
          if (prefix.includes('重击')) reqTags.push('重击');
        } else if (prefix.includes('暴击率')) {
          attrId = ATTR_ID.CRIT_RATE;
          if (prefix.includes('普攻')) reqTags.push('普攻');
          if (prefix.includes('重击')) reqTags.push('重击');
        } else if (prefix.includes('架势破坏效率')) {
          attrId = ATTR_ID.BREAK_EFF;
          if (prefix.includes('普攻')) reqTags.push('普攻');
          if (prefix.includes('重击')) reqTags.push('重击');
        } else if (prefix.includes('星决蓄能恢复速度')) {
          attrId = ATTR_ID.ENERGY_REGEN;
        } else if (prefix.includes('受治疗效果')) {
          attrId = ATTR_ID.RECV_HEAL_BONUS;
        } else if (prefix.includes('治疗效果')) {
          attrId = ATTR_ID.HEAL_BONUS;
        } else if (prefix.includes('受到的伤害降低')) {
          attrId = ATTR_ID.GEN_DMG_RED;
        } else if (prefix.includes('普攻伤害')) {
          attrId = ATTR_ID.GEN_DMG_BONUS;
          reqTags.push('普攻');
        } else if (prefix.includes('重击伤害')) {
          attrId = ATTR_ID.GEN_DMG_BONUS;
          reqTags.push('重击');
        } else if (prefix.includes('星鸣技与星决技伤害')) {
          attrId = ATTR_ID.GEN_DMG_BONUS;
          reqTags.push('星鸣技', '星决技');
        } else {
          let matchedElem = false;
          for (const el of ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const) {
            if (prefix.includes(`${el}属性伤害`)) {
              attrId = ELEMENT_TO_DMG_ATTR[el];
              matchedElem = true;
              break;
            }
          }
          if (!matchedElem && (prefix.includes('造成的伤害') || prefix.includes('伤害提高'))) {
            attrId = ATTR_ID.GEN_DMG_BONUS;
          }
        }

        if (attrId) {
          applyBuffByScope(
            subScope,
            role,
            [attrId],
            injectMode,
            val,
            reqTags,
            heroPools,
            petPools,
            enemyPool,
            hasHero,
            hasPet,
            team,
            `soul:${soul.id}`,
            checked?.targetRole,
          );
        }
      }
    }
  }
}

/**
 * Apply Pet notable flat/trait auras and non-static combat factors.
 */
function applyPetAurasAndFactors(
  role: TeamMemberRole,
  heroCfg: HeroBuildConfig,
  team: TeamConfig,
  enemy: EnemyConfig | undefined,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  const petCfg = heroCfg.pet;
  if (!petCfg) return;

  const petAuras = getOverrides().buffCatalog.petAurasAndFactors as {
    notableFlatAndTraitAuras?: BuffCatalogPetNotableAura[];
    combatFactors?: BuffCatalogCombatFactor[];
  };

  // 1. Notable flat & trait auras (like 折光表皮 5101311, 水花四溅 5101308, etc.)
  for (const aura of petAuras.notableFlatAndTraitAuras ?? []) {
    if (aura.petId !== petCfg.petId) continue;
    const checked =
      findChecked(team.checkedBuffs, aura.sourceId, role) ??
      findChecked(team.checkedBuffs, `${aura.petId}:${aura.sourceId}`, role);
    if (!checked) continue;

    let val = 0;
    if (aura.valuePerStack !== undefined) {
      const cap = aura.cap ?? Infinity;
      const raw = f32Mul(aura.valuePerStack, checked.stacks ?? 1);
      val = raw > cap ? f32(cap) : raw;
    } else if (aura.value !== undefined) {
      val = aura.value;
    }

    applyBuffByScope(
      aura.scope,
      role,
      [aura.attrId],
      aura.injectMode,
      val,
      aura.requiredDamageTags ?? [],
      heroPools,
      petPools,
      enemyPool,
      hasHero,
      hasPet,
      team,
      `petAura:${aura.sourceId}`,
      checked.targetRole,
    );
  }

  // 2. Non-static combat factors equipped on this pet
  const combatFactors = petAuras.combatFactors ?? [];
  for (const factorId of petCfg.factors) {
    const cf = combatFactors.find((f) => f.factorId === factorId);
    if (!cf) continue;

    // Checked explicitly OR always-on non-conditional team/self factor when pet carries it
    const checked = findChecked(team.checkedBuffs, factorId, role);
    const isUnconditionalFactor =
      !cf.description.includes('时，') &&
      !cf.description.includes('后，') &&
      !cf.description.includes('概率');
    if (!checked && !isUnconditionalFactor) continue;

    const desc = cf.description;
    // Special case: 愉快 (532044/532045/532046) -> broken enemy Overdrive Intensity %!
    if (factorId === '532044' || factorId === '532045' || factorId === '532046') {
      if (enemy && !enemy.isBroken) continue;
      const val = factorId === '532044' ? 0.5 : factorId === '532045' ? 0.75 : 1.0;
      addModifier(petPools[role], ATTR_ID.OVERDRIVE, 'pct', val, [], `factor:${factorId}`);
      if (checked?.targetRole) {
        addModifier(heroPools[checked.targetRole], ATTR_ID.OVERDRIVE, 'pct', val, [], `factor:${factorId}`);
      }
      continue;
    }

    const scope = desc.includes('友方全体')
      ? 'allAllies'
      : desc.includes('搭档')
        ? 'heroPartner'
        : desc.includes('友方奇波')
          ? 'allPets'
          : 'selfPet';

    const stackMatch = desc.match(/至多可叠加(\d+)层/);
    const maxStacks = stackMatch ? Number(stackMatch[1]) : 1;
    const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? maxStacks));

    const pushTarget = (attrId: string, injectMode: 'pct' | 'fixedAdd', value: number, reqTags: string[] = []) => {
      if (scope === 'allAllies') {
        for (const r of ROLES) {
          if (hasHero[r]) addModifier(heroPools[r], attrId, injectMode, value, reqTags, `factor:${factorId}`);
          if (hasPet[r]) addModifier(petPools[r], attrId, injectMode, value, reqTags, `factor:${factorId}`);
        }
      } else if (scope === 'heroPartner') {
        addModifier(heroPools[role], attrId, injectMode, value, reqTags, `factor:${factorId}`);
      } else if (scope === 'allPets') {
        for (const r of ROLES) {
          if (hasPet[r]) addModifier(petPools[r], attrId, injectMode, value, reqTags, `factor:${factorId}`);
        }
      } else {
        addModifier(petPools[role], attrId, injectMode, value, reqTags, `factor:${factorId}`);
      }
    };

    // Parse clauses in description
    const clauses = desc.split(/[，。]/);
    for (const clause of clauses) {
      const pctMatch = clause.match(/([+-]?\d+(?:\.\d+)?)%/);
      const flatMatch = clause.match(/([+-]?\d+(?:\.\d+)?)点/);
      if (pctMatch) {
        const rawPct = pctToRatio(Number(pctMatch[1]));
        const val = f32Mul(rawPct, stacks);
        if (clause.includes('攻击力')) pushTarget(ATTR_ID.ATK, 'pct', val);
        else if (clause.includes('超限强度')) pushTarget(ATTR_ID.OVERDRIVE, 'pct', val);
        else if (clause.includes('超限会心率')) pushTarget(ATTR_ID.OVERDRIVE_CRIT_RATE, 'fixedAdd', val);
        else if (clause.includes('暴击伤害')) pushTarget(ATTR_ID.CRIT_DMG, 'fixedAdd', val);
        else if (clause.includes('暴击率')) pushTarget(ATTR_ID.CRIT_RATE, 'fixedAdd', clause.includes('降低') ? -val : val);
        else if (clause.includes('火属性伤害')) pushTarget(ATTR_ID.ELEM_DMG_FIRE, 'fixedAdd', val);
        else if (clause.includes('光属性伤害')) pushTarget(ATTR_ID.ELEM_DMG_LIGHT, 'fixedAdd', val);
        else if (clause.includes('全属性伤害提高')) {
          for (const id of ALL_ELEM_DMG_ATTR_IDS) pushTarget(id, 'fixedAdd', val);
        } else if (clause.includes('架势破坏效率')) pushTarget(ATTR_ID.BREAK_EFF, 'fixedAdd', val);
        else if (clause.includes('受治疗效果')) pushTarget(ATTR_ID.RECV_HEAL_BONUS, 'fixedAdd', val);
        else if (clause.includes('奇波特技伤害')) pushTarget(ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', val, ['奇波特技']);
        else if (clause.includes('造成的伤害')) pushTarget(ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', val);
      } else if (flatMatch) {
        const val = f32(Number(flatMatch[1]));
        if (clause.includes('超限强度')) pushTarget(ATTR_ID.OVERDRIVE, 'fixedAdd', val);
      }
    }
  }
}

/**
 * Apply checked combat food buffs to all party heroes.
 */
function applyFoodBuffs(
  team: TeamConfig,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  hasHero: Record<TeamMemberRole, boolean>,
): void {
  const foods = (getOverrides().buffCatalog.combatFoodTemplates as unknown as BuffCatalogFoodTemplate[]) ?? [];
  for (const checked of team.checkedBuffs) {
    if (!checked.enabled) continue;
    let summary = '';
    for (const fam of foods) {
      const v = fam.variants.find((x) => x.foodId === checked.id || `food-${x.foodId}` === checked.id);
      if (v) {
        summary = v.summary;
        break;
      }
    }
    if (!summary) continue;

    const clauses = summary.replace(/^食用后全体角色/, '').split(/[，。]/);
    for (const clause of clauses) {
      if (!clause || clause.startsWith('持续')) continue;
      const pctMatch = clause.match(/(\d+(?:\.\d+)?)%/);
      const flatMatch = clause.match(/(\d+(?:\.\d+)?)$/);

      const addToAllHeroes = (attrId: string, injectMode: 'pct' | 'fixedAdd', val: number) => {
        for (const r of ROLES) {
          if (hasHero[r]) addModifier(heroPools[r], attrId, injectMode, val, [], `food:${checked.id}`);
        }
      };

      if (pctMatch) {
        const val = pctToRatio(Number(pctMatch[1]));
        if (clause.includes('攻击力')) addToAllHeroes(ATTR_ID.ATK, 'pct', val);
        else if (clause.includes('防御力')) addToAllHeroes(ATTR_ID.DEF, 'pct', val);
        else if (clause.includes('伤害增幅')) addToAllHeroes(ATTR_ID.GEN_DMG_BONUS, 'fixedAdd', val);
        else if (clause.includes('防御穿透')) addToAllHeroes(ATTR_ID.DEF_PEN_PCT, 'fixedAdd', val);
        else if (clause.includes('暴击率')) addToAllHeroes(ATTR_ID.CRIT_RATE, 'fixedAdd', val);
        else if (clause.includes('暴击伤害')) addToAllHeroes(ATTR_ID.CRIT_DMG, 'fixedAdd', val);
        else if (clause.includes('超限会心率')) addToAllHeroes(ATTR_ID.OVERDRIVE_CRIT_RATE, 'fixedAdd', val);
        else if (clause.includes('治疗效果')) addToAllHeroes(ATTR_ID.HEAL_BONUS, 'fixedAdd', val);
        else if (clause.includes('全属性伤害')) {
          for (const id of ALL_ELEM_DMG_ATTR_IDS) addToAllHeroes(id, 'fixedAdd', val);
        } else {
          for (const el of ['火', '风', '地', '木', '冰', '水', '雷', '光', '暗'] as const) {
            if (clause.includes(`${el}属性`)) {
              addToAllHeroes(ELEMENT_TO_DMG_ATTR[el], 'fixedAdd', val);
            }
          }
        }
      } else if (flatMatch) {
        const val = f32(Number(flatMatch[1]));
        if (clause.includes('攻击力')) addToAllHeroes(ATTR_ID.ATK, 'fixedAdd', val);
        else if (clause.includes('防御力')) addToAllHeroes(ATTR_ID.DEF, 'fixedAdd', val);
        else if (clause.includes('超限强度')) addToAllHeroes(ATTR_ID.OVERDRIVE, 'fixedAdd', val);
        else if (clause.includes('破韧值')) addToAllHeroes(ATTR_ID.BREAK_VALUE, 'fixedAdd', val);
      }
    }
  }
}

/**
 * Apply 9 tuning marks (0..5 stacks) and 15s overdrive secondary buffs.
 */
function applyTuningBuffs(
  team: TeamConfig,
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  for (const [elName, rawStacks] of Object.entries(team.tuning.marks)) {
    if (elName === '无' || !rawStacks || rawStacks <= 0) continue;
    const def = TUNING_MARKS[elName as Exclude<ElementName, '无'>];
    if (!def) continue;
    const stacks = Math.max(0, Math.min(5, Math.trunc(rawStacks)));
    for (const ef of def.effects) {
      const val = f32Mul(ef.perStack, stacks);
      for (const r of ROLES) {
        if (hasHero[r]) addModifier(heroPools[r], ef.attrId, ef.injectMode, val, [], `mark:${elName}`);
        if (hasPet[r]) addModifier(petPools[r], ef.attrId, ef.injectMode, val, [], `mark:${elName}`);
      }
    }
  }

  for (const [elName, state] of Object.entries(team.tuning.overdriveActive)) {
    if (elName === '无' || !state || !state.active || state.stacks <= 0) continue;
    const def = OVERDRIVE_SECONDARY_BUFFS[elName as Exclude<ElementName, '无'>];
    if (!def) continue;
    const stacks = Math.max(0, Math.min(5, Math.trunc(state.stacks)));
    for (const ef of def.effects) {
      const val = f32Mul(ef.perStack, stacks);
      if (ef.scope === 'enemy') {
        addModifier(enemyPool, ef.attrId, ef.injectMode, val, [], `od:${elName}`);
      } else if (ef.scope === 'mainControl') {
        addModifier(heroPools.mainDps, ef.attrId, ef.injectMode, val, [], `od:${elName}`);
      } else if (ef.scope === 'allAllies') {
        for (const r of ROLES) {
          if (hasHero[r]) addModifier(heroPools[r], ef.attrId, ef.injectMode, val, [], `od:${elName}`);
          if (hasPet[r]) addModifier(petPools[r], ef.attrId, ef.injectMode, val, [], `od:${elName}`);
        }
      }
    }
  }
}

/**
 * Apply custom Stage 3 buffs (stage2Pct / stage2Fixed are applied before Stage 2 finalization).
 */
function applyStage3CustomBuffs(
  customBuffs: CustomBuffInput[],
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>,
  petPools: Record<TeamMemberRole, ScopedStage3Pool>,
  enemyPool: ScopedStage3Pool,
  hasHero: Record<TeamMemberRole, boolean>,
  hasPet: Record<TeamMemberRole, boolean>,
): void {
  for (const cb of customBuffs) {
    if (cb.injectMode === 'stage2Pct' || cb.injectMode === 'stage2Fixed') continue;
    const tags = cb.requiredDamageTags ?? [];
    if (cb.target === 'mainDps') {
      addModifier(heroPools.mainDps, cb.attrId, cb.injectMode, cb.value, tags, `custom:${cb.id}`);
    } else if (cb.target === 'pet') {
      if (hasPet.mainDps) addModifier(petPools.mainDps, cb.attrId, cb.injectMode, cb.value, tags, `custom:${cb.id}`);
    } else if (cb.target === 'enemy') {
      addModifier(enemyPool, cb.attrId, cb.injectMode, cb.value, tags, `custom:${cb.id}`);
    } else if (cb.target === 'allAllies') {
      for (const r of ROLES) {
        if (hasHero[r]) addModifier(heroPools[r], cb.attrId, cb.injectMode, cb.value, tags, `custom:${cb.id}`);
        if (hasPet[r]) addModifier(petPools[r], cb.attrId, cb.injectMode, cb.value, tags, `custom:${cb.id}`);
      }
    }
  }
}

function collectCustomStage2(
  customBuffs: CustomBuffInput[],
  target: 'mainDps' | 'pet' | 'allAllies',
): { pct: AttrMap; fixed: AttrMap } {
  const pct: AttrMap = {};
  const fixed: AttrMap = {};
  for (const cb of customBuffs) {
    if (cb.target !== target && !(target === 'mainDps' && cb.target === 'allAllies')) continue;
    if (cb.injectMode === 'stage2Pct') {
      pct[cb.attrId] = f32Add(pct[cb.attrId] ?? 0, cb.value);
    } else if (cb.injectMode === 'stage2Fixed') {
      fixed[cb.attrId] = f32Add(fixed[cb.attrId] ?? 0, cb.value);
    }
  }
  return { pct, fixed };
}

/**
 * Resolve full 3-hero + 3-pet team following the strict 8-step topological sequence
 * in formulas-spec.md §3.
 */
export function resolveTeamEnvironment(
  team: TeamConfig,
  enemy?: EnemyConfig,
): TeamResolutionResult {
  const heroConfigs: Record<TeamMemberRole, HeroBuildConfig | null> = {
    mainDps: team.mainDps,
    teammate1: team.teammate1,
    teammate2: team.teammate2,
  };
  const toggles = resolveBugToggles(team);

  // Step 1 & 2: Compute all 3 heroes' Stage 2 EXCLUDING pet bond feedback
  const customMainS2 = collectCustomStage2(team.customBuffs, 'mainDps');
  const customAllS2 = collectCustomStage2(team.customBuffs, 'allAllies');
  const customPetS2 = collectCustomStage2(team.customBuffs, 'pet');

  const preResults: Record<TeamMemberRole, ReturnType<typeof computeHeroStage2PreFeedback> | null> = {
    mainDps: computeHeroStage2PreFeedback(team.mainDps, customMainS2.pct, customMainS2.fixed),
    teammate1: team.teammate1
      ? computeHeroStage2PreFeedback(team.teammate1, customAllS2.pct, customAllS2.fixed)
      : null,
    teammate2: team.teammate2
      ? computeHeroStage2PreFeedback(team.teammate2, customAllS2.pct, customAllS2.fixed)
      : null,
  };

  // Step 3: Compute all 3 companion pets' Stage 1 & Stage 2 (bond inheritance reads preResults.stage2PreFeedback)
  const pets: Record<TeamMemberRole, PetStagePanelSnapshot | null> = {
    mainDps: team.mainDps.pet
      ? computePetStagePanel(
          team.mainDps.pet,
          preResults.mainDps!.stage2PreFeedback,
          customPetS2.pct,
          customPetS2.fixed,
        )
      : null,
    teammate1: team.teammate1?.pet
      ? computePetStagePanel(team.teammate1.pet, preResults.teammate1!.stage2PreFeedback)
      : null,
    teammate2: team.teammate2?.pet
      ? computePetStagePanel(team.teammate2.pet, preResults.teammate2!.stage2PreFeedback)
      : null,
  };

  // Step 4: Inject pet bond feedback into each hero's Stage 2
  const heroes: Record<TeamMemberRole, StagePanelSnapshot | null> = {
    mainDps: finalizeHeroStage2Snapshot(
      preResults.mainDps!,
      computePetBondFeedback(team.mainDps.pet),
    ),
    teammate1:
      preResults.teammate1 && team.teammate1
        ? finalizeHeroStage2Snapshot(preResults.teammate1, computePetBondFeedback(team.teammate1.pet))
        : null,
    teammate2:
      preResults.teammate2 && team.teammate2
        ? finalizeHeroStage2Snapshot(preResults.teammate2, computePetBondFeedback(team.teammate2.pet))
        : null,
  };

  const heroPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: createEmptyPool(),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const petPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: createEmptyPool(),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const enemyPool = createEmptyPool();

  const hasHero: Record<TeamMemberRole, boolean> = {
    mainDps: true,
    teammate1: Boolean(heroes.teammate1),
    teammate2: Boolean(heroes.teammate2),
  };
  const hasPet: Record<TeamMemberRole, boolean> = {
    mainDps: Boolean(pets.mainDps),
    teammate1: Boolean(pets.teammate1),
    teammate2: Boolean(pets.teammate2),
  };

  // Step 5 & 6: Evaluate all active 88-catalog conversions once from Stage 2 and inject to Stage 3 pools
  const conversions = evaluateTeamConversions({
    heroConfigs,
    heroSnapshots: heroes,
    petSnapshots: pets,
    heroPools,
    petPools,
    enemyPool,
    checkedBuffs: team.checkedBuffs,
    toggles,
  });

  // Step 7: Aggregate checked hero buffs, set 4pc effects, affix conditionals, soul passives,
  // pet auras/factors, tuning marks/overdrive, food, and custom buffs
  for (const r of ROLES) {
    const hCfg = heroConfigs[r];
    const pre = preResults[r];
    if (!hCfg || !pre) continue;

    applyHeroCatalogBuffs(r, hCfg, team, enemy, heroPools, petPools, enemyPool, hasHero, hasPet);
    applyEquipSet4PieceBuffs(
      r,
      pre.setCounts,
      team,
      enemy,
      heroPools,
      petPools,
      enemyPool,
      hasHero,
      hasPet,
    );
    applyEquipAffixConditionalBuffs(r, pre.affixLevels, team, heroPools[r]);
    applySoulPassiveBuffs(r, hCfg, team, heroPools, petPools, enemyPool, hasHero, hasPet);
    applyPetAurasAndFactors(r, hCfg, team, enemy, heroPools, petPools, enemyPool, hasHero, hasPet);
  }

  applyFoodBuffs(team, heroPools, hasHero);
  applyTuningBuffs(team, heroPools, petPools, enemyPool, hasHero, hasPet);
  applyStage3CustomBuffs(team.customBuffs, heroPools, petPools, enemyPool, hasHero, hasPet);

  // Populate global Stage 3 previews (actionTags = []) for UI display
  for (const r of ROLES) {
    const hSnap = heroes[r];
    if (hSnap) {
      hSnap.stage3Preview = resolveStage3Snapshot(hSnap.stage2, heroPools[r], [], false);
    }
    const pSnap = pets[r];
    if (pSnap) {
      pSnap.stage3Preview = resolveStage3Snapshot(pSnap.stage2, petPools[r], [], false);
    }
  }

  return {
    heroes,
    pets,
    conversions,
    heroPools,
    petPools,
    enemyPool,
    bugToggles: toggles,
    mainDpsAffixLevels: preResults.mainDps!.affixLevels,
    mainDpsSetCounts: preResults.mainDps!.setCounts,
  };
}

/**
 * Freeze teammate Stage 2 snapshots, external buffs, and enemy base constants
 * for fast microsecond-level candidate equip + soul evaluation in M3 Web Worker optimizer.
 */
export function buildFrozenTeamEnv(team: TeamConfig, enemy: EnemyConfig): FrozenTeamEnv {
  const customAllS2 = collectCustomStage2(team.customBuffs, 'allAllies');
  const preT1 = team.teammate1
    ? computeHeroStage2PreFeedback(team.teammate1, customAllS2.pct, customAllS2.fixed)
    : null;
  const preT2 = team.teammate2
    ? computeHeroStage2PreFeedback(team.teammate2, customAllS2.pct, customAllS2.fixed)
    : null;

  const petT1 =
    team.teammate1?.pet && preT1
      ? computePetStagePanel(team.teammate1.pet, preT1.stage2PreFeedback)
      : null;
  const petT2 =
    team.teammate2?.pet && preT2
      ? computePetStagePanel(team.teammate2.pet, preT2.stage2PreFeedback)
      : null;

  const heroT1 =
    preT1 && team.teammate1
      ? finalizeHeroStage2Snapshot(preT1, computePetBondFeedback(team.teammate1.pet))
      : null;
  const heroT2 =
    preT2 && team.teammate2
      ? finalizeHeroStage2Snapshot(preT2, computePetBondFeedback(team.teammate2.pet))
      : null;

  const heroPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: createEmptyPool(),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const petPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: createEmptyPool(),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const enemyPool = createEmptyPool();
  const hasHero: Record<TeamMemberRole, boolean> = {
    mainDps: true,
    teammate1: Boolean(heroT1),
    teammate2: Boolean(heroT2),
  };
  const hasPet: Record<TeamMemberRole, boolean> = {
    mainDps: Boolean(team.mainDps.pet),
    teammate1: Boolean(petT1),
    teammate2: Boolean(petT2),
  };

  const toggles = resolveBugToggles(team);

  // Evaluate teammate-only conversions (pass mainDps config so teammate elementAllies conversions can see mainDps elements,
  // while keeping heroSnapshots.mainDps = null so mainDps conversions & live Bug 3 still defer to evaluateMainDpsWithFrozenEnv)
  const staticTeamConversions = evaluateTeamConversions({
    heroConfigs: {
      mainDps: team.mainDps,
      teammate1: team.teammate1,
      teammate2: team.teammate2,
    },
    heroSnapshots: {
      mainDps: null,
      teammate1: heroT1,
      teammate2: heroT2,
    },
    petSnapshots: {
      mainDps: null,
      teammate1: petT1,
      teammate2: petT2,
    },
    heroPools,
    petPools,
    enemyPool,
    checkedBuffs: team.checkedBuffs,
    toggles,
    activeHeroRoles: hasHero,
    activePetRoles: hasPet,
  }).filter((c) => c.bugApplied !== 'bug-3-puyilong-reads-target-def' || !c.bugActive);

  // Teammate buffs (teammate1 & teammate2) + tuning + food + custom
  for (const r of ['teammate1', 'teammate2'] as const) {
    const hCfg = r === 'teammate1' ? team.teammate1 : team.teammate2;
    const pre = r === 'teammate1' ? preT1 : preT2;
    if (!hCfg || !pre) continue;
    applyHeroCatalogBuffs(r, hCfg, team, enemy, heroPools, petPools, enemyPool, hasHero, hasPet);
    applyEquipSet4PieceBuffs(
      r,
      pre.setCounts,
      team,
      enemy,
      heroPools,
      petPools,
      enemyPool,
      hasHero,
      hasPet,
    );
    applyEquipAffixConditionalBuffs(r, pre.affixLevels, team, heroPools[r]);
    applySoulPassiveBuffs(r, hCfg, team, heroPools, petPools, enemyPool, hasHero, hasPet);
    applyPetAurasAndFactors(r, hCfg, team, enemy, heroPools, petPools, enemyPool, hasHero, hasPet);
  }

  applyFoodBuffs(team, heroPools, hasHero);
  applyTuningBuffs(team, heroPools, petPools, enemyPool, hasHero, hasPet);
  applyStage3CustomBuffs(team.customBuffs, heroPools, petPools, enemyPool, hasHero, hasPet);

  return {
    teamConfig: team,
    enemyConfig: enemy,
    externalHeroPool: heroPools.mainDps,
    externalPetPool: petPools.mainDps,
    enemyPool,
    staticTeamConversions,
    teammate1Stage2: heroT1?.stage2 ?? null,
    teammate2Stage2: heroT2?.stage2 ?? null,
    teammate1PetStage2: petT1?.stage2 ?? null,
    teammate2PetStage2: petT2?.stage2 ?? null,
    enemyBaseDef: enemy.defOverride ?? 0,
    enemyElements: enemy.elementsOverride ?? [],
    enemyMaxPoise: enemy.maxPoiseOverride ?? 0,
    enemyLevel: enemy.level,
  };
}

/**
 * Fast evaluation of a candidate equip + soul loadout for mainDps against a FrozenTeamEnv.
 */
export function evaluateMainDpsWithFrozenEnv(
  env: FrozenTeamEnv,
  candidateEquips: HeroBuildConfig['equips'],
  candidateSoul: HeroBuildConfig['soul'],
): {
  mainHeroSnapshot: StagePanelSnapshot;
  mainPetSnapshot: PetStagePanelSnapshot | null;
  heroPool: ScopedStage3Pool;
  petPool: ScopedStage3Pool;
  enemyPool: ScopedStage3Pool;
  conversions: ConversionEvalResult[];
  affixLevels: Record<string, number>;
  setCounts: Record<string, number>;
} {
  const candidateHero: HeroBuildConfig = {
    ...env.teamConfig.mainDps,
    equips: candidateEquips,
    soul: candidateSoul,
  };
  const customMainS2 = collectCustomStage2(env.teamConfig.customBuffs, 'mainDps');
  const customPetS2 = collectCustomStage2(env.teamConfig.customBuffs, 'pet');
  const preMain = computeHeroStage2PreFeedback(candidateHero, customMainS2.pct, customMainS2.fixed);
  const mainPetSnapshot = candidateHero.pet
    ? computePetStagePanel(
        candidateHero.pet,
        preMain.stage2PreFeedback,
        customPetS2.pct,
        customPetS2.fixed,
      )
    : null;
  const mainHeroSnapshot = finalizeHeroStage2Snapshot(
    preMain,
    computePetBondFeedback(candidateHero.pet),
  );

  const heroPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: clonePool(env.externalHeroPool),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const petPools: Record<TeamMemberRole, ScopedStage3Pool> = {
    mainDps: clonePool(env.externalPetPool),
    teammate1: createEmptyPool(),
    teammate2: createEmptyPool(),
  };
  const enemyPool = clonePool(env.enemyPool);
  const hasHero: Record<TeamMemberRole, boolean> = {
    mainDps: true,
    teammate1: Boolean(env.teammate1Stage2),
    teammate2: Boolean(env.teammate2Stage2),
  };
  const hasPet: Record<TeamMemberRole, boolean> = {
    mainDps: Boolean(mainPetSnapshot),
    teammate1: Boolean(env.teammate1PetStage2),
    teammate2: Boolean(env.teammate2PetStage2),
  };

  const toggles = resolveBugToggles(env.teamConfig);

  // Re-evaluate only mainDps/mainPet conversions + live Bug 3 if teammate has Puilong
  const mainConversions = evaluateTeamConversions({
    heroConfigs: {
      mainDps: candidateHero,
      teammate1: null,
      teammate2: null,
    },
    heroSnapshots: {
      mainDps: mainHeroSnapshot,
      teammate1: null,
      teammate2: null,
    },
    petSnapshots: {
      mainDps: mainPetSnapshot,
      teammate1: null,
      teammate2: null,
    },
    heroPools,
    petPools,
    enemyPool,
    checkedBuffs: env.teamConfig.checkedBuffs,
    toggles,
  });

  // If live Bug 3 is active on a teammate pet, evaluate it against candidate mainHeroSnapshot
  if (isBugActive('bug-3-puyilong-reads-target-def', toggles)) {
    for (const tRole of ['teammate1', 'teammate2'] as const) {
      const tHero = tRole === 'teammate1' ? env.teamConfig.teammate1 : env.teamConfig.teammate2;
      const tPet = tHero?.pet;
      if (!tPet) continue;
      const pConvs = resolvePetConversionDefsForPet(tPet.petId).filter(
        (c) => c.bugId === 'bug-3-puyilong-reads-target-def',
      );
      if (pConvs.length === 0) continue;
      const checked = env.teamConfig.checkedBuffs.find(
        (b) =>
          b.enabled &&
          (b.id === pConvs[0].id || b.id === pConvs[0].petSkillId) &&
          (!b.sourceRole || b.sourceRole === tRole),
      );
      if (!checked) continue;
      if (resolveHeroElements(candidateHero.heroId).includes('地')) {
        const val = f32Mul(mainHeroSnapshot.stage2[ATTR_ID.DEF] ?? 0, 0.3);
        addModifier(heroPools.mainDps, ATTR_ID.ATK, 'fixedAdd', val, [], pConvs[0].id);
      }
    }
  }

  applyHeroCatalogBuffs(
    'mainDps',
    candidateHero,
    env.teamConfig,
    env.enemyConfig,
    heroPools,
    petPools,
    enemyPool,
    hasHero,
    hasPet,
  );
  applyEquipSet4PieceBuffs(
    'mainDps',
    preMain.setCounts,
    env.teamConfig,
    env.enemyConfig,
    heroPools,
    petPools,
    enemyPool,
    hasHero,
    hasPet,
  );
  applyEquipAffixConditionalBuffs('mainDps', preMain.affixLevels, env.teamConfig, heroPools.mainDps);
  applySoulPassiveBuffs(
    'mainDps',
    candidateHero,
    env.teamConfig,
    heroPools,
    petPools,
    enemyPool,
    hasHero,
    hasPet,
  );
  applyPetAurasAndFactors(
    'mainDps',
    candidateHero,
    env.teamConfig,
    env.enemyConfig,
    heroPools,
    petPools,
    enemyPool,
    hasHero,
    hasPet,
  );

  mainHeroSnapshot.stage3Preview = resolveStage3Snapshot(
    mainHeroSnapshot.stage2,
    heroPools.mainDps,
    [],
    false,
  );
  if (mainPetSnapshot) {
    mainPetSnapshot.stage3Preview = resolveStage3Snapshot(
      mainPetSnapshot.stage2,
      petPools.mainDps,
      [],
      false,
    );
  }

  return {
    mainHeroSnapshot,
    mainPetSnapshot,
    heroPool: heroPools.mainDps,
    petPool: petPools.mainDps,
    enemyPool,
    conversions: [...env.staticTeamConversions, ...mainConversions],
    affixLevels: preMain.affixLevels,
    setCounts: preMain.setCounts,
  };
}

/**
 * Helper to list hero & pet conversion IDs applicable to the given hero/pet configs.
 */
export function getAvailableConversionIdsForTeam(team: TeamConfig): string[] {
  const ids: string[] = [];
  for (const h of [team.mainDps, team.teammate1, team.teammate2]) {
    if (!h) continue;
    for (const c of resolveHeroConversionDefsForHero(h.heroId, h.constellation)) {
      ids.push(c.id);
    }
    if (h.pet) {
      for (const c of resolvePetConversionDefsForPet(h.pet.petId)) {
        ids.push(c.id);
      }
    }
  }
  return [...new Set(ids)];
}
