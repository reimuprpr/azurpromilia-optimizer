import type {
  AttrMap,
  ComboEntry,
  EnemyConfig,
  EquipQualityTier,
  EquipSlot,
  EquipSlotConfig,
  SoulConfig,
  TeamConfig,
} from '@/engine';

export type RarityFilter = '5star' | '4and5star';
export type SortMetric = 'expected' | 'crit' | 'nonCrit';
export type TargetMode = 'single' | 'combo';
export type LoadoutBucket = '4pc' | '2+2' | '2pc' | 'rainbow';

export interface LockedSlots {
  1?: boolean;
  2?: boolean;
  3?: boolean;
  4?: boolean;
  5?: boolean;
  soul?: boolean;
}

export interface OptimizerConfig {
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
  /** 6-slot free locking; locked slots preserve teamConfig.mainDps current equip/soul */
  lockedSlots: LockedSlots;
  /** Uniform quality tier for unlocked equips (default 5) */
  quality: EquipQualityTier;
  /** Uniform enhance level for unlocked equips (default 15) */
  enhanceLevel: number;
  /** Use equip.maxStar for unlocked equips (default true) */
  useMaxStar: boolean;
  /** Uniform level for unlocked souls (default 100) */
  soulLevel: number;
  /** Uniform stage for unlocked souls (default 5) */
  soulStage: number;
  /** Rarity filter for unlocked equips & souls (default '5star') */
  rarityFilter: RarityFilter;
  /** Conditional 4pc set stack overrides (defaults to max stacks per set; 0 disables) */
  conditionalSetStacks?: Record<string, number>;
  /**
   * Whether to auto-activate conditional affixes (e.g. 1001/1003/1007/1020/1022/1023/1024/1025)
   * at max stacks when not explicitly configured in teamConfig (default false; respects teamConfig).
   */
  assumeConditionalAffixes?: boolean;
  /**
   * Whether to auto-activate conditional soul passives at max stacks for candidate souls
   * when not explicitly disabled in teamConfig (default true when soul slot is unlocked, false when locked).
   */
  assumeConditionalSoulPassives?: boolean;
  /** Objective target mode */
  targetMode: TargetMode;
  /** Skill entry when targetMode === 'single' */
  singleEntry?: ComboEntry;
  /** Combo rotation entries when targetMode === 'combo' */
  comboEntries?: ComboEntry[];
  /** Ranking metric */
  sortMetric: SortMetric;
  /** Optional minimum effective crit rate constraint in [0, 1] */
  minCritRate?: number;
  /** Optional minimum Stage 3 Max HP constraint */
  minHp?: number;
  /** Optional minimum Stage 3 DEF constraint */
  minDef?: number;
  /** Optional minimum Stage 3 Overdrive Intensity constraint */
  minOverdrive?: number;
  /** Number of top results per bucket (default 10) */
  topN: number;
  /** Maximum (weapon, soul) pairs shortlisted when 6-slot search exceeds exactExhaustiveLimit (default 28) */
  maxWeaponSoulPairs?: number;
  /** Maximum pruned combinations for exact exhaustive search (default 100_000) */
  exactExhaustiveLimit?: number;
  /** Optional subset of equip IDs (for testing/filtering) */
  candidateEquipIds?: string[];
  /** Optional subset of soul IDs (for testing/filtering) */
  candidateSoulIds?: string[];
  /** Optional flag to skip dominance pruning (for debugging/brute-force checks) */
  disablePruning?: boolean;
}

export interface OptimizerCandidate {
  equips: Partial<Record<EquipSlot, EquipSlotConfig>>;
  soul: SoulConfig | null;
  bucket: LoadoutBucket;
  setSummary: string;
  activeSetCounts: Record<string, number>;
  activeAffixLevels: Record<string, number>;
  score: number;
  nonCrit: number;
  crit: number;
  expected: number;
  effectiveCritRate: number;
  stage3Preview: AttrMap;
  vsBaselinePct: number;
  vsBestPct: number;
}

export interface OptimizerRecommendation {
  winnerBucket: LoadoutBucket;
  leadVsSecondPct: number;
  summaryText: string;
}

export interface OptimizerStats {
  evaluatedCount: number;
  prunedCandidatesPerSlot: Record<string, number>;
  elapsedMs: number;
  truncated: boolean;
}

export interface OptimizerResult {
  baselineScore: number;
  baselineLoadout: OptimizerCandidate;
  overall: OptimizerCandidate[];
  best4pc: OptimizerCandidate[];
  best2plus2: OptimizerCandidate[];
  bestRainbow: OptimizerCandidate[];
  recommendation: OptimizerRecommendation;
  stats: OptimizerStats;
}

export interface OptimizerCallbacks {
  onProgress?: (evaluated: number, total: number, elapsedMs: number) => void;
  shouldCancel?: () => boolean;
}

export type OptimizerWorkerRequest =
  | { type: 'start'; requestId: string; config: OptimizerConfig }
  | { type: 'cancel'; requestId: string };

export type OptimizerWorkerResponse =
  | { type: 'progress'; requestId: string; evaluated: number; total: number; elapsedMs: number }
  | { type: 'done'; requestId: string; result: OptimizerResult }
  | { type: 'cancelled'; requestId: string }
  | { type: 'error'; requestId: string; message: string };
