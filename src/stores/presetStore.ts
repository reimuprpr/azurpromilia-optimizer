import { computed, ref } from 'vue';
import { defineStore } from 'pinia';
import {
  dataset,
  getEnemy,
  getEquip,
  getHero,
  getOverrides,
  getPet,
  getPetFactor,
  getSoul,
} from '@/data/loader';
import {
  buildSkillSegments,
  computeHeroEquipAndSetStage2,
  getAllHeroConversions,
  resolveHeroConversionDefsForHero,
  resolvePetConversionDefsForPet,
  type BugMode,
  type CheckedBuffConfig,
  type ComboEntry,
  type EnemyConfig,
  type HeroBuildConfig,
  type PetBuildConfig,
  type SkillOverrideInput,
  type TeamConfig,
  type TeamMemberRole,
} from '@/engine';
import type { CompareSnapshot } from './types';

export interface TeamPreset {
  id: string;
  name: string;
  updatedAt: string;
  teamConfig: TeamConfig;
  enemyConfig: EnemyConfig;
  activeActor: 'hero' | 'pet';
  selectedSkillId: string;
  selectedSegmentId?: string | null;
  skillOverrides: Record<string, SkillOverrideInput>;
  comboEntries: ComboEntry[];
}

interface PersistedStorageState {
  schemaVersion: number;
  activePresetId: string;
  presets: TeamPreset[];
  isDark: boolean;
  compareSlotA: CompareSnapshot | null;
  compareSlotB: CompareSnapshot | null;
}

const STORAGE_KEY = 'promilia_damage_calc_state_v1';
const THEME_STORAGE_KEY = 'color-scheme';
const SCHEMA_VERSION = 1;

const KNOWN_SET_IDS = new Set(dataset.equipSets.map((s) => s.id));
const KNOWN_AFFIX_IDS = new Set(dataset.equipAffixes.map((a) => a.id));
const KNOWN_SOUL_IDS = new Set(dataset.souls.map((s) => s.id));
const SOUL_GRADE_ID_TO_SOUL_ID = new Map<string, string>();
for (const s of dataset.souls) {
  for (const g of s.grades) {
    SOUL_GRADE_ID_TO_SOUL_ID.set(g.id, s.id);
  }
}
const KNOWN_PET_FACTOR_IDS = new Set(dataset.petFactors.map((f) => f.id));

function getNotablePetAuras(): Array<{ petId: string; sourceId: string }> {
  const petAuras = getOverrides().buffCatalog.petAurasAndFactors as {
    notableFlatAndTraitAuras?: Array<{ petId: string; sourceId: string }>;
  } | undefined;
  return petAuras?.notableFlatAndTraitAuras ?? [];
}

function getTeamMemberByRole(team: TeamConfig, role: TeamMemberRole): HeroBuildConfig | null {
  if (role === 'mainDps') return team.mainDps;
  if (role === 'teammate1') return team.teammate1;
  return team.teammate2;
}

/**
 * Remove stale role-owned checkedBuffs (removed teammates, unequipped sets/affixes/souls/pets,
 * or switched heroes) while keeping global untagged entries (e.g. combat foods) intact.
 */
export function pruneStaleCheckedBuffsForRoleOnTeam(
  team: TeamConfig,
  role: TeamMemberRole,
): CheckedBuffConfig[] {
  const member = getTeamMemberByRole(team, role);
  if (!member) {
    return team.checkedBuffs.filter((b) => b.sourceRole !== role);
  }

  const { setCounts, affixLevels } = computeHeroEquipAndSetStage2(member);
  const activeSetIds = new Set(
    Object.entries(setCounts)
      .filter(([, count]) => count >= 4)
      .map(([id]) => id),
  );
  const activeAffixIds = new Set(
    Object.entries(affixLevels)
      .filter(([, lv]) => lv > 0)
      .map(([id]) => id),
  );
  const activeSoulId =
    member.soul && member.soul.activePassive !== false ? member.soul.soulId : null;
  const activePetId = member.pet?.petId ?? null;
  const activePetFactors = new Set(member.pet?.factors ?? []);

  const validHeroConvIds = new Set(
    getAllHeroConversions()
      .filter((c) => c.heroId === member.heroId)
      .map((c) => c.id),
  );
  const validPetConvIds = new Set<string>();
  if (activePetId) {
    for (const c of resolvePetConversionDefsForPet(activePetId)) {
      validPetConvIds.add(c.id);
      validPetConvIds.add(c.petSkillId);
    }
  }
  const allNotableAuras = getNotablePetAuras();
  const knownPetAuraIds = new Set<string>();
  const validPetAuraIds = new Set<string>();
  for (const a of allNotableAuras) {
    knownPetAuraIds.add(a.sourceId);
    knownPetAuraIds.add(`${a.petId}:${a.sourceId}`);
    if (activePetId && a.petId === activePetId) {
      validPetAuraIds.add(a.sourceId);
      validPetAuraIds.add(`${a.petId}:${a.sourceId}`);
    }
  }

  return team.checkedBuffs.filter((b) => {
    if (b.sourceRole !== role) return true;
    const id = b.id;

    if (id.startsWith('hb-') && !id.startsWith(`hb-${member.heroId}-`)) {
      return false;
    }
    if (id.startsWith('conv-hero-') && !validHeroConvIds.has(id)) {
      return false;
    }
    if (id.startsWith('conv-pet-') && (!activePetId || !validPetConvIds.has(id))) {
      return false;
    }
    if (id.startsWith('petAura:')) {
      const rawSourceId = id.slice('petAura:'.length);
      return Boolean(activePetId && validPetAuraIds.has(rawSourceId));
    }
    if (knownPetAuraIds.has(id)) {
      return Boolean(activePetId && validPetAuraIds.has(id));
    }
    if (KNOWN_PET_FACTOR_IDS.has(id)) {
      return Boolean(activePetId && activePetFactors.has(id));
    }
    if (id.startsWith('set-4pc-')) {
      return activeSetIds.has(id.slice('set-4pc-'.length));
    }
    if (id.startsWith('set-')) {
      return activeSetIds.has(id.slice('set-'.length));
    }
    if (KNOWN_SET_IDS.has(id)) {
      return activeSetIds.has(id);
    }
    if (id.startsWith('affix-')) {
      return activeAffixIds.has(id.slice('affix-'.length));
    }
    if (KNOWN_AFFIX_IDS.has(id)) {
      return activeAffixIds.has(id);
    }
    if (id.startsWith('soul-')) {
      return activeSoulId !== null && id.slice('soul-'.length) === activeSoulId;
    }
    if (KNOWN_SOUL_IDS.has(id)) {
      return activeSoulId !== null && id === activeSoulId;
    }
    const mappedSoulId = SOUL_GRADE_ID_TO_SOUL_ID.get(id);
    if (mappedSoulId !== undefined) {
      return activeSoulId !== null && mappedSoulId === activeSoulId;
    }
    return true;
  });
}

export function pruneStaleCheckedBuffsForTeam(team: TeamConfig): CheckedBuffConfig[] {
  let working: TeamConfig = { ...team, checkedBuffs: [...team.checkedBuffs] };
  for (const role of ['mainDps', 'teammate1', 'teammate2'] as const) {
    working = {
      ...working,
      checkedBuffs: pruneStaleCheckedBuffsForRoleOnTeam(working, role),
    };
  }
  return working.checkedBuffs;
}

/**
 * Reconcile a persisted/imported hero ComboEntry's groupIndices & groupHitCounts against
 * current buildSkillSegments definitions so stale snapshots (e.g. old Peipei 10100813
 * [1,2,3,4,5,6]) automatically pick up reconciled overrides while preserving multi-segment
 * summary-set entries created by handleAddSummarySetToCombo.
 */
export function reconcileComboEntryAgainstSegments(
  entry: ComboEntry,
  heroCfg: HeroBuildConfig,
): ComboEntry {
  if (entry.specialAction || entry.actor !== 'hero') {
    return entry;
  }
  const starNodes =
    typeof heroCfg.starGiftNodes === 'number'
      ? heroCfg.starGiftNodes
      : heroCfg.starGiftNodes.length;
  const fallbackLv = heroCfg.skillLevels?.[entry.skillId] ?? (starNodes >= 60 ? 11 : 1);
  const skillLv = Math.max(1, Math.min(12, Math.trunc(entry.skillLevel || fallbackLv)));
  const built = buildSkillSegments(heroCfg.heroId, entry.skillId, skillLv, heroCfg.constellation);
  if (built.segments.length === 0) {
    return entry;
  }

  // Guardrail: preserve multi-segment summary-set entries (which set segmentLabel = ss.label
  // and may also carry segmentId = singleOd.segment.id for triggered overdrive)
  if (entry.segmentLabel) {
    const matchedSummary = built.summarySets.find((ss) => ss.label === entry.segmentLabel);
    if (matchedSummary) {
      const groupIndices: number[] = [];
      const seen = new Set<number>();
      const groupHitCounts: Record<number, number> = {};
      for (const sid of matchedSummary.segmentIds) {
        const seg = built.segments.find((s) => s.id === sid);
        if (!seg) continue;
        for (const gi of seg.groupIndices) {
          if (!seen.has(gi)) {
            seen.add(gi);
            groupIndices.push(gi);
          }
          groupHitCounts[gi] = seg.groupHitCounts[gi] ?? 1;
        }
      }
      if (groupIndices.length > 0) {
        return {
          ...entry,
          groupIndices,
          groupHitCounts,
        };
      }
    }
  }

  if (entry.segmentId) {
    const matchedSeg = built.segments.find((s) => s.id === entry.segmentId);
    if (matchedSeg) {
      return {
        ...entry,
        groupIndices: [...matchedSeg.groupIndices],
        groupHitCounts: { ...matchedSeg.groupHitCounts },
      };
    }
  }

  if (!entry.segmentId && entry.segmentLabel) {
    const matchedSegByLabel = built.segments.find((s) => s.label === entry.segmentLabel);
    if (matchedSegByLabel) {
      return {
        ...entry,
        segmentId: matchedSegByLabel.id,
        groupIndices: [...matchedSegByLabel.groupIndices],
        groupHitCounts: { ...matchedSegByLabel.groupHitCounts },
      };
    }
  }

  return entry;
}

export function reconcileComboEntriesForHero(
  entries: readonly ComboEntry[],
  heroCfg: HeroBuildConfig,
): ComboEntry[] {
  return entries.map((e) => reconcileComboEntryAgainstSegments(e, heroCfg));
}

export function cloneDeep<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createDefaultPetBuild(petId: string): PetBuildConfig {
  return {
    petId,
    level: 100,
    pulseNodes: 20,
    potentials: {
      hp: 8,
      atk: 8,
      def: 8,
      breakValue: 8,
      critRate: 8,
      overdrive: 8,
    },
    bondLevel: 10,
    factors: [],
    personalityMultiplier: {},
    connectionDecayRatio: 0,
    mode: 'standard',
    researchLevel: 0,
  };
}

export function createDefaultHeroBuild(heroId: string): HeroBuildConfig {
  const hero = getHero(heroId);
  const recSoulId = hero?.recommendedSoulIds[0];
  const recSoul = recSoulId ? getSoul(recSoulId) : undefined;
  return {
    heroId,
    level: 100,
    rank: 12,
    starGiftNodes: 60,
    affinityLevel: 10,
    constellation: 0,
    soul: recSoul
      ? {
          soulId: recSoul.id,
          level: recSoul.maxLevel,
          stage: Math.min(5, recSoul.grades.length || 5),
          activePassive: true,
        }
      : null,
    equips: {},
    pet: null,
    skillLevels: {},
  };
}

export function createDefaultComboForHero(heroId: string): ComboEntry[] {
  const hero = getHero(heroId);
  if (!hero) return [];
  const activeSkills = hero.skills.filter((s) => !s.id.endsWith('61') && !s.id.endsWith('62'));
  const entries: ComboEntry[] = [];
  const normal = activeSkills.find((s) => s.kind === '普攻');
  const skillE = activeSkills.find((s) => s.kind === '星鸣技');
  const skillQ = activeSkills.find((s) => s.kind === '星决技');

  if (normal) {
    entries.push({
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: normal.id,
      skillLevel: 11,
      count: 1,
      override:
        heroId === '109002'
          ? { xiaerHeavy2Tier: 'ge2Marks_with8sTag' }
          : undefined,
    });
  }
  if (skillE) {
    entries.push({
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: skillE.id,
      skillLevel: 11,
      count: 2,
    });
  }
  if (skillQ) {
    entries.push({
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: skillQ.id,
      skillLevel: 11,
      count: 1,
    });
  }

  const primaryElem = hero.elementNames.find((e) => e !== '无') as ComboEntry['specialElement'] | undefined;
  if (primaryElem) {
    entries.push({
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: '__special_overdriveBurst',
      skillLevel: 1,
      count: 1,
      specialAction: 'overdriveBurst',
      specialElement: heroId === '109002' ? '光' : primaryElem,
      specialStacks: 5,
    });
  }
  return entries;
}

export function createDefaultStarterPreset(): TeamPreset {
  const now = new Date().toISOString();
  const teamConfig: TeamConfig = {
    mainDps: {
      heroId: '109002', // 夏儿
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 2,
      soul: {
        soulId: '10071', // 羽夜的思念
        level: 100,
        stage: 5,
        activePassive: true,
      },
      equips: {
        1: { equipId: '1467911', quality: 5, enhanceLevel: 15, star: 6 }, // 破晓之光
        2: { equipId: '1461711', quality: 5, enhanceLevel: 15, star: 6 }, // 勇者的锐意 (藏锋破势)
        3: { equipId: '1461811', quality: 5, enhanceLevel: 15, star: 6 }, // 勇者的篇章
        4: { equipId: '1461911', quality: 5, enhanceLevel: 15, star: 6 }, // 曙光坠临
        5: { equipId: '1462211', quality: 5, enhanceLevel: 15, star: 6 }, // 晨星将升
      },
      pet: {
        petId: '500755', // 丝绒 (光属性)
        level: 100,
        pulseNodes: 20,
        potentials: {
          hp: 8,
          atk: 8,
          def: 8,
          breakValue: 8,
          critRate: 8,
          overdrive: 8,
        },
        bondLevel: 10,
        factors: ['533003', '533006', '533021', '533036', '533054', '533078', '533081', '533069'],
        personalityMultiplier: {},
        connectionDecayRatio: 0,
        mode: 'standard',
      },
      skillLevels: {},
    },
    teammate1: {
      heroId: '108002', // 璐璐卡
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 6,
      soul: {
        soulId: '10032', // 唤灵
        level: 100,
        stage: 5,
        activePassive: true,
      },
      equips: {
        1: { equipId: '1469211', quality: 5, enhanceLevel: 15, star: 6 }, // 潮汐圣典
        2: { equipId: '1465911', quality: 5, enhanceLevel: 15, star: 6 }, // 愈伤的慈悲 4件套
        3: { equipId: '1466011', quality: 5, enhanceLevel: 15, star: 6 },
        4: { equipId: '1466111', quality: 5, enhanceLevel: 15, star: 6 },
        5: { equipId: '1466411', quality: 5, enhanceLevel: 15, star: 6 },
      },
      pet: {
        petId: '500558', // 黑白无安
        level: 100,
        pulseNodes: 20,
        potentials: {
          hp: 8,
          atk: 8,
          def: 8,
          breakValue: 8,
          critRate: 8,
          overdrive: 8,
        },
        bondLevel: 10,
        factors: ['533003', '533006', '533078', '533054'],
        personalityMultiplier: {},
        connectionDecayRatio: 0,
        mode: 'standard',
      },
      skillLevels: {},
    },
    teammate2: {
      heroId: '101014', // 兰香子
      level: 100,
      rank: 12,
      starGiftNodes: 60,
      affinityLevel: 10,
      constellation: 2,
      soul: {
        soulId: '10083', // 一梦千约
        level: 100,
        stage: 5,
        activePassive: true,
      },
      equips: {
        1: { equipId: '1468811', quality: 5, enhanceLevel: 15, star: 6 }, // 霜雪万年
        2: { equipId: '1466711', quality: 5, enhanceLevel: 15, star: 6 }, // 复奏之章 4件套
        3: { equipId: '1466811', quality: 5, enhanceLevel: 15, star: 6 },
        4: { equipId: '1467011', quality: 5, enhanceLevel: 15, star: 6 },
        5: { equipId: '1467211', quality: 5, enhanceLevel: 15, star: 6 },
      },
      pet: {
        petId: '500364', // 阿玛尔蒂亚 (生命转化水/光增伤)
        level: 100,
        pulseNodes: 20,
        potentials: {
          hp: 8,
          atk: 8,
          def: 8,
          breakValue: 8,
          critRate: 8,
          overdrive: 8,
        },
        bondLevel: 10,
        factors: ['533063', '533066', '533087', '533069'],
        personalityMultiplier: {},
        connectionDecayRatio: 0,
        mode: 'standard',
      },
      skillLevels: {},
    },
    checkedBuffs: [
      { id: 'hb-109002-t1', enabled: true, sourceRole: 'mainDps' },
      { id: 'hb-109002-c2', enabled: true, sourceRole: 'mainDps' },
      { id: 'set-9', enabled: true, stacks: 10, sourceRole: 'mainDps' },
      { id: 'soul-10071', enabled: true, sourceRole: 'mainDps' },
      { id: 'hb-108002-na-def', enabled: true, sourceRole: 'teammate1' },
      { id: 'hb-108002-q', enabled: true, sourceRole: 'teammate1' },
      { id: 'hb-108002-c1', enabled: true, sourceRole: 'teammate1' },
      { id: 'hb-108002-c6', enabled: true, sourceRole: 'teammate1' },
      { id: 'conv-hero-luluka-skill-critrate', enabled: true, sourceRole: 'teammate1' },
      { id: 'conv-hero-luluka-passive-critdmg-g6', enabled: true, sourceRole: 'teammate1' },
      { id: 'conv-pet-500558-50055801-8', enabled: true, sourceRole: 'teammate1' },
      { id: 'set-15', enabled: true, sourceRole: 'teammate1' },
      { id: 'soul-10032', enabled: true, sourceRole: 'teammate1' },
      { id: 'hb-101014-q', enabled: true, sourceRole: 'teammate2' },
      { id: 'hb-101014-c2', enabled: true, sourceRole: 'teammate2' },
      { id: 'conv-hero-lanxiangzi-passive-base', enabled: true, stacks: 3, sourceRole: 'teammate2' },
      { id: 'conv-pet-500364-50036401-57-水', enabled: true, sourceRole: 'teammate2' },
      { id: 'conv-pet-500364-50036401-59-光', enabled: true, sourceRole: 'teammate2' },
      { id: 'set-16', enabled: true, sourceRole: 'teammate2' },
      { id: 'soul-10083', enabled: true, sourceRole: 'teammate2' },
    ],
    tuning: {
      marks: { 光: 3, 水: 2 },
      overdriveActive: {
        光: { active: true, stacks: 5 },
      },
    },
    customBuffs: [],
    bugMode: 'live',
    hasShield: true,
    hasRecentHeal: true,
  };

  const enemyConfig: EnemyConfig = {
    enemyId: '310690', // 凶化雷冠牦 (暗属性 Boss)
    level: 90,
    isBroken: false,
    levelSuppressionEnabled: false,
    stageExemptsLvPressure: false,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
  };

  return {
    id: 'preset-default-xiaer',
    name: '夏儿 · 光水常规配队',
    updatedAt: now,
    teamConfig,
    enemyConfig,
    activeActor: 'hero',
    selectedSkillId: '10900201',
    selectedSegmentId: null,
    skillOverrides: {
      '10900201': { xiaerHeavy2Tier: 'ge2Marks_with8sTag' },
    },
    comboEntries: createDefaultComboForHero('109002'),
  };
}

function validateHeroBuild(raw: unknown, label: string): string | null {
  if (!raw || typeof raw !== 'object') {
    return `${label} 配置必须是对象`;
  }
  const h = raw as Record<string, unknown>;
  if (typeof h.heroId !== 'string' || !getHero(h.heroId)) {
    return `${label} 角色 ID 无效或不存在: ${String(h.heroId ?? '')}`;
  }
  if (typeof h.level !== 'number' || !Number.isFinite(h.level) || h.level < 1 || h.level > 100) {
    return `${label} 角色等级必须在 1~100 之间`;
  }
  if (typeof h.rank !== 'number' || !Number.isFinite(h.rank) || h.rank < 0 || h.rank > 12) {
    return `${label} 临阶必须在 0~12 之间`;
  }
  if (
    typeof h.affinityLevel !== 'number' ||
    !Number.isFinite(h.affinityLevel) ||
    h.affinityLevel < 1 ||
    h.affinityLevel > 10
  ) {
    return `${label} 好感度必须在 1~10 之间`;
  }
  if (
    typeof h.constellation !== 'number' ||
    !Number.isFinite(h.constellation) ||
    h.constellation < 0 ||
    h.constellation > 6
  ) {
    return `${label} 定弦阶数必须在 0~6 之间`;
  }

  if (h.soul !== null && h.soul !== undefined) {
    if (typeof h.soul !== 'object') return `${label} 灵子配置格式无效`;
    const s = h.soul as Record<string, unknown>;
    if (typeof s.soulId !== 'string' || !getSoul(s.soulId)) {
      return `${label} 灵子 ID 不存在: ${String(s.soulId ?? '')}`;
    }
    if (typeof s.level !== 'number' || s.level < 1 || s.level > 100) {
      return `${label} 灵子等级必须在 1~100 之间`;
    }
    if (typeof s.stage !== 'number' || s.stage < 1 || s.stage > 5) {
      return `${label} 灵子阶数必须在 1~5 之间`;
    }
  }

  if (!h.equips || typeof h.equips !== 'object') {
    return `${label} 缺少装备映射 equips`;
  }
  for (const [slotKey, eqRaw] of Object.entries(h.equips as Record<string, unknown>)) {
    if (!['1', '2', '3', '4', '5'].includes(slotKey)) {
      return `${label} 存在无效装备槽位: ${slotKey}`;
    }
    if (!eqRaw) continue;
    if (typeof eqRaw !== 'object') return `${label} 槽位 ${slotKey} 装备数据无效`;
    const eq = eqRaw as Record<string, unknown>;
    if (typeof eq.equipId !== 'string' || !getEquip(eq.equipId)) {
      return `${label} 槽位 ${slotKey} 装备 ID 不存在: ${String(eq.equipId ?? '')}`;
    }
    if (typeof eq.quality !== 'number' || eq.quality < 1 || eq.quality > 5) {
      return `${label} 槽位 ${slotKey} 装备品级必须在 1~5 之间`;
    }
    if (typeof eq.enhanceLevel !== 'number' || eq.enhanceLevel < 0 || eq.enhanceLevel > 15) {
      return `${label} 槽位 ${slotKey} 强化等级必须在 0~15 之间`;
    }
  }

  if (h.pet !== null && h.pet !== undefined) {
    if (typeof h.pet !== 'object') return `${label} 奇波配置格式无效`;
    const p = h.pet as Record<string, unknown>;
    if (typeof p.petId !== 'string' || !getPet(p.petId)) {
      return `${label} 奇波 ID 不存在: ${String(p.petId ?? '')}`;
    }
    if (typeof p.level !== 'number' || p.level < 1 || p.level > 100) {
      return `${label} 奇波等级必须在 1~100 之间`;
    }
    if (typeof p.pulseNodes !== 'number' || p.pulseNodes < 0 || p.pulseNodes > 20) {
      return `${label} 奇波源脉节点必须在 0~20 之间`;
    }
    if (typeof p.bondLevel !== 'number' || p.bondLevel < 0 || p.bondLevel > 10) {
      return `${label} 奇波牵绊等级必须在 0~10 之间`;
    }
    if (Array.isArray(p.factors)) {
      if (p.factors.length > 8) return `${label} 奇波因子最多 8 个`;
      for (const fid of p.factors) {
        if (typeof fid !== 'string' || !getPetFactor(fid)) {
          return `${label} 奇波因子 ID 不存在: ${String(fid)}`;
        }
      }
    }
  }

  return null;
}

function validateImportedPresetObject(raw: unknown): { ok: true; preset: TeamPreset } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: '导入内容必须是有效的 JSON 对象' };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== undefined && obj.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, error: `不支持的方案架构版本: ${String(obj.schemaVersion)}` };
  }

  const candidate = (obj.preset && typeof obj.preset === 'object' ? obj.preset : obj) as Record<string, unknown>;
  const team = candidate.teamConfig as Record<string, unknown> | undefined;
  const enemy = candidate.enemyConfig as Record<string, unknown> | undefined;

  if (!team || typeof team !== 'object') {
    return { ok: false, error: '缺少有效的 teamConfig 配队配置对象' };
  }
  if (!enemy || typeof enemy !== 'object') {
    return { ok: false, error: '缺少有效的 enemyConfig 敌人环境对象' };
  }

  const mainErr = validateHeroBuild(team.mainDps, '主 C');
  if (mainErr) return { ok: false, error: mainErr };

  if (team.teammate1 !== null && team.teammate1 !== undefined) {
    const t1Err = validateHeroBuild(team.teammate1, '队友 1');
    if (t1Err) return { ok: false, error: t1Err };
  }
  if (team.teammate2 !== null && team.teammate2 !== undefined) {
    const t2Err = validateHeroBuild(team.teammate2, '队友 2');
    if (t2Err) return { ok: false, error: t2Err };
  }

  if (team.bugMode !== 'live' && team.bugMode !== 'fixed') {
    return { ok: false, error: 'bugMode 必须为 "live" 或 "fixed"' };
  }
  if (!Array.isArray(team.checkedBuffs)) {
    return { ok: false, error: 'checkedBuffs 必须是数组' };
  }
  if (!Array.isArray(team.customBuffs)) {
    return { ok: false, error: 'customBuffs 必须是数组' };
  }
  if (!team.tuning || typeof team.tuning !== 'object') {
    return { ok: false, error: '缺少 tuning 调谐印记/超限配置' };
  }

  if (enemy.enemyId !== null && enemy.enemyId !== undefined) {
    if (typeof enemy.enemyId !== 'string' || !getEnemy(enemy.enemyId)) {
      return { ok: false, error: `敌人 ID 不存在: ${String(enemy.enemyId)}` };
    }
  }
  if (typeof enemy.level !== 'number' || !Number.isFinite(enemy.level) || enemy.level < 1 || enemy.level > 110) {
    return { ok: false, error: '敌人等级必须在 1~110 之间' };
  }
  if (typeof enemy.partMultiplier !== 'number' || enemy.partMultiplier <= 0 || enemy.partMultiplier > 10) {
    return { ok: false, error: '部位倍率必须在 (0, 10] 之间' };
  }
  if (
    typeof enemy.worldConflictModifier !== 'number' ||
    enemy.worldConflictModifier <= 0 ||
    enemy.worldConflictModifier > 2
  ) {
    return { ok: false, error: '大世界冲突修正系数必须在 (0, 2] 之间' };
  }

  const importedName =
    typeof candidate.name === 'string' && candidate.name.trim().length > 0
      ? candidate.name.trim()
      : `${getHero(String((team.mainDps as Record<string, unknown>).heroId))?.name ?? '导入'} 配队`;

  const mainHero = getHero(String((team.mainDps as Record<string, unknown>).heroId))!;
  const activeSkills = mainHero.skills.filter((s) => !s.id.endsWith('61') && !s.id.endsWith('62'));
  const rawSelectedSkillId = typeof candidate.selectedSkillId === 'string' ? candidate.selectedSkillId : '';
  const validSelectedSkillId =
    activeSkills.some((s) => s.id === rawSelectedSkillId) || rawSelectedSkillId === ''
      ? rawSelectedSkillId || (activeSkills[0]?.id ?? '')
      : (activeSkills[0]?.id ?? '');

  const normalizedTeam = cloneDeep(team as unknown as TeamConfig);
  normalizedTeam.checkedBuffs = pruneStaleCheckedBuffsForTeam(normalizedTeam);
  const rawComboEntries = Array.isArray(candidate.comboEntries)
    ? cloneDeep(candidate.comboEntries as ComboEntry[])
    : createDefaultComboForHero(mainHero.id);

  const normalized: TeamPreset = {
    id: generateId('preset'),
    name: importedName,
    updatedAt: new Date().toISOString(),
    teamConfig: normalizedTeam,
    enemyConfig: cloneDeep(enemy as unknown as EnemyConfig),
    activeActor: candidate.activeActor === 'pet' && (team.mainDps as HeroBuildConfig).pet ? 'pet' : 'hero',
    selectedSkillId: validSelectedSkillId,
    selectedSegmentId: typeof candidate.selectedSegmentId === 'string' ? candidate.selectedSegmentId : null,
    skillOverrides:
      candidate.skillOverrides && typeof candidate.skillOverrides === 'object'
        ? cloneDeep(candidate.skillOverrides as Record<string, SkillOverrideInput>)
        : {},
    comboEntries: reconcileComboEntriesForHero(rawComboEntries, normalizedTeam.mainDps),
  };

  return { ok: true, preset: normalized };
}

function syncDocumentTheme(dark: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', dark);
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', dark ? 'dark' : 'light');
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, dark ? 'dark' : 'light');
  } catch {
    // ignore storage quota errors
  }
}

function loadInitialState(): PersistedStorageState {
  const starter = createDefaultStarterPreset();
  let defaultDark = true;
  if (typeof window !== 'undefined') {
    try {
      const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
      if (savedTheme === 'light') defaultDark = false;
      else if (savedTheme === 'dark') defaultDark = true;
    } catch {
      // ignore
    }
  }

  if (typeof localStorage === 'undefined') {
    return {
      schemaVersion: SCHEMA_VERSION,
      activePresetId: starter.id,
      presets: [starter],
      isDark: defaultDark,
      compareSlotA: null,
      compareSlotB: null,
    };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        schemaVersion: SCHEMA_VERSION,
        activePresetId: starter.id,
        presets: [starter],
        isDark: defaultDark,
        compareSlotA: null,
        compareSlotB: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedStorageState>;
    if (
      parsed.schemaVersion !== SCHEMA_VERSION ||
      !Array.isArray(parsed.presets) ||
      parsed.presets.length === 0
    ) {
      return {
        schemaVersion: SCHEMA_VERSION,
        activePresetId: starter.id,
        presets: [starter],
        isDark: defaultDark,
        compareSlotA: null,
        compareSlotB: null,
      };
    }
    const validPresets = parsed.presets
      .filter((p) => {
        if (!p || typeof p !== 'object' || !p.teamConfig?.mainDps?.heroId) return false;
        return Boolean(getHero(p.teamConfig.mainDps.heroId));
      })
      .map((p) => {
        const sanitizedTeam = cloneDeep(p.teamConfig);
        if (Array.isArray(sanitizedTeam.checkedBuffs)) {
          sanitizedTeam.checkedBuffs = pruneStaleCheckedBuffsForTeam(sanitizedTeam);
        }
        return {
          ...p,
          teamConfig: sanitizedTeam,
          comboEntries: Array.isArray(p.comboEntries)
            ? reconcileComboEntriesForHero(p.comboEntries, sanitizedTeam.mainDps)
            : createDefaultComboForHero(sanitizedTeam.mainDps.heroId),
        };
      });
    if (validPresets.length === 0) {
      validPresets.push(starter);
    }
    const activeId = validPresets.some((p) => p.id === parsed.activePresetId)
      ? (parsed.activePresetId as string)
      : validPresets[0].id;
    return {
      schemaVersion: SCHEMA_VERSION,
      activePresetId: activeId,
      presets: validPresets,
      isDark: typeof parsed.isDark === 'boolean' ? parsed.isDark : defaultDark,
      compareSlotA: parsed.compareSlotA ?? null,
      compareSlotB: parsed.compareSlotB ?? null,
    };
  } catch {
    return {
      schemaVersion: SCHEMA_VERSION,
      activePresetId: starter.id,
      presets: [starter],
      isDark: defaultDark,
      compareSlotA: null,
      compareSlotB: null,
    };
  }
}

export const usePresetStore = defineStore('preset', () => {
  const initial = loadInitialState();

  const presets = ref<TeamPreset[]>(initial.presets);
  const activePresetId = ref<string>(initial.activePresetId);
  const isDark = ref<boolean>(initial.isDark);
  const compareDrawerOpen = ref<boolean>(false);
  const compareSlotA = ref<CompareSnapshot | null>(initial.compareSlotA);
  const compareSlotB = ref<CompareSnapshot | null>(initial.compareSlotB);

  syncDocumentTheme(isDark.value);

  const activePreset = computed<TeamPreset>(() => {
    return presets.value.find((p) => p.id === activePresetId.value) ?? presets.value[0];
  });

  function persist(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: PersistedStorageState = {
        schemaVersion: SCHEMA_VERSION,
        activePresetId: activePresetId.value,
        presets: presets.value,
        isDark: isDark.value,
        compareSlotA: compareSlotA.value,
        compareSlotB: compareSlotB.value,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }

  function setTheme(dark: boolean): void {
    isDark.value = dark;
    syncDocumentTheme(dark);
    persist();
  }

  function toggleTheme(): void {
    setTheme(!isDark.value);
  }

  function createPreset(name?: string): TeamPreset {
    const base = createDefaultStarterPreset();
    const id = generateId('preset');
    const title = name?.trim() || `新配队方案 ${presets.value.length + 1}`;
    const created: TeamPreset = {
      ...base,
      id,
      name: title,
      updatedAt: new Date().toISOString(),
    };
    presets.value.push(created);
    activePresetId.value = created.id;
    persist();
    return created;
  }

  function duplicateActivePreset(newName?: string): TeamPreset {
    const src = cloneDeep(activePreset.value);
    const id = generateId('preset');
    const duplicated: TeamPreset = {
      ...src,
      id,
      name: newName?.trim() || `${src.name} (副本)`,
      updatedAt: new Date().toISOString(),
    };
    presets.value.push(duplicated);
    activePresetId.value = duplicated.id;
    persist();
    return duplicated;
  }

  function renamePreset(id: string, name: string): boolean {
    const trimmed = name.trim();
    if (!trimmed) return false;
    const target = presets.value.find((p) => p.id === id);
    if (!target) return false;
    target.name = trimmed;
    target.updatedAt = new Date().toISOString();
    persist();
    return true;
  }

  function deletePreset(id: string): boolean {
    if (presets.value.length <= 1) return false;
    const idx = presets.value.findIndex((p) => p.id === id);
    if (idx === -1) return false;
    presets.value.splice(idx, 1);
    if (activePresetId.value === id) {
      activePresetId.value = presets.value[Math.max(0, idx - 1)].id;
    }
    persist();
    return true;
  }

  function switchPreset(id: string): boolean {
    if (!presets.value.some((p) => p.id === id)) return false;
    activePresetId.value = id;
    persist();
    return true;
  }

  function updateActivePreset(patch: Partial<Omit<TeamPreset, 'id'>>): void {
    const idx = presets.value.findIndex((p) => p.id === activePresetId.value);
    if (idx === -1) return;
    presets.value[idx] = {
      ...presets.value[idx],
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    persist();
  }

  function exportPresetJson(id?: string): string {
    const target = (id ? presets.value.find((p) => p.id === id) : activePreset.value) ?? activePreset.value;
    return JSON.stringify(
      {
        format: 'promilia-calc-preset',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        preset: target,
      },
      null,
      2,
    );
  }

  function importPresetJson(rawText: string): { ok: true; preset: TeamPreset } | { ok: false; error: string } {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { ok: false, error: 'JSON 解析失败：请检查括号、引号或逗号格式是否正确' };
    }
    const result = validateImportedPresetObject(parsed);
    if (!result.ok) {
      return result;
    }
    presets.value.push(result.preset);
    activePresetId.value = result.preset.id;
    persist();
    return result;
  }

  function setCompareSlot(slot: 'A' | 'B', snapshot: CompareSnapshot): void {
    if (slot === 'A') {
      compareSlotA.value = cloneDeep(snapshot);
    } else {
      compareSlotB.value = cloneDeep(snapshot);
    }
    persist();
  }

  function clearCompareSlot(slot: 'A' | 'B'): void {
    if (slot === 'A') compareSlotA.value = null;
    else compareSlotB.value = null;
    persist();
  }

  function swapCompareSlots(): void {
    const tmp = compareSlotA.value;
    compareSlotA.value = compareSlotB.value;
    compareSlotB.value = tmp;
    persist();
  }

  function resetStarterPreset(): void {
    const starter = createDefaultStarterPreset();
    starter.id = generateId('preset');
    presets.value.push(starter);
    activePresetId.value = starter.id;
    persist();
  }

  return {
    presets,
    activePresetId,
    activePreset,
    isDark,
    compareDrawerOpen,
    compareSlotA,
    compareSlotB,
    setTheme,
    toggleTheme,
    createPreset,
    duplicateActivePreset,
    renamePreset,
    deletePreset,
    switchPreset,
    updateActivePreset,
    exportPresetJson,
    importPresetJson,
    setCompareSlot,
    clearCompareSlot,
    swapCompareSlots,
    resetStarterPreset,
    // Re-export helpers for convenience
    resolveHeroConversions: resolveHeroConversionDefsForHero,
    resolvePetConversions: resolvePetConversionDefsForPet,
  };
});

export type { BugMode };
