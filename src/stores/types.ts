import type {
  TeamConfig, EnemyConfig, StagePanelSnapshot, DamageResult, ComboResult,
} from '@/engine';

export interface CompareSnapshot {
  id: string;
  label: string;
  capturedAt: string;
  heroId: string;
  heroName: string;
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
  panel: StagePanelSnapshot;
  selectedSkillName: string;
  selectedSkillResult: DamageResult | null;
  comboResult: ComboResult | null;
  activeSetCounts: Record<string, number>;
  activeAffixLevels: Record<string, number>;
}
