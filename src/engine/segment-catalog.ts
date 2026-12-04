import {
  getHero,
  getOverrides,
  getSkillSegmentOverride,
  getSkillSegmentOverrides,
} from '@/data/loader';
import type {
  HeroData,
  HeroSkillData,
  HeroSkillGroup,
  SkillSegmentOverrideBlock,
  SkillSegmentOverrideEntry,
  SyntheticSkillHit,
} from '@/data/types';
import { ELEMENT_ID_TO_NAME } from './constants';
import type {
  ComboEntry,
  ElementName,
  OverdriveTriggerMeta,
  OverdriveTriggerOption,
  SkillSegment,
  SkillSegmentCategory,
  SkillSegmentSummarySet,
} from './types';

interface RawConstellationUpgrade {
  minConstellation: number;
  maxMarkStacks?: number;
  triggerCount?: number;
  notes?: string;
}

interface RawTriggerOverrideEntry {
  segmentIds?: string[];
  element: ElementName;
  multiElementMode: 'single' | 'exclusive' | 'simultaneous';
  elementOptions: OverdriveTriggerOption[];
  triggerCount: number;
  defaultMarkStacks: number;
  maxMarkStacks: number;
  constellationUpgrades?: RawConstellationUpgrade[];
  sourceText: string;
  confidence: 'exact' | 'inferred';
  conditionalNote?: string;
  notes?: string;
}

export interface ResolvedOverdrivePlanItem {
  element: ElementName;
  stacks: number;
  count: number;
  includeFollowup: boolean;
}

export interface BuiltSkillSegmentsResult {
  segments: SkillSegment[];
  summarySets: SkillSegmentSummarySet[];
  skillOverdriveTriggers: OverdriveTriggerMeta[];
  notes?: string;
}

const VALID_ELEMENTS = new Set<ElementName>(['无', '火', '风', '地', '木', '冰', '水', '雷', '光', '暗']);

const ELEMENT_NAME_TO_ID: Record<ElementName, number> = {
  无: 0,
  火: 1,
  风: 2,
  地: 3,
  木: 4,
  冰: 5,
  水: 6,
  雷: 7,
  光: 8,
  暗: 9,
};

function asElement(raw: number | string | undefined, fallback: ElementName = '无'): ElementName {
  if (typeof raw === 'number') {
    return ELEMENT_ID_TO_NAME[String(raw)] ?? fallback;
  }
  if (typeof raw === 'string' && VALID_ELEMENTS.has(raw as ElementName)) {
    return raw as ElementName;
  }
  return fallback;
}

function normalizeBasis(basis: string | undefined): string {
  const up = (basis ?? 'ATK').toUpperCase();
  if (up === 'HP' || up === 'MAXHP') return 'MAXHP';
  if (up === 'DEF') return 'DEF';
  return 'ATK';
}

function getOverdriveTriggerMap(): Record<string, RawTriggerOverrideEntry[]> {
  const sk = getOverrides().skillOverrides as Record<string, unknown>;
  return (sk.skillOverdriveTriggers as Record<string, RawTriggerOverrideEntry[]> | undefined) ?? {};
}

function getSegmentOverrideMap(): Record<string, SkillSegmentOverrideBlock> {
  return getSkillSegmentOverrides();
}

export function resolveSyntheticHitPercentAtLevel(hit: SyntheticSkillHit, lvIdx: number): number {
  const idx = Math.max(0, Math.min(11, Math.trunc(lvIdx)));
  if (Array.isArray(hit.damagePercentByLevel) && typeof hit.damagePercentByLevel[idx] === 'number') {
    return hit.damagePercentByLevel[idx];
  }
  const slope = typeof hit.scalePerLv === 'number' ? hit.scalePerLv : 0.1;
  return Number((hit.lv1Pct * (1 + slope * idx)).toFixed(4));
}

export function toSyntheticHeroSkillGroup(
  skillId: string,
  hit: SyntheticSkillHit,
  fallbackIndex: number,
): HeroSkillGroup {
  const idx = hit.groupIndex ?? fallbackIndex;
  const hitCount = Math.max(1, Math.trunc(hit.hitCount ?? 1));
  const elemId = ELEMENT_NAME_TO_ID[hit.element] ?? 0;
  const damagePercentByLevel = Array.from({ length: 12 }, (_, lvIdx) =>
    resolveSyntheticHitPercentAtLevel(hit, lvIdx),
  );
  const breakVal = typeof hit.breakPercent === 'number' ? hit.breakPercent : null;
  const breakPercentByLevel = Array.from({ length: 12 }, () => breakVal);
  return {
    index: idx,
    type: hit.damageType === 2 ? '远程' : hit.damageType === 6 ? '真实伤害' : '近战物理',
    damageType: hit.damageType ?? 1,
    damageElementalType: elemId,
    basis: normalizeBasis(hit.basis),
    actionSkillId: skillId,
    actionLabel: hit.label,
    names: [hit.label],
    formulaIds: [],
    damagePercentByLevel,
    breakPercentByLevel,
    hitCount,
    hitCountSource: 'default',
    evidenceState: 'synthetic',
  };
}

export function resolveGroupDamagePercentAtLevel(
  hero: HeroData,
  skill: HeroSkillData,
  group: HeroSkillGroup,
  lvIdx: number,
  segDef?: SkillSegmentOverrideEntry,
): number | null {
  const idx = Math.max(0, Math.min(11, Math.trunc(lvIdx)));
  if (group.index < 0) {
    return group.damagePercentByLevel[idx] ?? null;
  }

  if (segDef?.scaleFromSkillId) {
    const srcSkill = hero.skills.find((s) => s.id === segDef.scaleFromSkillId);
    const srcIdx = segDef.scaleFromGroupMap?.[String(group.index)] ?? group.index;
    const srcGroup = srcSkill?.groups.find((g) => g.index === srcIdx);
    const srcVal = srcGroup?.damagePercentByLevel[idx];
    if (typeof srcVal === 'number') {
      return srcVal;
    }
  }

  const slope =
    segDef?.groupScalePerLvOverrides?.[String(group.index)] ?? segDef?.scalePerLvOverride;
  if (typeof slope === 'number') {
    const lv1Val = group.damagePercentByLevel[0];
    if (typeof lv1Val === 'number') {
      return Number((lv1Val * (1 + slope * idx)).toFixed(4));
    }
  }

  return group.damagePercentByLevel[idx] ?? null;
}

/**
 * Find the matching SkillSegmentOverrideEntry for a given skill + optional segmentId/groupIndices.
 */
export function findSkillSegmentOverrideDef(
  skillId: string,
  segmentId?: string,
  groupIndices?: readonly number[],
): SkillSegmentOverrideEntry | undefined {
  const block = getSkillSegmentOverride(skillId);
  if (!block) return undefined;
  if (segmentId) {
    const byId = block.segments.find((s) => s.id === segmentId);
    if (byId) return byId;
  }
  if (groupIndices && groupIndices.length > 0) {
    const req = new Set(groupIndices);
    const exact = block.segments.find(
      (s) => s.groupIndices.length === req.size && s.groupIndices.every((gi) => req.has(gi)),
    );
    if (exact) return exact;
    const overlapping = block.segments.find((s) => s.groupIndices.some((gi) => req.has(gi)));
    if (overlapping) return overlapping;
  }
  return undefined;
}

/**
 * Build an effective group lookup map for a skill, including:
 * - Native groups with scaleFromSkillId / scalePerLvOverride patched across all 12 levels
 * - Synthetic groups (negative indices) declared on skillSegmentOverrides
 */
export function buildEffectiveSkillGroupMap(
  heroId: string,
  skillId: string,
  segmentId?: string,
  groupIndices?: readonly number[],
): Map<number, HeroSkillGroup> {
  const map = new Map<number, HeroSkillGroup>();
  const hero = getHero(heroId);
  const skill = hero?.skills.find((s) => s.id === skillId);
  if (!hero || !skill) return map;

  const block = getSkillSegmentOverride(skillId);
  const matchedSeg = findSkillSegmentOverrideDef(skillId, segmentId, groupIndices);

  // Determine per-group segDef (prefer matchedSeg; fallback to any segDef that references the group and sets scaling)
  const scalingDefByGroup = new Map<number, SkillSegmentOverrideEntry>();
  if (block) {
    for (const segDef of block.segments) {
      if (segDef.scaleFromSkillId || typeof segDef.scalePerLvOverride === 'number' || segDef.groupScalePerLvOverrides) {
        for (const gi of segDef.groupIndices) {
          if (!scalingDefByGroup.has(gi)) {
            scalingDefByGroup.set(gi, segDef);
          }
        }
      }
    }
  }

  for (const g of skill.groups) {
    const segDef =
      (matchedSeg && matchedSeg.groupIndices.includes(g.index) ? matchedSeg : undefined) ??
      scalingDefByGroup.get(g.index);
    if (
      segDef &&
      (segDef.scaleFromSkillId ||
        typeof segDef.scalePerLvOverride === 'number' ||
        segDef.groupScalePerLvOverrides?.[String(g.index)] !== undefined)
    ) {
      const patchedLevels = Array.from({ length: Math.max(12, g.damagePercentByLevel.length) }, (_, lvIdx) =>
        resolveGroupDamagePercentAtLevel(hero, skill, g, lvIdx, segDef),
      );
      map.set(g.index, {
        ...g,
        damagePercentByLevel: patchedLevels,
      });
    } else {
      map.set(g.index, g);
    }
  }

  if (block) {
    let autoSyntheticIdx = -1;
    for (const segDef of block.segments) {
      for (const hit of segDef.syntheticHits ?? []) {
        const synGroup = toSyntheticHeroSkillGroup(skillId, hit, autoSyntheticIdx);
        autoSyntheticIdx = Math.min(autoSyntheticIdx - 1, synGroup.index - 1);
        if (!map.has(synGroup.index) || (matchedSeg && matchedSeg.id === segDef.id)) {
          map.set(synGroup.index, synGroup);
        }
      }
    }
  }

  return map;
}

export function isOverdriveOrResonanceGroup(g: HeroSkillGroup): boolean {
  if (g.damageType === 10 || g.damageType === 6) return true;
  if (g.formulaIds?.includes(107205) || g.formulaIds?.includes(119)) return true;
  const joined = g.names.join(' ');
  return /共鸣\s*5秒伤害|overdir?ve|属性残响|超限伤害/i.test(joined) && g.damagePercentByLevel.every((v) => v === null);
}

export function isDummyPlaceholderGroup(
  g: HeroSkillGroup,
  siblingGroups?: readonly HeroSkillGroup[],
): boolean {
  if (g.damageType === 12 || g.damageType === 8 || g.damageType === 5) return true;
  if (isOverdriveOrResonanceGroup(g)) return true;
  const vals = g.damagePercentByLevel.filter((v): v is number => typeof v === 'number');
  if (vals.length === 0) return true;
  if (vals.length >= 2 && new Set(vals).size === 1) {
    const c = vals[0];
    if (c === 10 || c === 100 || c === 0.01) return true;
    // Widen constant placeholder filtering for unscaled 20%/50% rows on standard physical/ranged groups
    // whenever sibling direct-damage groups in the same skill scale normally with level.
    if ((c === 20 || c === 50) && (g.damageType === 1 || g.damageType === 2) && siblingGroups) {
      const hasScalingSibling = siblingGroups.some((other) => {
        if (other.index === g.index) return false;
        if (other.damageType === 12 || other.damageType === 8 || other.damageType === 5 || other.damageType === 10) {
          return false;
        }
        const oVals = other.damagePercentByLevel.filter((v): v is number => typeof v === 'number');
        return oVals.length >= 2 && new Set(oVals).size > 1;
      });
      if (hasScalingSibling) return true;
    }
  }
  return false;
}

function toOverdriveTriggerMeta(
  raw: RawTriggerOverrideEntry,
  constellation = 0,
): OverdriveTriggerMeta {
  let maxMarkStacks = raw.maxMarkStacks;
  let triggerCount = raw.triggerCount;
  const notesList: string[] = raw.notes ? [raw.notes] : [];
  let updatedOptions = raw.elementOptions.map((opt) => ({ ...opt }));

  for (const upg of raw.constellationUpgrades ?? []) {
    if (constellation >= upg.minConstellation) {
      if (typeof upg.maxMarkStacks === 'number') {
        maxMarkStacks = Math.max(maxMarkStacks, upg.maxMarkStacks);
        updatedOptions = updatedOptions.map((opt) => ({
          ...opt,
          maxMarkStacks: Math.max(opt.maxMarkStacks, upg.maxMarkStacks!),
        }));
      }
      if (typeof upg.triggerCount === 'number') {
        triggerCount = Math.max(triggerCount, upg.triggerCount);
      }
      if (upg.notes) {
        notesList.push(upg.notes);
      }
    }
  }

  return {
    element: raw.element,
    elementOptions: updatedOptions,
    multiElementMode: raw.multiElementMode,
    triggerCount,
    defaultMarkStacks: raw.defaultMarkStacks,
    maxMarkStacks,
    sourceText: raw.sourceText,
    confidence: raw.confidence,
    conditionalNote: raw.conditionalNote,
    notes: notesList.length > 0 ? notesList.join('；') : undefined,
  };
}

export function getSkillOverdriveTriggers(
  skillId: string,
  constellation = 0,
): Array<{ segmentIds?: string[]; meta: OverdriveTriggerMeta }> {
  const entries = getOverdriveTriggerMap()[skillId] ?? [];
  return entries.map((e) => ({
    segmentIds: e.segmentIds,
    meta: toOverdriveTriggerMeta(e, constellation),
  }));
}

function resolveHitCountConfidence(
  groups: HeroSkillGroup[],
  explicitHitCounts: Record<number, number>,
  overrideConfidence?: 'confirmed' | 'reconciled' | 'estimated' | 'default',
): 'confirmed' | 'reconciled' | 'estimated' | 'default' {
  if (overrideConfidence) return overrideConfidence;
  if (groups.length === 0) return 'default';
  const sources = groups.map((g) => {
    if (explicitHitCounts[g.index] !== undefined && g.hitCountSource === 'default') return 'reconciled';
    return g.hitCountSource ?? 'default';
  });
  if (sources.every((s) => s === 'hits' || s === 'formWindows')) return 'confirmed';
  if (sources.some((s) => s === 'reconciled')) return 'reconciled';
  return 'default';
}

function classifyFallbackBucket(
  skill: HeroSkillData,
  g: HeroSkillGroup,
): { id: string; label: string; category: SkillSegmentCategory; sortOrder: number } {
  const act = g.actionSkillId || skill.id;
  const name = g.names[0] ?? g.actionLabel ?? '';
  const tail2 = act.slice(-2);
  const skillTail2 = skill.id.slice(-2);

  if (skillTail2 === '01' || skill.kind === '普攻') {
    if (/爆发普[攻工]|A7|A8/.test(name)) {
      const m = name.match(/A([78])|爆发普[攻工](\d+)/);
      const actionStep = ['01', '02', '03', '04', '05', '06'].includes(tail2) ? Number(tail2) : null;
      const tag = m?.[1] ?? m?.[2] ?? (actionStep ? String(actionStep) : '');
      return {
        id: `enhanced_${tag || act}`,
        label: tag ? `强化普攻 ${tag}` : '强化普攻',
        category: 'enhanced-normal',
        sortOrder: 15 + (actionStep ?? 0),
      };
    }

    // Check explicit action suffix / actionLabel BEFORE group name step regex,
    // because some heroes (e.g. 102001/199002/101007) reuse '普攻1'/'平A5' labels on dash/plunge/heavy groups.
    if (tail2 === '15' || g.actionLabel === '闪击' || /闪A|闪击/.test(name)) {
      return { id: 'dash', label: '闪击', category: 'dash', sortOrder: 60 };
    }
    if (tail2 === '11' || g.actionLabel === '跃击' || /下落/.test(name)) {
      return { id: 'plunge', label: '跃击', category: 'plunge', sortOrder: 70 };
    }
    if ((tail2 === '10' || g.actionLabel === '重击') && !/重击[012]蓄|强化重击/.test(name)) {
      return { id: 'heavy', label: '重击', category: 'heavy', sortOrder: 30 };
    }

    const isNonDefaultFormOnly =
      Array.isArray(g.formIndexes) &&
      g.formIndexes.length > 0 &&
      !g.formIndexes.includes(0);

    const nameStepMatch = name.match(/(?:^|\s)(?:普攻|平A|A)\s*([1-6])(?:\b|[^\d]|$)/);
    if (nameStepMatch && !isNonDefaultFormOnly && !/追击|衍生|重击|闪|下落/.test(name)) {
      const step = Number(nameStepMatch[1]);
      return {
        id: `a${step}`,
        label: `A${step}`,
        category: 'normal',
        sortOrder: step,
      };
    }

    if (
      !isNonDefaultFormOnly &&
      act.startsWith(skill.id.slice(0, 6)) &&
      ['01', '02', '03', '04', '05', '06'].includes(tail2) &&
      act.length === skill.id.length
    ) {
      const step = Number(tail2);
      return {
        id: `a${step}`,
        label: `A${step}`,
        category: 'normal',
        sortOrder: step,
      };
    }

    if (['41', '42', '43'].includes(tail2) || /重击|派生/.test(name)) {
      const mCharge = name.match(/重击(\d+)蓄/);
      if (mCharge) {
        const tier = Number(mCharge[1]);
        return {
          id: `heavy_${tier}`,
          label: `重击（${tier}段蓄力）`,
          category: tier >= 2 ? 'special-heavy' : 'heavy',
          sortOrder: 35 + tier,
        };
      }
      if (/强化重击|派生重击|特殊重击/.test(name)) {
        return {
          id: `special_heavy_${act}`,
          label: '强化/派生重击',
          category: 'special-heavy',
          sortOrder: 45,
        };
      }
      return {
        id: `heavy_${act}`,
        label: g.actionLabel && !g.actionLabel.startsWith('子动作') ? g.actionLabel : `重击 (${act.slice(-2)})`,
        category: 'heavy',
        sortOrder: 40,
      };
    }
    return {
      id: `other_${act}`,
      label: name || g.actionLabel || `动作 ${act}`,
      category: 'other',
      sortOrder: 80,
    };
  }

  if (skillTail2 === '12' || skill.kind === '星鸣技') {
    if (tail2 === '26' || /合击/.test(name)) {
      return { id: 'coop_combo', label: '星结合击', category: 'coop', sortOrder: 20 };
    }
    if (['41', '42', '43'].includes(tail2)) {
      return { id: 'skill_followup', label: '星鸣技·后续/追击', category: 'skill', sortOrder: 12 };
    }
    if (act === skill.id) {
      return { id: 'skill', label: '星鸣技', category: 'skill', sortOrder: 10 };
    }
    return {
      id: `summon_${act}`,
      label: name ? name.split(/\s+/)[0] : `衍生 (${act})`,
      category: 'other',
      sortOrder: 30,
    };
  }

  if (skillTail2 === '13' || skill.kind === '星决技') {
    if (act === skill.id) {
      return { id: 'ultimate', label: '星决技', category: 'ultimate', sortOrder: 10 };
    }
    return {
      id: `summon_${act}`,
      label: name ? name.split(/\s+/)[0] : `协同攻击 (${act})`,
      category: 'other',
      sortOrder: 25,
    };
  }

  if (skillTail2 === '21' || skillTail2 === '22' || skill.kind === '星携技') {
    if (tail2 === '25' || /极限反击/.test(name)) {
      return { id: 'counter', label: '极限反击', category: 'coop', sortOrder: 20 };
    }
    if (tail2 === '49' || /格挡|弹反|弹刀|招架|反制/.test(name)) {
      return { id: 'parry', label: '完美招架/精准防御', category: 'coop', sortOrder: 30 };
    }
    if (tail2 === '21' || tail2 === '22' || act === skill.id) {
      return { id: 'coop', label: '星携技', category: 'coop', sortOrder: 10 };
    }
    return {
      id: `coop_${act}`,
      label: name || g.actionLabel || `派生 (${act})`,
      category: 'other',
      sortOrder: 40,
    };
  }

  return {
    id: `seg_${act}`,
    label: g.actionLabel || name || skill.title,
    category: 'other',
    sortOrder: 50,
  };
}

export function buildSkillSegments(
  heroId: string,
  skillId: string,
  skillLevel: number,
  constellation = 0,
): BuiltSkillSegmentsResult {
  const hero = getHero(heroId);
  const skill = hero?.skills.find((s) => s.id === skillId);
  if (!hero || !skill) {
    return { segments: [], summarySets: [], skillOverdriveTriggers: [] };
  }

  const lvIdx = Math.max(0, Math.min(skill.levels.length - 1, Math.trunc(skillLevel) - 1));
  const fallbackHeroElem = asElement(hero.elementNames[0], '无');
  const odList = getSkillOverdriveTriggers(skillId, constellation);
  const segOverride = getSegmentOverrideMap()[skillId];

  const groupByIndex = buildEffectiveSkillGroupMap(heroId, skillId);
  const segments: SkillSegment[] = [];
  const summarySets: SkillSegmentSummarySet[] = [];

  if (segOverride) {
    let autoSynIdx = -1;
    for (const def of segOverride.segments) {
      const matchedGroups: HeroSkillGroup[] = [];
      const groupHitCounts: Record<number, number> = {};
      const resolvedGroupIndices: number[] = [...def.groupIndices];
      const localSynMap = new Map<number, HeroSkillGroup>();

      for (const hit of def.syntheticHits ?? []) {
        const synGroup = toSyntheticHeroSkillGroup(skillId, hit, autoSynIdx);
        autoSynIdx = Math.min(autoSynIdx - 1, synGroup.index - 1);
        localSynMap.set(synGroup.index, synGroup);
        if (!resolvedGroupIndices.includes(synGroup.index)) {
          resolvedGroupIndices.push(synGroup.index);
        }
      }

      let totalMult = 0;
      let totalHits = 0;
      const elemSet = new Set<ElementName>();

      for (const gi of resolvedGroupIndices) {
        const g = localSynMap.get(gi) ?? groupByIndex.get(gi);
        if (!g) continue;
        matchedGroups.push(g);
        const hits = Math.max(1, def.groupHitCounts?.[String(gi)] ?? g.hitCount ?? 1);
        groupHitCounts[gi] = hits;
        totalHits += hits;
        const pct = resolveGroupDamagePercentAtLevel(hero, skill, g, lvIdx, def) ?? 0;
        totalMult += (pct / 100) * hits;
        const gElem = asElement(g.damageElementalType, fallbackHeroElem);
        if (gElem !== '无' || fallbackHeroElem === '无') {
          elemSet.add(gElem);
        }
      }

      const elements = elemSet.size > 0 ? [...elemSet] : [fallbackHeroElem];
      const matchedOd = odList.find((o) => !o.segmentIds || o.segmentIds.includes(def.id))?.meta;

      segments.push({
        id: def.id,
        label: def.label,
        category: def.category,
        groupIndices: resolvedGroupIndices,
        groupHitCounts,
        hitCount: totalHits,
        totalMultiplier: totalMult,
        element: elements[0] ?? fallbackHeroElem,
        elements,
        hitCountConfidence: resolveHitCountConfidence(matchedGroups, groupHitCounts, def.confidence),
        hasNativeGroups: matchedGroups.length > 0,
        isDefaultForm: def.category !== 'enhanced-normal',
        overdriveTrigger: matchedOd,
        notes: def.notes,
      });
    }

    if (segOverride.summarySets) {
      for (const s of segOverride.summarySets) {
        summarySets.push({
          id: s.id,
          label: s.label,
          segmentIds: [...s.segmentIds],
          isDefaultForm: s.isDefaultForm ?? true,
          notes: s.notes,
        });
      }
    }
  } else {
    const validGroups = skill.groups.filter((g) => !isDummyPlaceholderGroup(g, skill.groups));
    const buckets = new Map<
      string,
      {
        id: string;
        label: string;
        category: SkillSegmentCategory;
        sortOrder: number;
        groups: HeroSkillGroup[];
      }
    >();

    for (const g of validGroups) {
      // Skip conditional/detonation replacement variants on fallback skills when a base sibling hit exists
      const name = g.names[0] ?? '';
      if (
        /层以上|大于\d+|残响足够|残响层数足够|60层|40层|消耗残响|引爆/.test(name) &&
        validGroups.some(
          (other) =>
            other.actionSkillId === g.actionSkillId &&
            other.index !== g.index &&
            !/引爆/.test(other.names[0] ?? ''),
        )
      ) {
        continue;
      }

      const cls = classifyFallbackBucket(skill, g);
      let bucket = buckets.get(cls.id);
      if (!bucket) {
        bucket = { ...cls, groups: [] };
        buckets.set(cls.id, bucket);
      }
      bucket.groups.push(g);
    }

    const sortedBuckets = [...buckets.values()].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const b of sortedBuckets) {
      const groupIndices: number[] = [];
      const groupHitCounts: Record<number, number> = {};
      let totalMult = 0;
      let totalHits = 0;
      const elemSet = new Set<ElementName>();

      for (const g of b.groups) {
        groupIndices.push(g.index);
        const hits = Math.max(1, g.hitCount ?? 1);
        groupHitCounts[g.index] = hits;
        totalHits += hits;
        const pct = g.damagePercentByLevel[lvIdx] ?? 0;
        totalMult += (pct / 100) * hits;
        const gElem = asElement(g.damageElementalType, fallbackHeroElem);
        if (gElem !== '无' || fallbackHeroElem === '无') {
          elemSet.add(gElem);
        }
      }

      const elements = elemSet.size > 0 ? [...elemSet] : [fallbackHeroElem];
      const matchedOd = odList.find((o) => !o.segmentIds || o.segmentIds.includes(b.id))?.meta;

      segments.push({
        id: b.id,
        label: b.label,
        category: b.category,
        groupIndices,
        groupHitCounts,
        hitCount: totalHits,
        totalMultiplier: totalMult,
        element: elements[0] ?? fallbackHeroElem,
        elements,
        hitCountConfidence: resolveHitCountConfidence(b.groups, {}),
        hasNativeGroups: b.groups.length > 0,
        isDefaultForm: b.category !== 'enhanced-normal',
        overdriveTrigger: matchedOd,
      });
    }

    const normalSegs = segments.filter((s) => s.category === 'normal');
    if (normalSegs.length >= 2) {
      summarySets.push({
        id: 'normal_combo',
        label: `普攻全套 (${normalSegs[0].label}~${normalSegs[normalSegs.length - 1].label})`,
        segmentIds: normalSegs.map((s) => s.id),
        isDefaultForm: true,
      });
    }
  }

  return {
    segments,
    summarySets,
    skillOverdriveTriggers: odList.map((o) => o.meta),
    notes: segOverride?.notes,
  };
}

export function resolveSegmentForEntry(
  heroId: string,
  entry: ComboEntry,
  constellation = 0,
): SkillSegment | null {
  if (entry.actor !== 'hero' || entry.specialAction) return null;
  const built = buildSkillSegments(heroId, entry.skillId, entry.skillLevel, constellation);
  if (built.segments.length === 0) return null;

  if (entry.segmentId) {
    return built.segments.find((s) => s.id === entry.segmentId) ?? null;
  }

  if (entry.groupIndices && entry.groupIndices.length > 0) {
    const requested = new Set(entry.groupIndices);
    const exact = built.segments.find(
      (s) =>
        s.groupIndices.length === requested.size &&
        s.groupIndices.every((gi) => requested.has(gi)),
    );
    if (exact) return exact;

    const overlapping = built.segments.find((s) =>
      s.groupIndices.some((gi) => requested.has(gi)),
    );
    if (overlapping) return overlapping;
  }

  // Only default to primary segment when skill has a single main cast or matches skillId action
  if (built.segments.length === 1) return built.segments[0];
  return (
    built.segments.find((s) => s.id === 'skill' || s.id === 'ultimate' || s.id === 'coop') ??
    null
  );
}

/**
 * Resolve exact Track 2 (and Light Track 3 / Fire Burn) overdrive trigger plan for a ComboEntry.
 * Shared identically by damage.ts and optimizer/solver.ts to guarantee 100% parity.
 */
export function resolveComboEntryOverdrivePlan(
  heroId: string,
  entry: ComboEntry,
  constellation = 0,
): ResolvedOverdrivePlanItem[] {
  if (!entry.includeTriggeredOverdrive || entry.actor !== 'hero' || entry.specialAction) {
    return [];
  }

  const odList = getSkillOverdriveTriggers(entry.skillId, constellation);
  if (odList.length === 0) return [];

  const matchedSeg = resolveSegmentForEntry(heroId, entry, constellation);
  const trigger =
    matchedSeg?.overdriveTrigger ??
    (entry.segmentId
      ? odList.find((o) => !o.segmentIds || o.segmentIds.includes(entry.segmentId!))?.meta
      : !entry.groupIndices || entry.groupIndices.length === 0
        ? odList.find((o) => o.meta.confidence === 'exact')?.meta ?? odList[0]?.meta
        : undefined);

  if (!trigger) return [];

  const includeFollowup = entry.overdriveIncludeFollowup !== false;
  const plan: ResolvedOverdrivePlanItem[] = [];

  if (trigger.multiElementMode === 'simultaneous' && !entry.overdriveElement) {
    for (const opt of trigger.elementOptions) {
      const requestedStacks = entry.overdriveMarkStacks ?? opt.defaultMarkStacks;
      if (opt.consumptionMode === 'per-mark') {
        const triggers = Math.max(
          1,
          Math.min(opt.triggerCount, Math.trunc(entry.overdriveTriggerCount ?? requestedStacks)),
        );
        plan.push({
          element: opt.element,
          stacks: 1,
          count: triggers,
          includeFollowup,
        });
      } else {
        const stacks = Math.max(1, Math.min(opt.maxMarkStacks, Math.trunc(requestedStacks)));
        const count = Math.max(1, Math.trunc(entry.overdriveTriggerCount ?? opt.triggerCount));
        plan.push({
          element: opt.element,
          stacks,
          count,
          includeFollowup,
        });
      }
    }
    return plan;
  }

  const chosenElement = entry.overdriveElement ?? trigger.element;
  const opt =
    trigger.elementOptions.find((o) => o.element === chosenElement) ?? trigger.elementOptions[0];
  if (!opt) return [];

  const requestedStacks = entry.overdriveMarkStacks ?? opt.defaultMarkStacks;
  if (opt.consumptionMode === 'per-mark') {
    const triggers = Math.max(
      1,
      Math.min(opt.triggerCount, Math.trunc(entry.overdriveTriggerCount ?? requestedStacks)),
    );
    plan.push({
      element: opt.element,
      stacks: 1,
      count: triggers,
      includeFollowup,
    });
  } else {
    const stacks = Math.max(1, Math.min(opt.maxMarkStacks, Math.trunc(requestedStacks)));
    const count = Math.max(1, Math.trunc(entry.overdriveTriggerCount ?? opt.triggerCount));
    plan.push({
      element: opt.element,
      stacks,
      count,
      includeFollowup,
    });
  }

  return plan;
}
