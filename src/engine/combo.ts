import { ATTR_ID, ELEMENT_TO_DMG_ATTR } from './constants';
import { evaluateComboEntryDamage } from './damage';
import { resolveTeamEnvironment } from './team-buffs';
import type {
  ComboEntry,
  ComboEntryResult,
  ComboResult,
  CustomBuffInput,
  ElementName,
  EnemyConfig,
  MarginalGainItem,
  TeamConfig,
  TeamResolutionResult,
} from './types';

/**
 * Evaluate a single skill/action entry against a full TeamConfig + EnemyConfig.
 */
export function evaluateSingleSkill(
  entry: ComboEntry,
  team: TeamConfig,
  enemy: EnemyConfig,
  preResolvedTeam?: TeamResolutionResult,
): ComboEntryResult {
  const teamRes = preResolvedTeam ?? resolveTeamEnvironment(team, enemy);
  const single = evaluateComboEntryDamage(entry, team, teamRes, enemy);
  const count = Math.max(0, entry.count);
  return {
    entry,
    single,
    totalNonCrit: single.nonCrit * count,
    totalCrit: single.crit * count,
    totalExpected: single.expected * count,
    sharePct: 100,
  };
}

/**
 * Evaluate a full combo rotation across multiple skills/actors and compute totals & shares.
 */
export function evaluateCombo(
  entries: readonly ComboEntry[],
  team: TeamConfig,
  enemy: EnemyConfig,
  preResolvedTeam?: TeamResolutionResult,
): ComboResult {
  const teamRes = preResolvedTeam ?? resolveTeamEnvironment(team, enemy);
  const results: ComboEntryResult[] = [];
  let totalNonCrit = 0;
  let totalCrit = 0;
  let totalExpected = 0;
  let totalPoiseDamage = 0;

  for (const entry of entries) {
    const count = Math.max(0, entry.count);
    const single = evaluateComboEntryDamage(entry, team, teamRes, enemy);
    const entryNonCrit = single.nonCrit * count;
    const entryCrit = single.crit * count;
    const entryExpected = single.expected * count;

    totalNonCrit += entryNonCrit;
    totalCrit += entryCrit;
    totalExpected += entryExpected;
    totalPoiseDamage += single.poiseDamage * count;

    results.push({
      entry,
      single,
      totalNonCrit: entryNonCrit,
      totalCrit: entryCrit,
      totalExpected: entryExpected,
      sharePct: 0,
    });
  }

  for (const r of results) {
    r.sharePct = totalExpected > 0 ? (r.totalExpected / totalExpected) * 100 : 0;
  }

  return {
    entries: results,
    totalNonCrit,
    totalCrit,
    totalExpected,
    totalPoiseDamage,
  };
}

/**
 * Compute marginal stat gains (+10% ATK, +5% CritRate, +10% CritDmg, +10% ElemDmg,
 * +50 Overdrive, +10% DefPen, +10% HP, +10% DEF) for a combo or single skill.
 */
export function computeMarginalGains(
  entries: readonly ComboEntry[],
  team: TeamConfig,
  enemy: EnemyConfig,
  primaryElement: ElementName = '火',
): MarginalGainItem[] {
  const baseline = evaluateCombo(entries, team, enemy);
  const baseExp = baseline.totalExpected;

  const perturbations: Array<{
    key: string;
    label: string;
    deltaDescription: string;
    buff: CustomBuffInput;
  }> = [
    {
      key: 'atkPct10',
      label: '攻击力 +10%',
      deltaDescription: '+10% 二阶攻击力',
      buff: {
        id: '__marginal_atk10',
        name: 'marginal atk',
        target: 'mainDps',
        attrId: ATTR_ID.ATK,
        injectMode: 'stage2Pct',
        value: 0.1,
      },
    },
    {
      key: 'critRate5',
      label: '暴击率 +5%',
      deltaDescription: '+5% 暴击率',
      buff: {
        id: '__marginal_cr5',
        name: 'marginal cr',
        target: 'mainDps',
        attrId: ATTR_ID.CRIT_RATE,
        injectMode: 'fixedAdd',
        value: 0.05,
      },
    },
    {
      key: 'critDmg10',
      label: '暴击伤害 +10%',
      deltaDescription: '+10% 暴击伤害',
      buff: {
        id: '__marginal_cd10',
        name: 'marginal cd',
        target: 'mainDps',
        attrId: ATTR_ID.CRIT_DMG,
        injectMode: 'fixedAdd',
        value: 0.1,
      },
    },
    {
      key: 'elemDmg10',
      label: `${primaryElement}属伤 +10%`,
      deltaDescription: `+10% ${primaryElement}属性伤害增幅`,
      buff: {
        id: '__marginal_elem10',
        name: 'marginal elem',
        target: 'mainDps',
        attrId: ELEMENT_TO_DMG_ATTR[primaryElement],
        injectMode: 'fixedAdd',
        value: 0.1,
      },
    },
    {
      key: 'overdrive50',
      label: '超限强度 +50',
      deltaDescription: '+50 超限强度',
      buff: {
        id: '__marginal_od50',
        name: 'marginal od',
        target: 'mainDps',
        attrId: ATTR_ID.OVERDRIVE,
        injectMode: 'fixedAdd',
        value: 50,
      },
    },
    {
      key: 'defPen10',
      label: '防御穿透 +10%',
      deltaDescription: '+10% 防御百分比穿透',
      buff: {
        id: '__marginal_pen10',
        name: 'marginal pen',
        target: 'mainDps',
        attrId: ATTR_ID.DEF_PEN_PCT,
        injectMode: 'fixedAdd',
        value: 0.1,
      },
    },
    {
      key: 'hpPct10',
      label: '生命上限 +10%',
      deltaDescription: '+10% 二阶生命上限',
      buff: {
        id: '__marginal_hp10',
        name: 'marginal hp',
        target: 'mainDps',
        attrId: ATTR_ID.HP,
        injectMode: 'stage2Pct',
        value: 0.1,
      },
    },
    {
      key: 'defPct10',
      label: '防御力 +10%',
      deltaDescription: '+10% 二阶防御力',
      buff: {
        id: '__marginal_def10',
        name: 'marginal def',
        target: 'mainDps',
        attrId: ATTR_ID.DEF,
        injectMode: 'stage2Pct',
        value: 0.1,
      },
    },
  ];

  return perturbations.map((p) => {
    const perturbedTeam: TeamConfig = {
      ...team,
      customBuffs: [...team.customBuffs, p.buff],
    };
    const perturbed = evaluateCombo(entries, perturbedTeam, enemy);
    const absGain = perturbed.totalExpected - baseExp;
    const relPct = baseExp > 0 ? (absGain / baseExp) * 100 : 0;
    return {
      key: p.key,
      label: p.label,
      deltaDescription: p.deltaDescription,
      baselineExpected: baseExp,
      perturbedExpected: perturbed.totalExpected,
      absoluteGain: absGain,
      relativeGainPct: relPct,
    };
  });
}
