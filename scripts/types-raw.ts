/**
 * Raw TypeScript schemas matching promilia.wiki /content/v2/ *.json.gz payloads.
 */

export interface RawAttributeDef {
  id: string;
  name: string;
  ratio: boolean;
  baseId?: string;
  groupType?: number;
  section?: number;
  order?: number;
  outside?: number;
  icon?: string;
}

export interface RawEntryRun {
  text: string;
  color?: string;
  sprite?: string;
  explainId?: string;
}

export interface RawLoadoutEntryLevel {
  id: string;
  level: number;
  name: string;
  description: string;
  runs?: RawEntryRun[];
  attributes: Record<string, number>;
  conditional?: boolean;
  image?: string;
  sourceId?: string;
}

export interface RawHeroGrade {
  grade: number;
  name: string;
  description: string;
  runs?: RawEntryRun[];
  attributes: Record<string, number>;
  effectIds?: string[];
  switchSkills?: unknown[];
  image?: string;
}

export interface RawHeroFavorabilityLevel {
  level: number;
  attributes: Record<string, number>;
}

export interface RawHeroLoadoutHero {
  id: string;
  profession: string;
  base: Array<Record<string, number>>;
  favorability: RawHeroFavorabilityLevel[];
  grades: RawHeroGrade[];
  recommendedSoulIds?: string[];
  recommendations?: {
    souls?: unknown[];
    equipment?: unknown[];
  };
}

export interface RawSoulAttributeCurve {
  id: string;
  name: string;
  isRatio: boolean;
  values: number[];
  bonuses?: Array<Record<string, number>>;
}

export interface RawSoulRank {
  rank: number;
  levelLimit: number;
  bonus?: Record<string, number>;
}

export interface RawSoulGrade {
  grade: number;
  id: string;
  level: number;
  slot: number;
}

export interface RawHeroLoadoutSoul {
  id: string;
  name: string;
  image?: string;
  pickerImage?: string;
  href?: string;
  rarityLabel: string;
  professionName: string;
  profession: string;
  maxLevel: number;
  attributes: RawSoulAttributeCurve[];
  ranks: RawSoulRank[];
  grades: RawSoulGrade[];
}

export interface RawEquipQuality {
  grade: number;
  name: string;
  multiplier: number;
  increase: number;
}

export interface RawEquipMainStatLevel {
  level: number;
  value: number;
}

export interface RawEquipMainStat {
  id: string;
  name: string;
  battleInfo: string;
  ratio: boolean;
  levels: RawEquipMainStatLevel[];
}

export interface RawEquipEntryRef {
  id: string;
  level: number;
  star: number;
}

export interface RawEquipSetEffect {
  pieces: number;
  id: string;
  name: string;
  description: string;
  runs?: RawEntryRun[];
  attributes: Record<string, number>;
  conditional?: boolean;
}

export interface RawEquipSet {
  id: string;
  name: string;
  effects: RawEquipSetEffect[];
}

export interface RawHeroLoadoutEquip {
  id: string;
  name: string;
  href?: string;
  image?: string;
  rarityLabel: string;
  professionName: string;
  slot: number;
  maxLevel: number;
  maxStar: number;
  quality: RawEquipQuality[];
  main: RawEquipMainStat[];
  attributeNames?: string[];
  levels?: Array<{ level: number }>;
  entries: RawEquipEntryRef[];
  set?: RawEquipSet;
  imageSource?: string;
}

export interface RawHeroLoadout {
  schemaVersion: string;
  sourcePackageVersion: string;
  attributes: RawAttributeDef[];
  heroes: Record<string, RawHeroLoadoutHero>;
  souls: RawHeroLoadoutSoul[];
  equipment: RawHeroLoadoutEquip[];
  entries: Record<string, RawLoadoutEntryLevel[]>;
  display?: Record<string, unknown>;
  sourceHashes?: Record<string, string>;
}

export interface RawPetSixDimension {
  id: string;
  name: string;
  icon?: string;
}

export interface RawPetFactor {
  id: string;
  name: string;
  description: string;
  rarity: number;
  talentDnaType: number;
  gradeScore: number;
  static: boolean;
  unresolved: boolean;
  attributes: Record<string, number>;
}

export interface RawPetFavorability {
  level: number;
  exp: number;
  effect: number;
  description: string;
  expTotal: number;
}

export interface RawPetResearchBonusItem {
  id: string;
  value: number;
  isRatio: boolean;
}

export interface RawPetResearchLevel {
  level: number;
  personal: RawPetResearchBonusItem[];
  shared: RawPetResearchBonusItem[];
}

export interface RawPetResearchEntry {
  id: string;
  name: string;
  element: string;
  variants: Array<{
    label: string;
    levels: RawPetResearchLevel[];
  }>;
}

export interface RawPetArenaData {
  rules?: Record<string, unknown>;
  previewMode?: unknown;
  scaledAttributes?: string[];
  levelAttributes?: unknown;
  pets: Record<string, unknown>;
  calculation?: Record<string, unknown>;
  pulsePolicy?: Record<string, unknown>;
  serverVerified?: unknown;
}

export interface RawPetAttributeModel {
  schemaVersion: string;
  sourcePackageVersion: string;
  attributes: RawAttributeDef[];
  sixDimensions: RawPetSixDimension[];
  factors: RawPetFactor[];
  favorability: RawPetFavorability[];
  crownBands: Array<{
    id: number;
    min: number;
    max: number;
    displayLevel: number;
    icon?: string;
  }>;
  qualification: Record<string, unknown>;
  researchCatalog: RawPetResearchEntry[];
  arena: RawPetArenaData;
  sourceHashes?: Record<string, string>;
}

export interface RawCatalogItem {
  id: string;
  title: string;
  subtitle?: string;
  summary?: string;
  body?: string;
  category?: string;
  tags?: string[];
  image?: Record<string, unknown>;
  facets?: Record<string, string[]>;
  href?: string;
  detailUrl?: string;
}

export interface RawCatalogFile {
  schemaVersion: string;
  module: string;
  count: number;
  items: RawCatalogItem[];
  elementFacetSource?: Record<string, unknown>;
}

export interface RawSkillNativeGroup {
  type?: string;
  damageType?: number;
  damageElementalType?: number;
  elementCalFactor?: number;
  sourceKey?: string;
  parameterLevel?: number;
  levelSourceSkillId?: string | null;
  basis?: string;
  damagePercent?: number;
  damageText?: string;
  breakPercent?: number;
  breakText?: string;
  clear?: boolean;
  sourceIds?: string[];
  names?: string[];
  energy?: Record<string, unknown>;
  hits?: Array<{
    playerId?: number;
    trackGroup?: string;
    count?: number;
    confirmed?: boolean;
    method?: string;
  }>;
  actionSkillId?: string;
  actionLabel?: string;
  index?: number;
  nativeEvidence?: {
    sourceVersion?: string;
    change?: string;
    state?: string;
    basis?: string;
    formWindows?: Array<{
      formIndex?: number;
      playerSkillId?: string;
      startFrame?: number;
      frameCount?: number;
      hitFrame?: number | null;
      hitCount?: number | null;
      condition?: string;
    }>;
    formula?: {
      ids: number[];
      parameters: number[];
    };
    level?: {
      value: number;
      skillId: string;
      inheritedFrom: string | null;
      overrideIds?: string[];
    };
    weakBreakRaw?: number;
    legacy?: Record<string, unknown>;
  };
}

export interface RawSkillBreakAnnotation {
  offset?: number;
  text: string;
  status: string;
  percent?: number;
  evidenceKey?: string;
  sourceVersion?: string;
  sourceBasis?: string;
}

export interface RawSkillBreakSegment {
  label: string;
  start?: number;
  end?: number;
  description?: string;
  result?: string;
  status: string;
  candidateGroups?: unknown[];
  calculation?: unknown[];
}

export interface RawSkillBreakInfo {
  status: string;
  annotations?: RawSkillBreakAnnotation[];
  notice?: string;
  isPassive?: boolean;
  damageDetails?: {
    segments?: RawSkillBreakSegment[];
    notice?: string;
    groups?: RawSkillNativeGroup[];
  };
  nativeEvidence?: Record<string, unknown>;
}

export interface RawHeroSkillLevel {
  level: number;
  description: string;
  descriptionRuns?: RawEntryRun[];
  cooldownSeconds?: number;
  flavor?: string;
  energyCost?: number;
  sourceId?: string;
  subSkillId?: string;
  breakInfo?: RawSkillBreakInfo;
}

export interface RawHeroSkill {
  id: string;
  title: string;
  body?: string;
  kind?: string;
  image?: Record<string, unknown>;
  levels: RawHeroSkillLevel[];
}

export interface RawHeroStarRune {
  id: string;
  slot: number;
  itemId?: string;
  name: string;
  type?: string;
  attributes: Record<string, number>;
  skill?: Record<string, unknown>;
}

export interface RawHeroNumericRank {
  rank: number;
  levelLimit: number;
  coin?: number;
  attributes: Record<string, number>;
  runes: RawHeroStarRune[];
}

export interface RawHeroDetail {
  schemaVersion: string;
  module: string;
  id: string;
  uid?: string;
  title: string;
  subtitle?: string;
  category?: string;
  tags?: string[];
  attributes?: Array<{ label: string; value: string }>;
  source?: {
    entityUid?: string;
    primaryId?: string;
  };
  numeric: {
    id: string;
    maxLevel: number;
    levelUpType?: number;
    attributes: Array<{
      id: string;
      name: string;
      isRatio: boolean;
      percentId?: string;
      fixedId?: string;
      values: number[];
    }>;
    ranks: RawHeroNumericRank[];
    skills?: Array<{ id: string; name: string; maxLevel: number }>;
    levels?: Array<{ level: number; exp: number }>;
  };
  skills: RawHeroSkill[];
  skillBreakNotice?: string;
}

export interface RawPetPulseBonus {
  id: string;
  name: string;
  value: number;
  isRatio: boolean;
}

export interface RawPetPulseNode {
  id: string;
  node: number;
  breakthrough: boolean;
  bonuses: RawPetPulseBonus[];
  cumulativeBonuses: RawPetPulseBonus[];
  skillLevels: number;
  cumulativeSkillLevels: number;
  requiredPlayerLevel?: number;
  effectSourceId?: string;
}

export interface RawPetSkillLevel {
  level: number;
  description: string;
  power?: number;
  missingValue?: boolean;
  descriptionRuns?: RawEntryRun[];
  breakInfo?: RawSkillBreakInfo;
}

export interface RawPetBattleSkill {
  id: string;
  slot?: number;
  configuredLevel?: number;
  category?: string;
  title: string;
  cooldownSeconds?: number;
  variants?: Array<{
    label: string;
    sourceRange?: string;
    levels: RawPetSkillLevel[];
  }>;
}

export interface RawPetDetail {
  schemaVersion: string;
  module: string;
  id: string;
  uid?: string;
  title: string;
  subtitle?: string;
  category?: string;
  tags?: string[];
  attributes?: Array<{ label: string; value: string }>;
  source?: Record<string, unknown>;
  iconographyNumber?: string | number;
  skills?: Array<{
    title: string;
    body?: string;
    levels: Array<{ level: number; description: string }>;
  }>;
  petProgress?: {
    pulse?: {
      templateId?: string;
      stages?: Array<{
        group: number;
        nodes: RawPetPulseNode[];
      }>;
    };
  };
  petSkills?: {
    battle?: RawPetBattleSkill[];
    [key: string]: unknown;
  };
  petTraits?: Array<{
    id: string;
    title: string;
    body: string;
    level?: number;
    levelRowId?: string;
    sourceField?: string;
  }>;
  petAttributeModel: {
    petId: string;
    stage?: number;
    rarity?: number;
    recommended?: string[];
    primaryElement?: string;
    primaryElementName?: string;
    preciseBaseAttributes: Array<{
      id: string;
      values: number[];
    }>;
    extraAttributes?: Array<{
      id: string;
      values: number[];
    }>;
    gradeBands?: Array<{
      id?: string;
      min?: number;
      max?: number;
      name?: string;
      grade?: string;
      multiplier?: number;
    }>;
  };
}

export interface RawEnemyLevelStat {
  level: number;
  attack: number;
  defense: number;
  hp: number;
  weaknessPoint: number;
}

export interface RawEnemyStance {
  preBreakPercent?: number;
  littleWeakPercent?: number[];
  hitPauseSeconds?: number;
  breakSeconds?: number;
  standupSeconds?: number;
  recoveryDelaySeconds?: number;
  recoveryRateRaw?: number;
  diminishingReturns?: boolean;
  breakVulnerability?: {
    joinMode?: string;
    bonusPercent?: number;
    fallbackBonusPercent?: number | null;
  };
  source?: Record<string, unknown>;
}

export interface RawEnemyDetail {
  schemaVersion: string;
  module: string;
  id: string;
  uid?: string;
  title: string;
  subtitle?: string;
  category?: string;
  tags?: string[];
  attributes?: Array<{ label: string; value: string }>;
  source?: {
    entityUid?: string;
    primaryId?: string;
    table?: string;
    enemyTypeId?: string;
    elementIds?: string[];
  };
  enemyStats?: {
    maxLevel: number;
    source?: Record<string, unknown>;
    multipliers?: Record<string, number>;
    levels: RawEnemyLevelStat[];
    critRate?: number;
    critDamage?: number;
    presets?: Array<{
      id: string;
      kind: string;
      label: string;
      level: number;
      attributes?: unknown[];
      multiplayer?: unknown[];
    }>;
  };
  enemyStance?: RawEnemyStance;
}
