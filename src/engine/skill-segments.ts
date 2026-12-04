import { evaluateComboEntryDamage } from './damage';
import {
  buildEffectiveSkillGroupMap,
  buildSkillSegments,
  findSkillSegmentOverrideDef,
  getSkillOverdriveTriggers,
  isDummyPlaceholderGroup,
  isOverdriveOrResonanceGroup,
  resolveComboEntryOverdrivePlan,
  resolveGroupDamagePercentAtLevel,
  resolveSegmentForEntry,
  resolveSyntheticHitPercentAtLevel,
  toSyntheticHeroSkillGroup,
  type BuiltSkillSegmentsResult,
  type ResolvedOverdrivePlanItem,
} from './segment-catalog';
import { resolveTeamEnvironment } from './team-buffs';
import type {
  ComboEntry,
  DamageResult,
  ElementName,
  EnemyConfig,
  SkillOverrideInput,
  SkillSegmentOverdriveEval,
  SkillSegmentResult,
  SkillSegmentSummarySetResult,
  TeamConfig,
  TeamMemberRole,
  TeamResolutionResult,
} from './types';

export {
  buildEffectiveSkillGroupMap,
  buildSkillSegments,
  findSkillSegmentOverrideDef,
  getSkillOverdriveTriggers,
  isDummyPlaceholderGroup,
  isOverdriveOrResonanceGroup,
  resolveComboEntryOverdrivePlan,
  resolveGroupDamagePercentAtLevel,
  resolveSegmentForEntry,
  resolveSyntheticHitPercentAtLevel,
  toSyntheticHeroSkillGroup,
  type BuiltSkillSegmentsResult,
  type ResolvedOverdrivePlanItem,
};

export interface EvaluateSkillSegmentsParams {
  heroId: string;
  skillId: string;
  skillLevel: number;
  team: TeamConfig;
  enemy: EnemyConfig;
  resolution?: TeamResolutionResult;
  memberRole?: TeamMemberRole;
  override?: SkillOverrideInput;
  selectedOverdriveElementBySegment?: Record<string, ElementName>;
  selectedOverdriveStacksBySegment?: Record<string, number>;
  includeFollowup?: boolean;
}

export interface EvaluateSkillSegmentsResult {
  segments: SkillSegmentResult[];
  summarySets: SkillSegmentSummarySetResult[];
  skillOverdriveTriggers: BuiltSkillSegmentsResult['skillOverdriveTriggers'];
  notes?: string;
}

function evaluateOverdrivePlanWithComboEntry(
  plan: ResolvedOverdrivePlanItem[],
  baseEntry: ComboEntry,
  team: TeamConfig,
  teamRes: TeamResolutionResult,
  enemy: EnemyConfig,
): SkillSegmentOverdriveEval[] {
  const out: SkillSegmentOverdriveEval[] = [];
  for (const item of plan) {
    const cleanStacks = Math.max(1, Math.min(5, Math.trunc(item.stacks)));
    const cleanCount = Math.max(1, Math.trunc(item.count));
    const burstEntry: ComboEntry = {
      id: `${baseEntry.id}-od-${item.element}`,
      actor: 'hero',
      memberRole: baseEntry.memberRole ?? 'mainDps',
      skillId: baseEntry.skillId,
      skillLevel: baseEntry.skillLevel,
      count: 1,
      specialAction: 'overdriveBurst',
      specialElement: item.element,
      specialStacks: cleanStacks,
    };
    const burstResult = evaluateComboEntryDamage(burstEntry, team, teamRes, enemy);

    let followupResult: DamageResult | undefined;
    let followupKind: 'fireOverdriveBurn' | 'lightOverdriveTrue' | undefined;
    if (item.includeFollowup && item.element === '火') {
      followupKind = 'fireOverdriveBurn';
      followupResult = evaluateComboEntryDamage(
        { ...burstEntry, specialAction: 'fireOverdriveBurn' },
        team,
        teamRes,
        enemy,
      );
    } else if (item.includeFollowup && item.element === '光') {
      followupKind = 'lightOverdriveTrue';
      followupResult = evaluateComboEntryDamage(
        { ...burstEntry, specialAction: 'lightOverdriveTrue' },
        team,
        teamRes,
        enemy,
      );
    }

    const singleNonCrit = burstResult.nonCrit + (followupResult?.nonCrit ?? 0);
    const singleCrit = burstResult.crit + (followupResult?.crit ?? 0);
    const singleExpected = burstResult.expected + (followupResult?.expected ?? 0);
    const singlePreNonCrit = burstResult.preRoundNonCrit + (followupResult?.preRoundNonCrit ?? 0);
    const singlePreCrit = burstResult.preRoundCrit + (followupResult?.preRoundCrit ?? 0);
    const singlePreExpected = burstResult.preRoundExpected + (followupResult?.preRoundExpected ?? 0);

    out.push({
      element: item.element,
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
    });
  }
  return out;
}

/**
 * Evaluate semantic move segments, mutually exclusive combo-set summaries (without blind summation),
 * and attached overdrive triggers for a hero skill.
 */
export function evaluateSkillSegments(params: EvaluateSkillSegmentsParams): EvaluateSkillSegmentsResult {
  const memberRole: TeamMemberRole = params.memberRole ?? 'mainDps';
  const heroCfg =
    memberRole === 'mainDps'
      ? params.team.mainDps
      : memberRole === 'teammate1'
        ? params.team.teammate1
        : params.team.teammate2;
  const constellation = heroCfg?.constellation ?? 0;

  const built = buildSkillSegments(params.heroId, params.skillId, params.skillLevel, constellation);
  if (built.segments.length === 0) {
    return {
      segments: [],
      summarySets: [],
      skillOverdriveTriggers: built.skillOverdriveTriggers,
      notes: built.notes,
    };
  }

  const teamRes = params.resolution ?? resolveTeamEnvironment(params.team, params.enemy);
  const segResultById = new Map<string, SkillSegmentResult>();
  const segmentResults: SkillSegmentResult[] = [];

  for (const seg of built.segments) {
    const entry: ComboEntry = {
      id: `seg-preview-${params.skillId}-${seg.id}`,
      actor: 'hero',
      memberRole,
      skillId: params.skillId,
      skillLevel: params.skillLevel,
      groupIndices: seg.groupIndices,
      groupHitCounts: seg.groupHitCounts,
      segmentId: seg.id,
      segmentLabel: seg.label,
      count: 1,
      override: params.override,
    };

    const directResult = evaluateComboEntryDamage(entry, params.team, teamRes, params.enemy);

    let overdriveResults: SkillSegmentOverdriveEval[] | undefined;
    let selectedOverdriveElement: ElementName | undefined;
    let selectedOverdriveStacks: number | undefined;
    let combinedWithOverdrive: { nonCrit: number; crit: number; expected: number } | undefined;

    if (seg.overdriveTrigger) {
      selectedOverdriveElement =
        params.selectedOverdriveElementBySegment?.[seg.id] ?? seg.overdriveTrigger.element;
      selectedOverdriveStacks =
        params.selectedOverdriveStacksBySegment?.[seg.id] ?? seg.overdriveTrigger.defaultMarkStacks;
      const plan = resolveComboEntryOverdrivePlan(
        params.heroId,
        {
          ...entry,
          includeTriggeredOverdrive: true,
          overdriveElement: params.selectedOverdriveElementBySegment?.[seg.id],
          overdriveMarkStacks: params.selectedOverdriveStacksBySegment?.[seg.id],
          overdriveIncludeFollowup: params.includeFollowup ?? true,
        },
        constellation,
      );

      if (plan.length > 0) {
        overdriveResults = evaluateOverdrivePlanWithComboEntry(
          plan,
          entry,
          params.team,
          teamRes,
          params.enemy,
        );
        const addNonCrit = overdriveResults.reduce((s, r) => s + r.totalNonCrit, 0);
        const addCrit = overdriveResults.reduce((s, r) => s + r.totalCrit, 0);
        const addExp = overdriveResults.reduce((s, r) => s + r.totalExpected, 0);
        combinedWithOverdrive = {
          nonCrit: directResult.nonCrit + addNonCrit,
          crit: directResult.crit + addCrit,
          expected: directResult.expected + addExp,
        };
      }
    }

    const item: SkillSegmentResult = {
      segment: seg,
      result: directResult,
      overdriveResults,
      selectedOverdriveElement,
      selectedOverdriveStacks,
      combinedWithOverdrive,
    };
    segmentResults.push(item);
    segResultById.set(seg.id, item);
  }

  const summarySets: SkillSegmentSummarySetResult[] = built.summarySets.map((ss) => {
    let totalMultiplier = 0;
    let nonCrit = 0;
    let crit = 0;
    let expected = 0;
    let preRoundNonCrit = 0;
    let preRoundCrit = 0;
    let preRoundExpected = 0;
    let poiseDamage = 0;

    for (const sid of ss.segmentIds) {
      const sr = segResultById.get(sid);
      if (!sr) continue;
      const perGroups = sr.result.perGroupResults;
      const segMult =
        perGroups && perGroups.length > 0
          ? perGroups.reduce((acc, g) => acc + g.breakdown.skillMult * (g.hitCount ?? 1), 0)
          : sr.segment.totalMultiplier;
      totalMultiplier += segMult;
      nonCrit += sr.result.nonCrit;
      crit += sr.result.crit;
      expected += sr.result.expected;
      preRoundNonCrit += sr.result.preRoundNonCrit;
      preRoundCrit += sr.result.preRoundCrit;
      preRoundExpected += sr.result.preRoundExpected;
      poiseDamage += sr.result.poiseDamage;
    }

    return {
      id: ss.id,
      label: ss.label,
      segmentIds: ss.segmentIds,
      isDefaultForm: ss.isDefaultForm,
      totalMultiplier,
      nonCrit,
      crit,
      expected,
      preRoundNonCrit,
      preRoundCrit,
      preRoundExpected,
      poiseDamage,
      notes: ss.notes,
    };
  });

  return {
    segments: segmentResults,
    summarySets,
    skillOverdriveTriggers: built.skillOverdriveTriggers,
    notes: built.notes,
  };
}
