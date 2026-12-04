import { f32 } from './math';
import type { ElementName, EquipQualityTier, KnownBugId } from './types';

/** Canonical attribute IDs from promilia.wiki / formulas-spec.md */
export const ATTR_ID = {
  ATK: '1',
  DEF: '3',
  HP: '5',
  MAX_ENERGY: '6',
  CRIT_RATE: '7',
  CRIT_DMG: '8',
  GEN_DMG_BONUS: '21',
  GEN_DMG_RED: '22',
  HEAL_BONUS: '23',
  RECV_HEAL_BONUS: '24',
  DEF_PEN_PCT: '29',
  LIFESTEAL: '31',
  THORNS: '32',
  CDR: '33',
  WEIGHT: '34',
  MOVE_SPEED: '35',
  ELEM_DMG_NONE: '51',
  ELEM_DMG_FIRE: '52',
  ELEM_DMG_WIND: '53',
  ELEM_DMG_EARTH: '54',
  ELEM_DMG_WOOD: '55',
  ELEM_DMG_ICE: '56',
  ELEM_DMG_WATER: '57',
  ELEM_DMG_THUNDER: '58',
  ELEM_DMG_LIGHT: '59',
  ELEM_DMG_DARK: '60',
  ELEM_RES_NONE: '61',
  ELEM_RES_FIRE: '62',
  ELEM_RES_WIND: '63',
  ELEM_RES_EARTH: '64',
  ELEM_RES_WOOD: '65',
  ELEM_RES_ICE: '66',
  ELEM_RES_WATER: '67',
  ELEM_RES_THUNDER: '68',
  ELEM_RES_LIGHT: '69',
  ELEM_RES_DARK: '70',
  CRIT_DMG_RED: '101',
  CRIT_RED: '102',
  ENERGY_REGEN: '105',
  DEF_PEN_FLAT: '107',
  ENERGY_PER_SEC: '110',
  SKILL_CDR: '118',
  SHIELD_POWER: '122',
  RECV_SHIELD_BONUS: '123',
  SHIELD_STRENGTH: '124',
  NORMAL_DMG_BONUS: '125',
  HEAVY_DMG_BONUS: '127',
  SKILL_DMG_BONUS: '129',
  PLUNGE_DMG_BONUS: '131',
  ULT_DMG_BONUS: '133',
  RECV_BREAK_EFF: '202',
  BREAK_VULN_BASE: '221',
  BREAK_EFF: '222',
  AUTO_ENERGY_REGEN: '227',
  ATK_ENERGY_REGEN: '228',
  OVERDRIVE: '229',
  BREAK_VALUE: '230',
  OVERDRIVE_CRIT_RATE: '231',
  COUNTER_DMG_MULT: '232',
  COUNTERED_DMG_MULT: '233',
  NON_OD_BREAK_VULN: '234',
  PCT_ATK: '1001',
  PCT_DEF: '1003',
  PCT_HP: '1005',
  PCT_WEIGHT: '1006',
  PCT_MOVE_SPEED: '1007',
  PCT_OVERDRIVE: '1229',
  FIXED_ATK: '2001',
  FIXED_DEF: '2003',
  FIXED_HP: '2005',
  FIXED_WEIGHT: '2006',
  FIXED_MOVE_SPEED: '2007',
  FIXED_OVERDRIVE: '2229',
} as const;

export const STAGE1_CORE_ATTR_IDS = [
  ATTR_ID.ATK,
  ATTR_ID.DEF,
  ATTR_ID.HP,
  ATTR_ID.OVERDRIVE,
  ATTR_ID.BREAK_VALUE,
] as const;

/** Stage 2 percentage attribute ID -> Stage 1 base attribute ID */
export const STAGE2_PCT_TO_BASE: Record<string, string> = {
  [ATTR_ID.PCT_ATK]: ATTR_ID.ATK,
  [ATTR_ID.PCT_DEF]: ATTR_ID.DEF,
  [ATTR_ID.PCT_HP]: ATTR_ID.HP,
  [ATTR_ID.PCT_WEIGHT]: ATTR_ID.WEIGHT,
  [ATTR_ID.PCT_MOVE_SPEED]: ATTR_ID.MOVE_SPEED,
  [ATTR_ID.PCT_OVERDRIVE]: ATTR_ID.OVERDRIVE,
};

/** Stage 2 fixed attribute ID -> Stage 1 base attribute ID */
export const STAGE2_FIXED_TO_BASE: Record<string, string> = {
  [ATTR_ID.FIXED_ATK]: ATTR_ID.ATK,
  [ATTR_ID.FIXED_DEF]: ATTR_ID.DEF,
  [ATTR_ID.FIXED_HP]: ATTR_ID.HP,
  [ATTR_ID.FIXED_WEIGHT]: ATTR_ID.WEIGHT,
  [ATTR_ID.FIXED_MOVE_SPEED]: ATTR_ID.MOVE_SPEED,
  [ATTR_ID.FIXED_OVERDRIVE]: ATTR_ID.OVERDRIVE,
};

/** Element ID string -> Chinese element name */
export const ELEMENT_ID_TO_NAME: Record<string, ElementName> = {
  '0': '无',
  '1': '火',
  '2': '风',
  '3': '地',
  '4': '木',
  '5': '冰',
  '6': '水',
  '7': '雷',
  '8': '光',
  '9': '暗',
};

export const ELEMENT_NAME_TO_ID: Record<ElementName, string> = {
  无: '0',
  火: '1',
  风: '2',
  地: '3',
  木: '4',
  冰: '5',
  水: '6',
  雷: '7',
  光: '8',
  暗: '9',
};

export const NINE_ELEMENTS: readonly ElementName[] = [
  '火',
  '水',
  '冰',
  '风',
  '木',
  '地',
  '雷',
  '光',
  '暗',
] as const;

export const ALL_ELEMENTS: readonly ElementName[] = ['无', ...NINE_ELEMENTS] as const;

export const ELEMENT_TO_DMG_ATTR: Record<ElementName, string> = {
  无: ATTR_ID.ELEM_DMG_NONE,
  火: ATTR_ID.ELEM_DMG_FIRE,
  风: ATTR_ID.ELEM_DMG_WIND,
  地: ATTR_ID.ELEM_DMG_EARTH,
  木: ATTR_ID.ELEM_DMG_WOOD,
  冰: ATTR_ID.ELEM_DMG_ICE,
  水: ATTR_ID.ELEM_DMG_WATER,
  雷: ATTR_ID.ELEM_DMG_THUNDER,
  光: ATTR_ID.ELEM_DMG_LIGHT,
  暗: ATTR_ID.ELEM_DMG_DARK,
};

export const ELEMENT_TO_RES_ATTR: Record<ElementName, string> = {
  无: ATTR_ID.ELEM_RES_NONE,
  火: ATTR_ID.ELEM_RES_FIRE,
  风: ATTR_ID.ELEM_RES_WIND,
  地: ATTR_ID.ELEM_RES_EARTH,
  木: ATTR_ID.ELEM_RES_WOOD,
  冰: ATTR_ID.ELEM_RES_ICE,
  水: ATTR_ID.ELEM_RES_WATER,
  雷: ATTR_ID.ELEM_RES_THUNDER,
  光: ATTR_ID.ELEM_RES_LIGHT,
  暗: ATTR_ID.ELEM_RES_DARK,
};

export const ELEMENT_TO_WEAKNESS_BREAK_ATTR: Record<ElementName, string> = {
  无: '205',
  火: '206',
  风: '207',
  地: '208',
  木: '209',
  冰: '210',
  水: '211',
  雷: '212',
  光: '213',
  暗: '214',
};

export const ALL_ELEM_DMG_ATTR_IDS = ALL_ELEMENTS.map((e) => ELEMENT_TO_DMG_ATTR[e]);
export const ALL_ELEM_RES_ATTR_IDS = ALL_ELEMENTS.map((e) => ELEMENT_TO_RES_ATTR[e]);

/**
 * 9-element counter matrix: attacker -> defender -> +1 (advantage), -1 (disadvantage), 0 (neutral).
 * Matches formulas-spec.md §6.3 verbatim.
 */
export const ELEMENT_COUNTER_MATRIX: Record<ElementName, Partial<Record<ElementName, 1 | -1>>> = {
  无: {},
  火: { 水: -1, 冰: 1, 木: 1, 地: -1 },
  水: { 火: 1, 木: -1, 地: 1, 雷: -1 },
  冰: { 火: -1, 风: -1, 木: 1, 雷: 1 },
  风: { 冰: 1, 木: -1, 地: 1, 雷: -1 },
  木: { 火: -1, 水: 1, 冰: -1, 风: 1 },
  地: { 火: 1, 水: -1, 风: -1, 雷: 1 },
  雷: { 水: 1, 冰: -1, 风: 1, 地: -1 },
  光: { 暗: 1 },
  暗: { 光: 1 },
};

export const STANDARD_COUNTER_UNIT = 0.25;
export const ARENA_COUNTER_UNIT = 0.33;

/** Defense and level suppression constants */
export const DEF_BASE_CONST = 500;
export const DEF_LEVEL_COEFF = 5;
/** Exact decimal 0.96 before Math.fround(Math.pow(0.96, dLv)) per formulas-spec.md §1.1 */
export const LV_SUPPRESS_BASE = 0.96;
export const MAX_LV_SUPPRESS_DELTA = 110;

/** Damage & Break constants */
export const DEFAULT_BASE_CRIT_RATE = f32(0.05);
export const DEFAULT_BASE_CRIT_DMG = f32(1.5);
export const OVERDRIVE_CRIT_MULT = f32(2.0);
export const DEFAULT_BREAK_VULN_BONUS = f32(0.5);
export const NORMAL_MASTERY_DIVISOR = 4000;
export const OVERDRIVE_MASTERY_DIVISOR = 100;
export const THORNS_SCALE_FACTOR = f32(0.002);

/** Equipment quality tier (1..5) multipliers */
export const EQUIP_QUALITY_MULTIPLIERS: Record<EquipQualityTier, number> = {
  1: f32(1.6),
  2: f32(1.7),
  3: f32(1.8),
  4: f32(1.9),
  5: f32(2.0),
};

/** Pet 6-dimension potential multipliers (rank 1..9 = F..SSS) */
export const STANDARD_PET_POTENTIAL_MULT = [
  f32(0.8),
  f32(0.9),
  f32(1.0),
  f32(1.1),
  f32(1.2),
  f32(1.3),
  f32(1.4),
  f32(1.5),
  f32(1.65),
] as const;

export const STANDARD_PET_CRIT_RATE_ADD = [
  f32(0),
  f32(0.005),
  f32(0.01),
  f32(0.02),
  f32(0.04),
  f32(0.08),
  f32(0.12),
  f32(0.14),
  f32(0.182),
] as const;

export const ARENA_PET_POTENTIAL_MULT = [
  f32(0.9),
  f32(0.94),
  f32(0.98),
  f32(1.02),
  f32(1.06),
  f32(1.1),
  f32(1.14),
  f32(1.18),
  f32(1.22),
] as const;

export const ARENA_PET_CRIT_RATE_ADD = [
  f32(0),
  f32(0.0125),
  f32(0.025),
  f32(0.0375),
  f32(0.05),
  f32(0.0625),
  f32(0.075),
  f32(0.0875),
  f32(0.1),
] as const;

/** Pet bond feedback to hero Stage 2 fixed per bond level (Lv 1..10) */
export const PET_BOND_FEEDBACK_PER_LEVEL = {
  '1': 10,
  '3': 2,
  '5': 40,
  '229': 5,
} as const;

export const PET_BOND_INHERITED_ATTR_IDS = ['1', '3', '5'] as const;

/** Pet pulse routing */
export const PET_PULSE_STAGE2_IDS = new Set(['2001', '2003', '2005']);
export const PET_PULSE_ID_TO_BASE: Record<string, string> = {
  '2001': ATTR_ID.ATK,
  '2003': ATTR_ID.DEF,
  '2005': ATTR_ID.HP,
};

/** Hero profession base break values */
export const HERO_BREAK_VALUE_770 = new Set(['107003', '111001', '112001', '199003']);
export const HERO_BREAK_VALUE_560 = new Set(['101008', '103002', '109002']);

/** Counter parry profession ratio (7% default, 10% for 法兰塔/姬瑟贝露/诺诺; 阿比 is 7%) */
export const HERO_COUNTER_PARRY_10_PCT = new Set(['111001', '112001', '199003']);

/** 9 Tuning Marks (0..5 stacks) */
export interface TuningMarkEffectDef {
  element: ElementName;
  name: string;
  effects: Array<{
    attrId: string;
    injectMode: 'pct' | 'fixedAdd';
    perStack: number;
    scope: 'allAllies';
  }>;
  periodicAttack?: {
    intervalSeconds: number;
    multPerStack: number;
    track: 'overdrive';
    element: ElementName;
    tags: string[];
  };
}

export const TUNING_MARKS: Record<Exclude<ElementName, '无'>, TuningMarkEffectDef> = {
  火: {
    element: '火',
    name: '火印记·狂热',
    effects: [{ attrId: ATTR_ID.ATK, injectMode: 'pct', perStack: f32(0.005), scope: 'allAllies' }],
  },
  水: {
    element: '水',
    name: '水印记·泉涌',
    effects: [{ attrId: ATTR_ID.GEN_DMG_BONUS, injectMode: 'fixedAdd', perStack: f32(0.004), scope: 'allAllies' }],
  },
  冰: {
    element: '冰',
    name: '冰印记·冰澈',
    effects: [{ attrId: ATTR_ID.DEF_PEN_PCT, injectMode: 'fixedAdd', perStack: f32(0.003), scope: 'allAllies' }],
  },
  风: {
    element: '风',
    name: '风印记·疾风',
    effects: [{ attrId: ATTR_ID.ENERGY_REGEN, injectMode: 'fixedAdd', perStack: f32(0.004), scope: 'allAllies' }],
  },
  木: {
    element: '木',
    name: '木印记·萌芽',
    effects: [{ attrId: ATTR_ID.OVERDRIVE_CRIT_RATE, injectMode: 'fixedAdd', perStack: f32(0.002), scope: 'allAllies' }],
  },
  地: {
    element: '地',
    name: '地印记·固守',
    effects: [{ attrId: ATTR_ID.BREAK_EFF, injectMode: 'fixedAdd', perStack: f32(0.006), scope: 'allAllies' }],
  },
  雷: {
    element: '雷',
    name: '雷印记·充盈',
    effects: [
      { attrId: ATTR_ID.CRIT_RATE, injectMode: 'fixedAdd', perStack: f32(0.002), scope: 'allAllies' },
      { attrId: ATTR_ID.CRIT_DMG, injectMode: 'fixedAdd', perStack: f32(0.004), scope: 'allAllies' },
    ],
  },
  光: {
    element: '光',
    name: '光印记·平和',
    effects: [],
    periodicAttack: {
      intervalSeconds: 5.0,
      multPerStack: f32(0.01),
      track: 'overdrive',
      element: '光',
      tags: ['常规伤害', '光'],
    },
  },
  暗: {
    element: '暗',
    name: '暗印记·神秘',
    effects: ALL_ELEM_DMG_ATTR_IDS.map((attrId) => ({
      attrId,
      injectMode: 'fixedAdd' as const,
      perStack: f32(0.004),
      scope: 'allAllies' as const,
    })),
  },
};

/** 9 Tuning Overdrive 15s secondary effects */
export interface OverdriveSecondaryDef {
  element: ElementName;
  name: string;
  effects: Array<{
    attrId: string;
    injectMode: 'pct' | 'fixedAdd';
    perStack: number;
    scope: 'allAllies' | 'mainControl' | 'enemy';
  }>;
}

export const OVERDRIVE_BURST_MULT_PER_STACK = f32(0.4);
export const FIRE_OVERDRIVE_BURN_MULT_PER_STACK_PER_TICK = f32(0.1);
export const FIRE_OVERDRIVE_BURN_TICKS = 6;
export const LIGHT_OVERDRIVE_TRUE_MULT_PER_STACK = f32(0.3);

export const OVERDRIVE_SECONDARY_BUFFS: Record<Exclude<ElementName, '无'>, OverdriveSecondaryDef> = {
  火: { element: '火', name: '火超限·烈焰', effects: [] },
  水: {
    element: '水',
    name: '水超限·淹没',
    effects: [{ attrId: ATTR_ID.DEF, injectMode: 'pct', perStack: f32(-0.005), scope: 'enemy' }],
  },
  冰: { element: '冰', name: '冰超限·易碎', effects: [] },
  风: { element: '风', name: '风超限·风涡', effects: [] },
  木: {
    element: '木',
    name: '木超限·盛放',
    effects: [{ attrId: ATTR_ID.OVERDRIVE, injectMode: 'pct', perStack: f32(0.006), scope: 'allAllies' }],
  },
  地: {
    element: '地',
    name: '地超限·超重',
    effects: [{ attrId: ATTR_ID.RECV_BREAK_EFF, injectMode: 'fixedAdd', perStack: f32(0.002), scope: 'enemy' }],
  },
  雷: {
    element: '雷',
    name: '雷超限·雷暴',
    effects: [{ attrId: ATTR_ID.DEF_PEN_PCT, injectMode: 'fixedAdd', perStack: f32(0.003), scope: 'mainControl' }],
  },
  光: { element: '光', name: '光超限·暴晒', effects: [] },
  暗: {
    element: '暗',
    name: '暗超限·崩解',
    effects: ALL_ELEM_RES_ATTR_IDS.map((attrId) => ({
      attrId,
      injectMode: 'fixedAdd' as const,
      perStack: f32(-0.004),
      scope: 'enemy' as const,
    })),
  },
};

export const ALL_KNOWN_BUG_IDS: readonly KnownBugId[] = [
  'bug-1-yulinxuanlong-inverted-clamp',
  'bug-2-flower-pets-uncapped',
  'bug-3-puyilong-reads-target-def',
  'bug-4-blackwhite-critdmg-pct',
  'bug-5-keruixia-icon-swap',
  'bug-6-luluka-g6-base-and-cap',
] as const;

/** Action label normalization for skill category tags */
export function resolveSkillActionTags(
  skillKind: string,
  actionLabel: string,
  element: ElementName,
  damageType: number,
  groupType: string,
): string[] {
  const tags = new Set<string>();
  if (element && element !== '无') {
    tags.add(element);
  }
  const combined = `${skillKind} ${actionLabel} ${groupType}`;
  if (damageType === 10 || combined.includes('失序爆发') || combined.includes('超限')) {
    tags.add('超限');
  }
  if (damageType === 6 || groupType === '真实伤害') {
    tags.add('真伤');
  }
  if (damageType === 7 || groupType === '持续伤害') {
    tags.add('持续伤害');
  }
  if (
    actionLabel.startsWith('普攻') ||
    actionLabel === '本体动作' ||
    (skillKind === '普攻' && !actionLabel.includes('重击') && !actionLabel.includes('闪击') && !actionLabel.includes('跃击'))
  ) {
    if (damageType !== 10 && damageType !== 6 && damageType !== 7) {
      tags.add('普攻');
    }
  }
  if (actionLabel.includes('重击')) {
    tags.add('重击');
  }
  if (actionLabel.includes('星鸣') || skillKind === '星鸣技') {
    if (damageType !== 10 && damageType !== 6) tags.add('星鸣技');
  }
  if (actionLabel.includes('星决') || skillKind === '星决技') {
    if (damageType !== 10 && damageType !== 6) tags.add('星决技');
  }
  if (actionLabel.includes('星携') || skillKind === '星携技') {
    if (damageType !== 10 && damageType !== 6) tags.add('星携技');
  }
  if (actionLabel.includes('跃击') || actionLabel.includes('下落')) {
    tags.add('下落攻击');
  }
  if (actionLabel.includes('强化重击')) {
    tags.add('强化重击');
  }
  if (actionLabel.includes('强化普攻') || actionLabel.includes('爆发普攻')) {
    tags.add('强化普攻');
  }
  if (actionLabel.includes('追击')) {
    tags.add('追击');
  }
  if (actionLabel.includes('派生重击') || actionLabel.includes('重击派生')) {
    tags.add('派生重击');
  }
  return [...tags];
}
