import type {
  HeroSkillGroup,
  SkillConditionalBranch,
  VerificationStatus,
} from '@/data/types';

export type BugMode = 'live' | 'fixed';
export type PetMode = 'standard' | 'arena';
export type ElementName = '无' | '火' | '风' | '地' | '木' | '冰' | '水' | '雷' | '光' | '暗';
export type DamageTrack = 'normal' | 'overdrive' | 'true' | 'heal' | 'counter-break';
export type EquipSlot = 1 | 2 | 3 | 4 | 5;
export type EquipQualityTier = 1 | 2 | 3 | 4 | 5;
export type PotentialRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type TeamMemberRole = 'mainDps' | 'teammate1' | 'teammate2';

export type KnownBugId =
  | 'bug-1-yulinxuanlong-inverted-clamp'
  | 'bug-2-flower-pets-uncapped'
  | 'bug-3-puyilong-reads-target-def'
  | 'bug-4-blackwhite-critdmg-pct'
  | 'bug-5-keruixia-icon-swap'
  | 'bug-6-luluka-g6-base-and-cap';

export type AttrMap = Record<string, number>;

export interface BugToggles {
  mode: BugMode;
  /** Optional per-bug override: true = live bug active, false = fixed behavior. */
  overrides?: Partial<Record<KnownBugId, boolean>>;
}

export interface EquipSlotConfig {
  equipId: string;
  quality: EquipQualityTier;
  /** 0..15 (or up to equip.maxLevel) */
  enhanceLevel: number;
  /** 0..equip.maxStar (defaults to equip.maxStar if omitted) */
  star?: number;
  /** Optional manual override of affix level by affixId */
  affixLevelOverrides?: Record<string, number>;
}

export interface SoulConfig {
  soulId: string;
  /** 1..100 */
  level: number;
  /** 1..5 stage (maps to passive level 1..5) */
  stage: number;
  /** Whether conditional soul passive is active (default true if profession matches) */
  activePassive?: boolean;
}

export interface PetPotentials {
  hp: PotentialRank;
  atk: PotentialRank;
  def: PotentialRank;
  breakValue: PotentialRank;
  critRate: PotentialRank;
  overdrive: PotentialRank;
}

export interface PetBuildConfig {
  petId: string;
  /** 1..100 */
  level: number;
  /** 0..20 cumulative pulse nodes unlocked */
  pulseNodes: number;
  potentials: PetPotentials;
  /** 0..10 bond level */
  bondLevel: number;
  /** Up to 8 factor IDs */
  factors: string[];
  /** Optional per-attribute personality multiplier (default 1.0) */
  personalityMultiplier?: Partial<Record<string, number>>;
  /** Optional connection disorder decay ratio in [0, 1] (default 0) */
  connectionDecayRatio?: number;
  mode: PetMode;
  /** Optional research level 0..10 (default 0) */
  researchLevel?: number;
  /** Arena defender inherent all-element resistance (e.g. 0.10 or 0.20) */
  arenaInherentAllRes?: number;
  /** Optional skill level overrides by pet skill ID */
  skillLevels?: Record<string, number>;
}

export interface HeroBuildConfig {
  heroId: string;
  /** 1..100 */
  level: number;
  /** 0..12 临阶 */
  rank: number;
  /** 0..60 unlocked node count (in rank/slot order) or explicit rune IDs */
  starGiftNodes: number | string[];
  /** 1..10 好感度 */
  affinityLevel: number;
  /** 0..6 定弦 */
  constellation: number;
  soul: SoulConfig | null;
  equips: Partial<Record<EquipSlot, EquipSlotConfig>>;
  pet: PetBuildConfig | null;
  /** Optional skill level overrides (1..12) by skill ID */
  skillLevels?: Record<string, number>;
}

export interface CheckedBuffConfig {
  /** Catalog buff ID, conversion ID, set 4pc ID, affix ID, soul passive ID, pet factor/aura ID, or food ID */
  id: string;
  enabled: boolean;
  stacks?: number;
  level?: number;
  customValue?: number;
  /** Optional explicit source member role if ambiguous across teammates */
  sourceRole?: TeamMemberRole;
  /** Optional explicit source role for partner-targeted buffs */
  targetRole?: TeamMemberRole;
  /** Optional selected element for selectable-element buffs (e.g. Faranta C6, Moyin C4) */
  selectedElement?: ElementName;
}

export interface CustomBuffInput {
  id: string;
  name: string;
  target: 'mainDps' | 'pet' | 'enemy' | 'allAllies';
  attrId: string;
  injectMode: 'pct' | 'fixedAdd' | 'stage2Pct' | 'stage2Fixed';
  value: number;
  requiredDamageTags?: string[];
}

export interface TuningConfig {
  /** 0..5 stacks for each of the 9 tuning marks */
  marks: Partial<Record<ElementName, number>>;
  /** 15s overdrive secondary effects */
  overdriveActive: Partial<Record<ElementName, { active: boolean; stacks: number }>>;
}

export interface TeamConfig {
  mainDps: HeroBuildConfig;
  teammate1: HeroBuildConfig | null;
  teammate2: HeroBuildConfig | null;
  checkedBuffs: CheckedBuffConfig[];
  tuning: TuningConfig;
  customBuffs: CustomBuffInput[];
  bugMode: BugMode;
  bugOverrides?: Partial<Record<KnownBugId, boolean>>;
  /** Optional overrides for conditional 4pc set / affix stacks */
  conditionalStacks?: Record<string, number>;
  /** Whether the team holds an active shield (for shieldHolder buffs like Katalu C1) */
  hasShield?: boolean;
  /** Whether a heal was recently triggered (for healedAllies buffs like Set 15) */
  hasRecentHeal?: boolean;
}

export interface EnemyConfig {
  enemyId: string | null;
  /** 1..110 */
  level: number;
  isBroken: boolean;
  /** True in open world, false in dungeon */
  levelSuppressionEnabled: boolean;
  stageExemptsLvPressure?: boolean;
  /** Body part multiplier (default 1.0; e.g. 1.1 head, 0.9 tail) */
  partMultiplier: number;
  /** Open-world event conflict multiplier (default 1.0; 0.20 in conflict) */
  worldConflictModifier: number;
  /** Current shield points */
  shield: number;
  /** Optional overrides */
  hpOverride?: number;
  defOverride?: number;
  elementsOverride?: ElementName[];
  elementResOverrides?: Partial<Record<ElementName, number>>;
  genericDmgRedOverride?: number;
  critResOverride?: number;
  critDmgRedOverride?: number;
  baseBreakVulnBonus?: number;
  nonOdBreakVuln?: number;
  maxPoiseOverride?: number;
  genericBreakRecvEffOverride?: number;
  elemBreakRecvEffOverrides?: Partial<Record<ElementName, number>>;
}

export interface SkillOverrideInput {
  hitCount?: number;
  groupMultipliers?: Record<number, number>;
  totalMultiplier?: number;
  xiaerHeavy2Tier?: 'lt2Marks' | 'ge2Marks_no8sTag' | 'ge2Marks_with8sTag';
  /** Per-branch conditional overrides keyed by SkillConditionalBranch.id ('auto' | 'on' | 'off' | choiceValue) */
  conditionalBranches?: Record<string, 'auto' | 'on' | 'off' | string>;
  skillLevel?: number;
}

export type SpecialComboAction =
  | 'overdriveBurst'
  | 'fireOverdriveBurn'
  | 'lightMarkPeriodic'
  | 'lightOverdriveTrue'
  | 'counterParry'
  | 'coop2p'
  | 'coop3p';

export interface ComboEntry {
  id: string;
  actor: 'hero' | 'pet';
  memberRole?: TeamMemberRole;
  skillId: string;
  skillLevel: number;
  /** Specific 1-based group indices to sum; if omitted, aggregates all direct damage groups */
  groupIndices?: number[];
  /** Optional per-group hit counts (keyed by 1-based HeroSkillGroup.index) for segment multi-hit evaluation */
  groupHitCounts?: Record<number, number>;
  /** Semantic move segment identifier (e.g. 'a1', 'special_heavy') */
  segmentId?: string;
  /** Semantic move segment label for display (e.g. 'A1', '特殊重击') */
  segmentLabel?: string;
  /** Include overdrive damage triggered by this skill/segment (if supported) */
  includeTriggeredOverdrive?: boolean;
  /** Element chosen when skill overdrive trigger supports multiple elements */
  overdriveElement?: ElementName;
  /** Consumed mark stacks (1..5) for triggered overdrive */
  overdriveMarkStacks?: number;
  /** Override number of overdrive triggers */
  overdriveTriggerCount?: number;
  /** Include Fire burn (6 ticks) / Light true follow-up when triggered overdrive is Fire/Light (defaults to true) */
  overdriveIncludeFollowup?: boolean;
  count: number;
  override?: SkillOverrideInput;
  specialAction?: SpecialComboAction;
  specialElement?: ElementName;
  specialStacks?: number;
  /** Optional explicit damage action tags override */
  actionTagsOverride?: string[];
  /** Optional explicit element override */
  elementOverride?: ElementName;
  /** Optional explicit multiplier (decimal, e.g. 2.4 for 240%) */
  customMult?: number;
  /** Optional explicit isCrit lock (e.g. false for non-critting DoT) */
  canCrit?: boolean;
}

export interface UiWhiteGreenBreakdown {
  white: number;
  green: number;
  total: number;
}

export interface StagePanelSnapshot {
  stage1: AttrMap;
  stage2PreFeedback: AttrMap;
  bondFeedback: AttrMap;
  stage2: AttrMap;
  stage3Preview: AttrMap;
  uiDisplay: {
    '1': UiWhiteGreenBreakdown;
    '3': UiWhiteGreenBreakdown;
    '5': UiWhiteGreenBreakdown;
    /** Other UI merged stats (229, 7, 8, 230, 231, etc.) */
    merged: AttrMap;
  };
}

export interface PetStagePanelSnapshot {
  stage1: AttrMap;
  bondInheritanceExact: AttrMap;
  bondInheritanceFloored: AttrMap;
  stage2: AttrMap;
  /** Stage 2 using floored bond inheritance (matches PDF §7.4.3 UI display calculation) */
  stage2UiExact: AttrMap;
  stage3Preview: AttrMap;
  uiDisplay: {
    '1': UiWhiteGreenBreakdown;
    '3': UiWhiteGreenBreakdown;
    '5': UiWhiteGreenBreakdown;
    merged: AttrMap;
  };
}

export interface ConversionEvalResult {
  id: string;
  name: string;
  sourceEntityId: string;
  sourceEntityRole: TeamMemberRole | 'pet:mainDps' | 'pet:teammate1' | 'pet:teammate2' | 'targetAlly';
  sourceAttrId: string;
  sourceValue: number;
  targetAttrIds: string[];
  targetScope: string;
  targetElement: ElementName | null;
  injectMode: 'fixedAdd' | 'pct';
  perStackValue: number;
  stacks: number;
  totalValue: number;
  capApplied: number | null;
  bugApplied: KnownBugId | null;
  bugActive: boolean;
  isUiIconSwapped?: boolean;
}

/** Optional extra scoping context when matching Stage 3 modifiers */
export interface ModifierMatchContext {
  skillId?: string;
  segmentId?: string;
}

/** Tagged Stage 3 modifier entry */
export interface TaggedModifier {
  attrId: string;
  injectMode: 'pct' | 'fixedAdd' | 'baseAdd';
  value: number;
  /** Empty array = global (matches any action); non-empty = OR match (intersects actionTags) */
  requiredTags: string[];
  /** Optional AND tags: every tag here must be present in actionTags */
  requiredAllTags?: string[];
  /** Optional skill ID scope: matches only if context.skillId is in list */
  requiredSkillIds?: string[];
  /** Optional segment ID scope: matches only if context.segmentId is in list */
  requiredSegmentIds?: string[];
  sourceLabel?: string;
}

/** Scoped base-multiplier zone modifier (e.g. Xiaer C2 x1.15, Peipei C6 x1.35) */
export interface BaseMultModifier {
  factor: number;
  skillIds?: string[];
  segmentIds?: string[];
  actionCategories?: string[];
  groupIndices?: number[];
  requiredAllTags?: string[];
  sourceLabel?: string;
}

export interface ScopedStage3Pool {
  modifiers: TaggedModifier[];
  /** Legacy Xiaer C2 heavy2 base multiplier factor (kept for backward compatibility) */
  xiaerHeavy2BaseFactor: number;
  /** Generic scoped base-multiplier modifiers applied directly to skillMult in base multiplier zone */
  baseMultModifiers: BaseMultModifier[];
  /** Special independent damage multiplier (default 1.0) */
  specialIndepMult: number;
}

export interface SkillConditionalBranchState {
  branch: SkillConditionalBranch;
  mode: 'toggle' | 'choice';
  /** Whether autoCondition is currently met by teamConfig / heroCfg */
  autoTriggered: boolean;
  /** Effective active boolean (true when toggle is active or non-default choice is active) */
  active: boolean;
  /** Effective choice value for choice-mode branches, else null */
  selectedChoice: string | null;
  /** Current override mode ('auto' | 'on' | 'off' | choiceValue) */
  overrideValue: string;
  /** Human-readable live status description (e.g. mark counts & trigger state) */
  statusText: string;
}

export interface ResolvedEffectiveSkillGroup {
  group: HeroSkillGroup;
  hitCount: number;
  element: ElementName;
  actionTags: string[];
  /** Base multiplier BEFORE baseMultModifiers (decimal ratio, e.g. 5.85 for 585%) */
  baseMult: number;
  /** Combined base-multiplier-zone factor (e.g. 1.15, 1.35; 1.0 if none) */
  baseMultFactor: number;
  /** Effective multiplier AFTER baseMultModifiers */
  effectiveMult: number;
  isSynthetic: boolean;
  replacedFromGroupIndex?: number;
  appliedBranchIds: string[];
}

export interface ResolvedEffectiveSkillGroupsResult {
  groups: ResolvedEffectiveSkillGroup[];
  branchStates: SkillConditionalBranchState[];
}

export interface TeamResolutionResult {
  heroes: Record<TeamMemberRole, StagePanelSnapshot | null>;
  pets: Record<TeamMemberRole, PetStagePanelSnapshot | null>;
  conversions: ConversionEvalResult[];
  heroPools: Record<TeamMemberRole, ScopedStage3Pool>;
  petPools: Record<TeamMemberRole, ScopedStage3Pool>;
  enemyPool: ScopedStage3Pool;
  bugToggles: BugToggles;
  /** Active affix combined levels for mainDps (useful for UI/debugging) */
  mainDpsAffixLevels: Record<string, number>;
  /** Active set piece counts for mainDps */
  mainDpsSetCounts: Record<string, number>;
}

export interface MultiplierBreakdown {
  baseAttrId: string;
  baseAttrValue: number;
  skillMult: number;
  flatDmg: number;
  baseDmg: number;
  worldConflictMult: number;
  atkLevelBase: number;
  targetDef3: number;
  effectiveDef: number;
  defZone: number;
  elemWeight: number;
  attackerElemDmg3: number;
  targetElemRes3: number;
  elemZone: number;
  attackerGenDmg3: number;
  targetGenDmgRed3: number;
  genZone: number;
  masteryZone: number;
  partMult: number;
  effectiveCritRate: number;
  effectiveCritDmg: number;
  critZoneNonCrit: number;
  critZoneCrit: number;
  critZoneExpected: number;
  lvSuppress: number;
  counterCoeff: number;
  counterZone: number;
  preClampFloorApplied: boolean;
  specialIndepMult: number;
  baseBreakZone: number;
  nonOdBreakZone: number;
}

export interface DamageGroupResult {
  groupIndex: number;
  label: string;
  track: DamageTrack;
  element: ElementName;
  /** Resolved hit count multiplied into this group's nonCrit/crit/expected/poise */
  hitCount?: number;
  /** True when synthesized from SkillSegmentOverrideEntry.syntheticHits */
  isSynthetic?: boolean;
  /** Combined base-multiplier-zone factor applied to this group (when != 1) */
  baseMultFactor?: number;
  /** Conditional branch IDs that modified or added this group */
  appliedBranchIds?: string[];
  nonCrit: number;
  crit: number;
  expected: number;
  preRoundNonCrit: number;
  preRoundCrit: number;
  preRoundExpected: number;
  poiseDamage: number;
  breakdown: MultiplierBreakdown;
}

export type SkillSegmentCategory =
  | 'normal'
  | 'enhanced-normal'
  | 'heavy'
  | 'special-heavy'
  | 'plunge'
  | 'dash'
  | 'skill'
  | 'ultimate'
  | 'coop'
  | 'other';

export interface OverdriveTriggerOption {
  element: ElementName;
  triggerCount: number;
  defaultMarkStacks: number;
  maxMarkStacks: number;
  consumptionMode: 'per-trigger' | 'per-mark';
}

export interface OverdriveTriggerMeta {
  element: ElementName;
  elementOptions: OverdriveTriggerOption[];
  multiElementMode: 'single' | 'exclusive' | 'simultaneous';
  triggerCount: number;
  defaultMarkStacks: number;
  maxMarkStacks: number;
  sourceText: string;
  confidence: 'exact' | 'inferred';
  conditionalNote?: string;
  notes?: string;
}

export interface SkillSegment {
  id: string;
  label: string;
  category: SkillSegmentCategory;
  groupIndices: number[];
  groupHitCounts: Record<number, number>;
  hitCount: number;
  /** Sum of (groupDamageRatio * hitCount) at the evaluated skill level */
  totalMultiplier: number;
  element: ElementName;
  elements: ElementName[];
  hitCountConfidence: 'confirmed' | 'reconciled' | 'estimated' | 'default';
  hasNativeGroups: boolean;
  isDefaultForm?: boolean;
  overdriveTrigger?: OverdriveTriggerMeta;
  notes?: string;
}

export interface SkillSegmentSummarySet {
  id: string;
  label: string;
  segmentIds: string[];
  isDefaultForm: boolean;
  notes?: string;
}

export interface SkillSegmentOverdriveEval {
  element: ElementName;
  stacks: number;
  triggerCount: number;
  burstResult: DamageResult;
  followupResult?: DamageResult;
  followupKind?: 'fireOverdriveBurn' | 'lightOverdriveTrue';
  totalNonCrit: number;
  totalCrit: number;
  totalExpected: number;
  totalPreRoundNonCrit: number;
  totalPreRoundCrit: number;
  totalPreRoundExpected: number;
}

export interface SkillSegmentResult {
  segment: SkillSegment;
  result: DamageResult;
  overdriveResults?: SkillSegmentOverdriveEval[];
  selectedOverdriveElement?: ElementName;
  selectedOverdriveStacks?: number;
  combinedWithOverdrive?: {
    nonCrit: number;
    crit: number;
    expected: number;
  };
}

export interface SkillSegmentSummarySetResult {
  id: string;
  label: string;
  segmentIds: string[];
  isDefaultForm: boolean;
  totalMultiplier: number;
  nonCrit: number;
  crit: number;
  expected: number;
  preRoundNonCrit: number;
  preRoundCrit: number;
  preRoundExpected: number;
  poiseDamage: number;
  notes?: string;
}

export interface DamageResult {
  track: DamageTrack;
  verificationStatus: VerificationStatus;
  nonCrit: number;
  crit: number;
  expected: number;
  preRoundNonCrit: number;
  preRoundCrit: number;
  preRoundExpected: number;
  shieldDamageExpected: number;
  hpDamageExpected: number;
  shieldDamageCrit: number;
  hpDamageCrit: number;
  poiseDamage: number;
  breakdown: MultiplierBreakdown;
  perGroupResults?: DamageGroupResult[];
  triggeredOverdrive?: SkillSegmentOverdriveEval[];
}

export interface ComboEntryResult {
  entry: ComboEntry;
  single: DamageResult;
  totalNonCrit: number;
  totalCrit: number;
  totalExpected: number;
  sharePct: number;
}

export interface ComboResult {
  entries: ComboEntryResult[];
  totalNonCrit: number;
  totalCrit: number;
  totalExpected: number;
  totalPoiseDamage: number;
}

export interface MarginalGainItem {
  key: string;
  label: string;
  deltaDescription: string;
  baselineExpected: number;
  perturbedExpected: number;
  absoluteGain: number;
  relativeGainPct: number;
}

/**
 * Frozen team environment snapshot for M3 Web Worker equip + soul optimization.
 * Captures teammate Stage 2 panels, external buff pools, enemy Stage 3 stats,
 * tuning config, bug toggles, and mainDps base hero/pet without equip/soul.
 */
export interface FrozenTeamEnv {
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
  /** External modifiers from teammates, teammate pets, tuning, food, custom buffs, enemy debuffs */
  externalHeroPool: ScopedStage3Pool;
  externalPetPool: ScopedStage3Pool;
  enemyPool: ScopedStage3Pool;
  /** Pre-evaluated teammate conversions that do NOT depend on mainDps/mainPet Stage 2 */
  staticTeamConversions: ConversionEvalResult[];
  /** Teammate Stage 2 snapshots */
  teammate1Stage2: AttrMap | null;
  teammate2Stage2: AttrMap | null;
  teammate1PetStage2: AttrMap | null;
  teammate2PetStage2: AttrMap | null;
  /** Pre-resolved enemy Stage 3 base values (before mainDps self debuffs if any) */
  enemyBaseDef: number;
  enemyElements: ElementName[];
  enemyMaxPoise: number;
  enemyLevel: number;
}
