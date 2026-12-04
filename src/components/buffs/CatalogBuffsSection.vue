<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NButton,
  NCheckbox,
  NEmpty,
  NInput,
  NInputNumber,
  NSelect,
  NSlider,
  NSwitch,
  NTag,
} from 'naive-ui';
import {
  getAffix,
  getAttribute,
  getEquipSet,
  getHero,
  getOverrides,
  getPet,
  getSoul,
  getSoulPassiveLevel,
  type HeroBuffBaseMultBonus,
  type HeroBuffSubEffect,
} from '@/data/loader';
import {
  computeHeroEquipAndSetStage2,
  resolveHeroConversionDefsForHero,
  type CheckedBuffConfig,
  type ElementName,
  type HeroBuildConfig,
  type TeamConfig,
  type TeamMemberRole,
  type TeamResolutionResult,
} from '@/engine';

const props = defineProps<{
  teamConfig: TeamConfig;
  teamResolution: TeamResolutionResult;
}>();

const emit = defineEmits<{
  toggleBuff: [payload: {
    id: string;
    enabled: boolean;
    sourceRole?: TeamMemberRole;
    stacks?: number;
    level?: number;
    targetRole?: TeamMemberRole;
    selectedElement?: ElementName | null;
    alsoDisableIds?: string[];
    clearConditionalKey?: string;
  }];
  updateTeamFlags: [payload: { hasShield?: boolean; hasRecentHeal?: boolean }];
}>();

interface CatalogHeroBuffDef {
  id: string;
  sourceType: string;
  sourceId?: string;
  name: string;
  scope: string;
  attrId?: string;
  attrIds?: string[];
  values?: Record<string, number>;
  injectMode?: string;
  value?: number;
  valuePerStack?: number;
  maxStacks?: number;
  c1MaxStacks?: number;
  c2UpgradeValuePerStack?: number;
  c4MaxStacks?: number;
  c4ExtraEffectsPerStack?: HeroBuffSubEffect[];
  effects?: HeroBuffSubEffect[];
  baseMultBonus?: HeroBuffBaseMultBonus;
  baseMultFactorHeavy2?: number;
  lv1Value?: number;
  lv11Value?: number;
  c1UpgradeValue?: number;
  c4UpgradeValue?: number;
  c6UpgradeValue?: number;
  brokenExtraValue?: number;
  grade?: number;
  durationSeconds?: number;
  note?: string;
  condition?: string;
  requiresShield?: boolean;
  mutuallyExclusiveGroup?: string;
  selectableElements?: ElementName[];
  conversionIds?: string[];
  requiredDamageTags?: string[];
  requiredAllTags?: string[];
  actionTags?: string[];
  verificationStatus?: string;
}

interface CatalogHeroEntry {
  heroId: string;
  heroName: string;
  element: string;
  profession: string;
  buffs: CatalogHeroBuffDef[];
}

interface CatalogSetEntry {
  setId: string;
  setName: string;
  twoPiece?: { description?: string };
  fourPiece?: {
    effectId?: string;
    description?: string;
    structured?: {
      scope?: string;
      attrId?: string;
      attrIds?: string[];
      value?: number;
      valuePerStack?: number;
      maxStacks?: number;
      requiredDamageTags?: string[];
      effects?: Array<Record<string, unknown>>;
    };
  };
  verificationStatus?: string;
}

interface CatalogSoulEntry {
  soulId: string;
  soulName: string;
  professionName?: string;
  passiveEntryId: string;
  isTeamSupportPassive: boolean;
  passiveLevels: Array<{ level: number; description: string; conditional: boolean }>;
}

interface CatalogPetNotableAura {
  petId: string;
  petName: string;
  sourceId: string;
  sourceType: string;
  name: string;
  scope: string;
  attrId: string;
  injectMode: 'pct' | 'fixedAdd';
  value?: number;
  valuePerStack?: number;
  cap?: number;
  durationSeconds?: number;
  requiredDamageTags?: string[];
  verificationStatus?: string;
}

interface CatalogCombatFactor {
  factorId: string;
  name: string;
  rarity: number;
  description: string;
  verificationStatus?: string;
}

interface CatalogFoodFamily {
  familyName: string;
  category: string;
  rarityLabel: string;
  representativeEffect: string;
  variants: Array<{ foodId: string; title: string; summary: string }>;
  verificationStatus?: string;
}

const ROLE_LABELS: Record<TeamMemberRole, string> = {
  mainDps: '主C',
  teammate1: '队友1',
  teammate2: '队友2',
};

const SCOPE_LABELS: Record<string, string> = {
  allAllies: '全队',
  self: '自身',
  mainControl: '当前主控',
  fieldAllies: '场上角色+奇波',
  enemy: '敌人',
  shieldHolder: '持盾角色',
  healedAllies: '受治疗角色',
  buffHolder: '指定友方',
  partner: '自身奇波',
};

const CONDITIONAL_AFFIX_MAX_STACKS: Record<string, { maxStacks: number; minLv?: number }> = {
  '1001': { maxStacks: 10, minLv: 10 },
  '1003': { maxStacks: 4, minLv: 10 },
  '1007': { maxStacks: 1, minLv: 10 },
  '1020': { maxStacks: 3 },
  '1022': { maxStacks: 1 },
  '1023': { maxStacks: 1 },
  '1024': { maxStacks: 4 },
  '1025': { maxStacks: 5 },
};

const showFullCatalog = ref(false);
const catalogSearch = ref('');
const selectedFoodIdToAdd = ref<string | null>(null);

const buffCatalog = computed(() => {
  const bc = getOverrides().buffCatalog as {
    heroTeamBuffs?: CatalogHeroEntry[];
    equipmentSets?: CatalogSetEntry[];
    souls?: CatalogSoulEntry[];
    petAurasAndFactors?: {
      notableFlatAndTraitAuras?: CatalogPetNotableAura[];
      combatFactors?: CatalogCombatFactor[];
    };
    combatFoodTemplates?: CatalogFoodFamily[];
  };
  return bc;
});

function getRoleConfig(role: TeamMemberRole): HeroBuildConfig | null {
  if (role === 'mainDps') return props.teamConfig.mainDps;
  if (role === 'teammate1') return props.teamConfig.teammate1;
  return props.teamConfig.teammate2;
}

function findChecked(
  ids: string[],
  role?: TeamMemberRole,
): CheckedBuffConfig | undefined {
  const idSet = new Set(ids);
  if (role) {
    const exact = props.teamConfig.checkedBuffs.find(
      (b) => b.enabled && idSet.has(b.id) && b.sourceRole === role,
    );
    if (exact) return exact;
  }
  return props.teamConfig.checkedBuffs.find(
    (b) => b.enabled && idSet.has(b.id) && (!role || !b.sourceRole),
  );
}

const roleTargetOptions = computed(() => {
  const opts: Array<{ label: string; value: TeamMemberRole }> = [
    { label: `主C (${getHero(props.teamConfig.mainDps.heroId)?.name ?? '主C'})`, value: 'mainDps' },
  ];
  if (props.teamConfig.teammate1) {
    opts.push({
      label: `队友1 (${getHero(props.teamConfig.teammate1.heroId)?.name ?? '队友1'})`,
      value: 'teammate1',
    });
  }
  if (props.teamConfig.teammate2) {
    opts.push({
      label: `队友2 (${getHero(props.teamConfig.teammate2.heroId)?.name ?? '队友2'})`,
      value: 'teammate2',
    });
  }
  return opts;
});

function formatAttrIdsLabel(attrIds: readonly string[]): string {
  if (attrIds.length === 0) return '';
  if (attrIds.length > 3) {
    const allRes = attrIds.every((id) => {
      const n = Number(id);
      return Number.isFinite(n) && n >= 61 && n <= 70;
    });
    if (allRes) return '全属性抗性';
    const allDmg = attrIds.every((id) => {
      const n = Number(id);
      return Number.isFinite(n) && n >= 51 && n <= 60;
    });
    if (allDmg) return '全属性伤害';
  }
  return attrIds.map((id) => getAttribute(id)?.name ?? id).join(' / ');
}

function formatNumericDelta(val: number, isRatio: boolean): string {
  const sign = val > 0 ? '+' : '';
  return isRatio ? `${sign}${(val * 100).toFixed(1)}%` : `${sign}${Number(val.toFixed(2))}`;
}

function formatSubEffectPreview(
  ef: HeroBuffSubEffect,
  stacks: number,
  parentScope: string,
): string | null {
  const ids = ef.attrIds && ef.attrIds.length > 0 ? ef.attrIds : ef.attrId ? [ef.attrId] : [];
  if (ids.length === 0) return null;
  const label = formatAttrIdsLabel(ids);
  const isRatio = ef.injectMode === 'pct' || Boolean(getAttribute(ids[0])?.ratio);
  const val =
    typeof ef.valuePerStack === 'number'
      ? ef.valuePerStack * stacks
      : typeof ef.value === 'number'
        ? ef.value
        : 0;
  const scopePrefix =
    ef.scope && ef.scope !== parentScope ? `[${SCOPE_LABELS[ef.scope] ?? ef.scope}] ` : '';
  return `${scopePrefix}${label} ${formatNumericDelta(val, isRatio)}`;
}

function formatBaseMultBonusPreview(bonus: HeroBuffBaseMultBonus, stacks: number): string {
  const effectiveFactor =
    typeof bonus.factorPerStack === 'number'
      ? 1 + bonus.factorPerStack * stacks
      : bonus.factor;
  const pct = (effectiveFactor - 1) * 100;
  const targetHint =
    bonus.actionCategories && bonus.actionCategories.length > 0
      ? bonus.actionCategories.join('/')
      : bonus.requiredAllTags && bonus.requiredAllTags.length > 0
        ? bonus.requiredAllTags.join('+')
        : '';
  const sign = pct >= 0 ? '+' : '';
  return `${targetHint ? `${targetHint}` : ''}基础倍率 ×${effectiveFactor.toFixed(2)} (${sign}${pct.toFixed(1)}%)`;
}

function formatBuffNumericPreview(
  buff: CatalogHeroBuffDef,
  heroCfg: HeroBuildConfig,
  stacks: number,
  skillLv: number,
  selectedElement?: ElementName,
): string {
  if (buff.injectMode === 'conversion') {
    return '属性转化 (已在①区联动)';
  }

  const parts: string[] = [];

  if (Array.isArray(buff.effects) && buff.effects.length > 0) {
    for (const ef of buff.effects) {
      const txt = formatSubEffectPreview(ef, stacks, buff.scope);
      if (txt) parts.push(txt);
    }
  } else if (buff.values) {
    for (const [aId, v] of Object.entries(buff.values)) {
      const aName = getAttribute(aId)?.name ?? aId;
      const isRatio = buff.injectMode === 'pct' || Boolean(getAttribute(aId)?.ratio);
      parts.push(`${aName} ${formatNumericDelta(v, isRatio)}`);
    }
  } else {
    const ids =
      buff.attrIds && buff.attrIds.length > 0 ? buff.attrIds : buff.attrId ? [buff.attrId] : [];
    if (ids.length > 0) {
      const allRes = ids.every((id) => {
        const n = Number(id);
        return Number.isFinite(n) && n >= 61 && n <= 70;
      });
      const attrName =
        selectedElement && buff.selectableElements?.includes(selectedElement)
          ? `${selectedElement}属性${allRes ? '抗性' : '伤害'}`
          : formatAttrIdsLabel(ids);
      const isRatio = buff.injectMode === 'pct' || Boolean(getAttribute(ids[0])?.ratio);
      let val = 0;
      if (typeof buff.valuePerStack === 'number') {
        const perStack =
          typeof buff.c2UpgradeValuePerStack === 'number' && heroCfg.constellation >= 2
            ? buff.c2UpgradeValuePerStack
            : buff.valuePerStack;
        val = perStack * stacks;
      } else if (typeof buff.lv1Value === 'number' && typeof buff.lv11Value === 'number') {
        const t = Math.max(0, Math.min(11, skillLv - 1)) / 10;
        val = buff.lv1Value + (buff.lv11Value - buff.lv1Value) * t;
      } else if (typeof buff.value === 'number') {
        val = buff.value;
        if (typeof buff.c1UpgradeValue === 'number' && heroCfg.constellation >= 1) val = buff.c1UpgradeValue;
        if (typeof buff.c4UpgradeValue === 'number' && heroCfg.constellation >= 4) val = buff.c4UpgradeValue;
        if (typeof buff.c6UpgradeValue === 'number' && heroCfg.constellation >= 6) val = buff.c6UpgradeValue;
      }
      const formatted = formatNumericDelta(val, isRatio);
      parts.push(
        `${attrName} ${formatted}${buff.brokenExtraValue ? ` (破韧额外 +${(buff.brokenExtraValue * 100).toFixed(0)}%)` : ''}`,
      );
    }
  }

  if (
    heroCfg.constellation >= 4 &&
    Array.isArray(buff.c4ExtraEffectsPerStack) &&
    buff.c4ExtraEffectsPerStack.length > 0
  ) {
    for (const ef of buff.c4ExtraEffectsPerStack) {
      const txt = formatSubEffectPreview(ef, stacks, buff.scope);
      if (txt) parts.push(`4弦额外 ${txt}`);
    }
  }

  if (buff.baseMultBonus) {
    parts.push(formatBaseMultBonusPreview(buff.baseMultBonus, stacks));
  } else if (typeof buff.baseMultFactorHeavy2 === 'number') {
    parts.push(`重击2基础倍率 ×${buff.baseMultFactorHeavy2.toFixed(2)}`);
  }

  return parts.length > 0 ? parts.join(' / ') : (buff.note ?? '已激活');
}

// 1. Team Hero Catalog Buffs
const teamHeroBuffRows = computed(() => {
  const catalog = buffCatalog.value.heroTeamBuffs ?? [];
  const rows: Array<{
    key: string;
    role: TeamMemberRole;
    heroName: string;
    heroCfg: HeroBuildConfig;
    buff: CatalogHeroBuffDef;
    unlocked: boolean;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
    skillLv: number;
    hasLevelScale: boolean;
    targetRole?: TeamMemberRole;
    selectedElement?: ElementName;
    exclusiveSiblingIds: string[];
    previewText: string;
  }> = [];

  for (const role of ['mainDps', 'teammate1', 'teammate2'] as const) {
    const heroCfg = getRoleConfig(role);
    if (!heroCfg) continue;
    const entry = catalog.find((h) => h.heroId === heroCfg.heroId);
    if (!entry) continue;
    const heroData = getHero(heroCfg.heroId);
    const activeConvIdSet = new Set(
      resolveHeroConversionDefsForHero(heroCfg.heroId, heroCfg.constellation).map((c) => c.id),
    );

    for (const buff of entry.buffs) {
      const gradeReq = buff.grade ?? 0;
      const unlocked = gradeReq <= 0 || heroCfg.constellation >= gradeReq;
      const relevantConvIds = (buff.conversionIds ?? []).filter((cid) => activeConvIdSet.has(cid));
      const candidateIds = buff.injectMode === 'conversion'
        ? [buff.id, ...relevantConvIds]
        : [buff.id];
      const checked = findChecked(candidateIds, role);

      let maxStacks = buff.maxStacks ?? 1;
      if (typeof buff.c1MaxStacks === 'number' && heroCfg.constellation >= 1) {
        maxStacks = buff.c1MaxStacks;
      }
      if (typeof buff.c4MaxStacks === 'number' && heroCfg.constellation >= 4) {
        maxStacks = buff.c4MaxStacks;
      }
      const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? maxStacks));

      const defaultNodes = typeof heroCfg.starGiftNodes === 'number'
        ? heroCfg.starGiftNodes
        : heroCfg.starGiftNodes.length;
      const defaultLv =
        (buff.sourceId ? heroCfg.skillLevels?.[buff.sourceId] : undefined) ??
        (defaultNodes >= 60 ? 11 : 1);
      const skillLv = checked?.level ?? defaultLv;

      const exclusiveSiblingIds = buff.mutuallyExclusiveGroup
        ? entry.buffs
            .filter(
              (other) =>
                other.id !== buff.id &&
                other.mutuallyExclusiveGroup === buff.mutuallyExclusiveGroup,
            )
            .map((other) => other.id)
        : [];

      const selectedElement =
        checked?.selectedElement && buff.selectableElements?.includes(checked.selectedElement)
          ? checked.selectedElement
          : undefined;

      rows.push({
        key: `${role}:${buff.id}`,
        role,
        heroName: heroData?.name ?? entry.heroName,
        heroCfg,
        buff,
        unlocked,
        enabled: Boolean(checked) && unlocked,
        stacks,
        maxStacks,
        skillLv,
        hasLevelScale: typeof buff.lv1Value === 'number' && typeof buff.lv11Value === 'number',
        targetRole: checked?.targetRole,
        selectedElement,
        exclusiveSiblingIds,
        previewText: formatBuffNumericPreview(buff, heroCfg, stacks, skillLv, selectedElement),
      });
    }
  }
  return rows;
});

// 2. Equip Sets (4pc) & Affixes
const equipBuffRows = computed(() => {
  const setCatalog = buffCatalog.value.equipmentSets ?? [];
  const sets: Array<{
    key: string;
    role: TeamMemberRole;
    heroName: string;
    setId: string;
    setName: string;
    description: string;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
    verified: boolean;
  }> = [];
  const affixes: Array<{
    key: string;
    role: TeamMemberRole;
    heroName: string;
    affixId: string;
    affixName: string;
    level: number;
    description: string;
    alwaysOn: boolean;
    lockedBelowLv10: boolean;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
  }> = [];

  for (const role of ['mainDps', 'teammate1', 'teammate2'] as const) {
    const heroCfg = getRoleConfig(role);
    if (!heroCfg) continue;
    const heroName = getHero(heroCfg.heroId)?.name ?? ROLE_LABELS[role];
    const summary = role === 'mainDps'
      ? {
          setCounts: props.teamResolution.mainDpsSetCounts,
          affixLevels: props.teamResolution.mainDpsAffixLevels,
        }
      : computeHeroEquipAndSetStage2(heroCfg);

    for (const [setId, count] of Object.entries(summary.setCounts)) {
      if (count < 4) continue;
      const setMeta = setCatalog.find((s) => s.setId === setId);
      const setData = getEquipSet(setId);
      const structured = setMeta?.fourPiece?.structured;
      const maxStacks = structured?.maxStacks ?? 1;
      const checked = findChecked([setId, `set-${setId}`, `set-4pc-${setId}`], role);
      const condStack = props.teamConfig.conditionalStacks?.[setId];
      const enabled = Boolean(checked) || condStack !== undefined;
      const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? condStack ?? maxStacks));

      sets.push({
        key: `${role}:set:${setId}`,
        role,
        heroName,
        setId,
        setName: setMeta?.setName ?? setData?.name ?? `套装 ${setId}`,
        description: setMeta?.fourPiece?.description ?? '',
        enabled,
        stacks,
        maxStacks,
        verified: setMeta?.verificationStatus !== 'pending',
      });
    }

    for (const [affixId, rawLv] of Object.entries(summary.affixLevels)) {
      if (rawLv <= 0) continue;
      const affix = getAffix(affixId);
      if (!affix) continue;
      const lv = Math.min(affix.maxLevel, rawLv);
      const lvData = affix.levels.find((l) => l.level === lv) ?? affix.levels[lv - 1];
      const isPermanentAction = affixId === '1014' || affixId === '1015';
      const condSpec = CONDITIONAL_AFFIX_MAX_STACKS[affixId];
      if (!isPermanentAction && !condSpec) continue;

      const checked = findChecked([`affix-${affixId}`, affixId], role);
      const condStack = props.teamConfig.conditionalStacks?.[`affix-${affixId}`] ?? props.teamConfig.conditionalStacks?.[affixId];
      const lockedBelowLv10 = Boolean(condSpec?.minLv && lv < condSpec.minLv);
      const maxStacks = condSpec?.maxStacks ?? 1;
      const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? condStack ?? maxStacks));

      affixes.push({
        key: `${role}:affix:${affixId}`,
        role,
        heroName,
        affixId,
        affixName: affix.name,
        level: lv,
        description: lvData?.description ?? '',
        alwaysOn: isPermanentAction,
        lockedBelowLv10,
        enabled: isPermanentAction || (!lockedBelowLv10 && (Boolean(checked) || condStack !== undefined)),
        stacks,
        maxStacks,
      });
    }
  }

  return { sets, affixes };
});

// 3. Active Team Soul Passives
const teamSoulRows = computed(() => {
  const catalogSouls = buffCatalog.value.souls ?? [];
  const rows: Array<{
    key: string;
    role: TeamMemberRole;
    heroName: string;
    soulId: string;
    gradeId: string;
    soulName: string;
    stage: number;
    description: string;
    alwaysOn: boolean;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
  }> = [];

  for (const role of ['mainDps', 'teammate1', 'teammate2'] as const) {
    const heroCfg = getRoleConfig(role);
    if (!heroCfg?.soul || heroCfg.soul.activePassive === false) continue;
    const hero = getHero(heroCfg.heroId);
    const soul = getSoul(heroCfg.soul.soulId);
    if (!hero || !soul) continue;
    if (soul.professionId !== '0' && soul.professionId !== '' && hero.professionId !== soul.professionId) {
      continue;
    }

    const gradeIdx = Math.max(0, Math.min(soul.grades.length - 1, Math.trunc(heroCfg.soul.stage) - 1));
    const gradeObj = soul.grades[gradeIdx];
    if (!gradeObj) continue;
    const passiveLv = getSoulPassiveLevel(gradeObj.id, gradeObj.level);
    if (!passiveLv) continue;

    const desc = passiveLv.description;
    const soulMeta = catalogSouls.find((s) => s.soulId === soul.id);
    const alwaysOn =
      !soulMeta?.isTeamSupportPassive &&
      !desc.includes('持续') &&
      !desc.includes('时，') &&
      !desc.includes('后，') &&
      !desc.includes('拥有') &&
      !desc.includes('获得');

    const stackMatch = desc.match(/(?:可|至多)叠加(\d+)层/);
    const maxStacks = stackMatch ? Number(stackMatch[1]) : 1;
    const checked = findChecked([`soul-${soul.id}`, soul.id, gradeObj.id], role);
    const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? maxStacks));

    rows.push({
      key: `${role}:soul:${soul.id}`,
      role,
      heroName: hero.name,
      soulId: soul.id,
      gradeId: gradeObj.id,
      soulName: soul.name,
      stage: heroCfg.soul.stage,
      description: desc,
      alwaysOn,
      enabled: alwaysOn || Boolean(checked),
      stacks,
      maxStacks,
    });
  }
  return rows;
});

// 4. Pet Auras & Combat Factors
const teamPetAuraRows = computed(() => {
  const notable = buffCatalog.value.petAurasAndFactors?.notableFlatAndTraitAuras ?? [];
  const combatFactors = buffCatalog.value.petAurasAndFactors?.combatFactors ?? [];

  const auras: Array<{
    key: string;
    role: TeamMemberRole;
    ownerName: string;
    aura: CatalogPetNotableAura;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
    previewText: string;
  }> = [];

  const factors: Array<{
    key: string;
    role: TeamMemberRole;
    ownerName: string;
    factor: CatalogCombatFactor;
    alwaysOn: boolean;
    enabled: boolean;
    stacks: number;
    maxStacks: number;
  }> = [];

  for (const role of ['mainDps', 'teammate1', 'teammate2'] as const) {
    const heroCfg = getRoleConfig(role);
    const petCfg = heroCfg?.pet;
    if (!heroCfg || !petCfg) continue;
    const petName = getPet(petCfg.petId)?.name ?? petCfg.petId;

    for (const aura of notable) {
      if (aura.petId !== petCfg.petId) continue;
      const checked = findChecked([aura.sourceId, `${aura.petId}:${aura.sourceId}`], role);
      const maxStacks = aura.valuePerStack && aura.cap
        ? Math.max(1, Math.round(aura.cap / aura.valuePerStack))
        : 1;
      const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? maxStacks));
      const val = aura.valuePerStack !== undefined
        ? Math.min(aura.cap ?? Infinity, aura.valuePerStack * stacks)
        : (aura.value ?? 0);
      const aName = getAttribute(aura.attrId)?.name ?? aura.attrId;
      const isPct = aura.injectMode === 'pct' || Boolean(getAttribute(aura.attrId)?.ratio);

      auras.push({
        key: `${role}:aura:${aura.sourceId}`,
        role,
        ownerName: `${petName}(${ROLE_LABELS[role]})`,
        aura,
        enabled: Boolean(checked),
        stacks,
        maxStacks,
        previewText: `${aName} ${val > 0 ? '+' : ''}${isPct ? `${(val * 100).toFixed(1)}%` : val}`,
      });
    }

    for (const factorId of petCfg.factors) {
      const cf = combatFactors.find((f) => f.factorId === factorId);
      if (!cf) continue;
      const alwaysOn =
        !cf.description.includes('时，') &&
        !cf.description.includes('后，') &&
        !cf.description.includes('概率');
      const stackMatch = cf.description.match(/至多可叠加(\d+)层/);
      const maxStacks = stackMatch ? Number(stackMatch[1]) : 1;
      const checked = findChecked([factorId], role);
      const stacks = Math.max(0, Math.min(maxStacks, checked?.stacks ?? maxStacks));

      factors.push({
        key: `${role}:factor:${factorId}`,
        role,
        ownerName: `${petName}(${ROLE_LABELS[role]})`,
        factor: cf,
        alwaysOn,
        enabled: alwaysOn || Boolean(checked),
        stacks,
        maxStacks,
      });
    }
  }
  return { auras, factors };
});

// 5. Combat Food Selector
const allFoodVariants = computed(() => {
  const families = buffCatalog.value.combatFoodTemplates ?? [];
  const items: Array<{
    foodId: string;
    title: string;
    familyName: string;
    category: string;
    rarityLabel: string;
    summary: string;
  }> = [];
  for (const fam of families) {
    for (const v of fam.variants) {
      items.push({
        foodId: v.foodId,
        title: v.title,
        familyName: fam.familyName,
        category: fam.category,
        rarityLabel: fam.rarityLabel,
        summary: v.summary,
      });
    }
  }
  return items;
});

const activeFoods = computed(() => {
  return allFoodVariants.value.filter((f) =>
    props.teamConfig.checkedBuffs.some(
      (b) => b.enabled && (b.id === f.foodId || b.id === `food-${f.foodId}`),
    ),
  );
});

const foodSelectOptions = computed(() => {
  return allFoodVariants.value
    .filter((f) => f.category === '战斗')
    .map((f) => ({
      label: `[${f.rarityLabel}] ${f.title} — ${f.summary}`,
      value: f.foodId,
    }));
});

function handleAddFood(foodId: string | null) {
  if (!foodId) return;
  emit('toggleBuff', {
    id: `food-${foodId}`,
    enabled: true,
  });
  selectedFoodIdToAdd.value = null;
}

function handleRemoveFood(foodId: string) {
  emit('toggleBuff', {
    id: `food-${foodId}`,
    enabled: false,
    alsoDisableIds: [foodId],
  });
}

const fullCatalogFiltered = computed(() => {
  const q = catalogSearch.value.trim().toLowerCase();
  const heroes = (buffCatalog.value.heroTeamBuffs ?? [])
    .filter((h) => !q || h.heroName.toLowerCase().includes(q) || h.buffs.some((b) => b.name.toLowerCase().includes(q)));
  const sets = (buffCatalog.value.equipmentSets ?? [])
    .filter((s) => !q || s.setName.toLowerCase().includes(q) || (s.fourPiece?.description ?? '').toLowerCase().includes(q));
  const souls = (buffCatalog.value.souls ?? [])
    .filter((s) => s.isTeamSupportPassive)
    .filter((s) => !q || s.soulName.toLowerCase().includes(q) || s.passiveLevels.some((l) => l.description.toLowerCase().includes(q)));
  return { heroes, sets, souls };
});
</script>

<template>
  <div class="space-y-3">
    <!-- Top switches: team condition flags + catalog browse -->
    <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2 text-xs">
      <div class="flex flex-wrap items-center gap-3">
        <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <n-switch
            size="small"
            :value="teamConfig.hasShield !== false"
            @update:value="(v) => emit('updateTeamFlags', { hasShield: v })"
          />
          <span class="text-slate-700 dark:text-slate-300">持盾状态</span>
        </label>
        <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
          <n-switch
            size="small"
            :value="teamConfig.hasRecentHeal !== false"
            @update:value="(v) => emit('updateTeamFlags', { hasRecentHeal: v })"
          />
          <span class="text-slate-700 dark:text-slate-300">近期受治疗</span>
        </label>
      </div>
      <label class="inline-flex items-center gap-1.5 cursor-pointer select-none text-slate-600 dark:text-slate-400">
        <n-switch v-model:value="showFullCatalog" size="small" />
        <span>显示全图鉴目录</span>
      </label>
    </div>

    <!-- A. Hero Skills & Constellations -->
    <div class="space-y-1.5">
      <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
        角色技能与定弦团队拐 ({{ teamHeroBuffRows.length }})
      </div>
      <n-empty
        v-if="teamHeroBuffRows.length === 0"
        size="small"
        description="当前小队成员暂无团队/条件型Buff目录"
      />
      <div
        v-for="row in teamHeroBuffRows"
        :key="row.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          !row.unlocked
            ? 'opacity-60 border-slate-200 bg-slate-100/60 dark:border-slate-800 dark:bg-slate-900/40'
            : row.enabled
              ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
              : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :disabled="!row.unlocked"
              :checked="row.enabled"
              :aria-label="`启用 ${row.heroName} ${row.buff.name}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: row.buff.id,
                enabled: v,
                sourceRole: row.role,
                stacks: row.stacks,
                level: row.hasLevelScale ? row.skillLv : undefined,
                targetRole: row.targetRole,
                selectedElement: row.selectedElement,
                alsoDisableIds: row.buff.injectMode === 'conversion'
                  ? (v ? (row.buff.conversionIds ?? []) : [row.buff.id, ...(row.buff.conversionIds ?? [])])
                  : (v && row.exclusiveSiblingIds.length > 0 ? row.exclusiveSiblingIds : undefined),
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <n-tag size="tiny" :type="row.role === 'mainDps' ? 'info' : 'default'" round>
                  {{ ROLE_LABELS[row.role] }} · {{ row.heroName }}
                </n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {{ row.buff.name }}
                </span>
                <n-tag size="tiny" :bordered="false">
                  {{ SCOPE_LABELS[row.buff.scope] ?? row.buff.scope }}
                </n-tag>
                <n-tag v-if="row.buff.requiresShield" size="tiny" type="info" :bordered="false">
                  需持盾
                </n-tag>
                <n-tag
                  v-if="row.buff.grade"
                  size="tiny"
                  :type="row.unlocked ? 'success' : 'warning'"
                >
                  {{ row.buff.grade }}阶定弦{{ row.unlocked ? '' : '(未解锁)' }}
                </n-tag>
                <n-tag
                  size="tiny"
                  :type="
                    row.buff.verificationStatus === 'pending'
                      ? 'warning'
                      : row.buff.verificationStatus?.startsWith('inferred')
                        ? 'info'
                        : 'success'
                  "
                >
                  {{
                    row.buff.verificationStatus === 'pending'
                      ? '待核'
                      : row.buff.verificationStatus?.startsWith('inferred')
                        ? '推定'
                        : '已核'
                  }}
                </n-tag>
                <span v-if="row.buff.durationSeconds" class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {{ row.buff.durationSeconds }}s
                </span>
              </div>
              <div class="mt-1 text-xs text-slate-700 dark:text-slate-300 tabular-nums">
                {{ row.previewText }}
              </div>
              <div v-if="row.buff.note" class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {{ row.buff.note }}
              </div>
            </div>
          </div>

          <!-- Controls -->
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <div v-if="row.hasLevelScale" class="flex items-center gap-1 text-xs">
              <span class="text-slate-600 dark:text-slate-400">技Lv</span>
              <n-input-number
                size="tiny"
                class="w-[84px]"
                :min="1"
                :max="12"
                :value="row.skillLv"
                @update:value="(v) => v && emit('toggleBuff', {
                  id: row.buff.id,
                  enabled: true,
                  sourceRole: row.role,
                  stacks: row.stacks,
                  level: v,
                  targetRole: row.targetRole,
                })"
              />
            </div>

            <div v-if="row.maxStacks > 1 && row.unlocked" class="flex items-center gap-1.5 text-xs">
              <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ row.stacks }}/{{ row.maxStacks }}层</span>
              <n-slider
                class="w-20"
                :min="0"
                :max="row.maxStacks"
                :step="1"
                :value="row.stacks"
                @update:value="(v) => emit('toggleBuff', {
                  id: row.buff.id,
                  enabled: true,
                  sourceRole: row.role,
                  stacks: v,
                  level: row.hasLevelScale ? row.skillLv : undefined,
                  targetRole: row.targetRole,
                  selectedElement: row.selectedElement,
                  alsoDisableIds: row.buff.injectMode === 'conversion' ? (row.buff.conversionIds ?? []) : undefined,
                })"
              />
            </div>

            <n-select
              v-if="row.buff.selectableElements && row.buff.selectableElements.length > 0 && row.unlocked"
              size="tiny"
              class="w-28"
              :value="row.selectedElement ?? '__ALL__'"
              :options="[
                { label: `全部 (${row.buff.selectableElements.join('+')})`, value: '__ALL__' },
                ...row.buff.selectableElements.map((el) => ({ label: `${el}属性`, value: el })),
              ]"
              aria-label="选择生效元素"
              @update:value="(v) => emit('toggleBuff', {
                id: row.buff.id,
                enabled: true,
                sourceRole: row.role,
                stacks: row.stacks,
                selectedElement: v === '__ALL__' ? null : (v as ElementName),
              })"
            />

            <n-select
              v-if="row.buff.scope === 'buffHolder' && row.unlocked"
              size="tiny"
              class="w-28"
              :value="row.targetRole ?? 'mainDps'"
              :options="roleTargetOptions"
              @update:value="(v) => emit('toggleBuff', {
                id: row.buff.id,
                enabled: true,
                sourceRole: row.role,
                stacks: row.stacks,
                targetRole: v,
              })"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- B. Equipment 4pc Sets & Affixes -->
    <div v-if="equipBuffRows.sets.length > 0 || equipBuffRows.affixes.length > 0" class="space-y-1.5">
      <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
        装备 4 件套与条件词条
      </div>
      <div
        v-for="s in equipBuffRows.sets"
        :key="s.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          s.enabled
            ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :checked="s.enabled"
              :aria-label="`启用4件套 ${s.setName}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: s.setId,
                enabled: v,
                sourceRole: s.role,
                stacks: s.stacks,
                alsoDisableIds: v ? undefined : [`set-${s.setId}`, `set-4pc-${s.setId}`],
                clearConditionalKey: v ? undefined : s.setId,
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <n-tag size="tiny" round>{{ ROLE_LABELS[s.role] }} · {{ s.heroName }}</n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {{ s.setName }} (4件套)
                </span>
                <n-tag size="tiny" :type="s.verified ? 'success' : 'warning'">
                  {{ s.verified ? '已核' : '待核' }}
                </n-tag>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {{ s.description }}
              </div>
            </div>
          </div>
          <div v-if="s.maxStacks > 1" class="flex items-center gap-1.5 text-xs shrink-0">
            <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ s.stacks }}/{{ s.maxStacks }}层</span>
            <n-slider
              class="w-20"
              :min="0"
              :max="s.maxStacks"
              :step="1"
              :value="s.stacks"
              @update:value="(v) => emit('toggleBuff', {
                id: s.setId,
                enabled: true,
                sourceRole: s.role,
                stacks: v,
              })"
            />
          </div>
        </div>
      </div>

      <div
        v-for="af in equipBuffRows.affixes"
        :key="af.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          af.lockedBelowLv10
            ? 'opacity-60 border-slate-200 bg-slate-100/60 dark:border-slate-800 dark:bg-slate-900/40'
            : af.enabled
              ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
              : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :disabled="af.alwaysOn || af.lockedBelowLv10"
              :checked="af.enabled"
              :aria-label="`启用词条 ${af.affixName}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: `affix-${af.affixId}`,
                enabled: v,
                sourceRole: af.role,
                stacks: af.stacks,
                alsoDisableIds: v ? undefined : [af.affixId],
                clearConditionalKey: v ? undefined : `affix-${af.affixId}`,
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <n-tag size="tiny" round>{{ ROLE_LABELS[af.role] }} · {{ af.heroName }}</n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {{ af.affixName }} Lv.{{ af.level }}
                </span>
                <n-tag v-if="af.alwaysOn" size="tiny" type="info">常驻生效</n-tag>
                <n-tag v-if="af.lockedBelowLv10" size="tiny" type="warning">需 Lv.10 激活</n-tag>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {{ af.description }}
              </div>
            </div>
          </div>
          <div v-if="af.maxStacks > 1 && !af.alwaysOn && !af.lockedBelowLv10" class="flex items-center gap-1.5 text-xs shrink-0">
            <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ af.stacks }}/{{ af.maxStacks }}层</span>
            <n-slider
              class="w-20"
              :min="0"
              :max="af.maxStacks"
              :step="1"
              :value="af.stacks"
              @update:value="(v) => emit('toggleBuff', {
                id: `affix-${af.affixId}`,
                enabled: true,
                sourceRole: af.role,
                stacks: v,
              })"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- C. Soul Passives -->
    <div v-if="teamSoulRows.length > 0" class="space-y-1.5">
      <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
        装备灵子被动 ({{ teamSoulRows.length }})
      </div>
      <div
        v-for="sr in teamSoulRows"
        :key="sr.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          sr.enabled
            ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :disabled="sr.alwaysOn"
              :checked="sr.enabled"
              :aria-label="`启用灵子被动 ${sr.soulName}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: `soul-${sr.soulId}`,
                enabled: v,
                sourceRole: sr.role,
                stacks: sr.stacks,
                alsoDisableIds: v ? undefined : [sr.soulId, sr.gradeId],
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <n-tag size="tiny" round>{{ ROLE_LABELS[sr.role] }} · {{ sr.heroName }}</n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">
                  {{ sr.soulName }} ({{ sr.stage }}阶)
                </span>
                <n-tag v-if="sr.alwaysOn" size="tiny" type="info">常驻</n-tag>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                {{ sr.description }}
              </div>
            </div>
          </div>
          <div v-if="sr.maxStacks > 1 && !sr.alwaysOn" class="flex items-center gap-1.5 text-xs shrink-0">
            <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ sr.stacks }}/{{ sr.maxStacks }}层</span>
            <n-slider
              class="w-20"
              :min="0"
              :max="sr.maxStacks"
              :step="1"
              :value="sr.stacks"
              @update:value="(v) => emit('toggleBuff', {
                id: `soul-${sr.soulId}`,
                enabled: true,
                sourceRole: sr.role,
                stacks: v,
              })"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- D. Pet Notable Auras & Combat Factors -->
    <div v-if="teamPetAuraRows.auras.length > 0 || teamPetAuraRows.factors.length > 0" class="space-y-1.5">
      <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
        奇波光环与战斗因子
      </div>
      <div
        v-for="pa in teamPetAuraRows.auras"
        :key="pa.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          pa.enabled
            ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :checked="pa.enabled"
              :aria-label="`启用奇波光环 ${pa.aura.name}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: pa.aura.sourceId,
                enabled: v,
                sourceRole: pa.role,
                stacks: pa.stacks,
                alsoDisableIds: v ? undefined : [`${pa.aura.petId}:${pa.aura.sourceId}`],
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <n-tag size="tiny" round>{{ pa.ownerName }}</n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">{{ pa.aura.name }}</span>
                <n-tag size="tiny" :bordered="false">{{ SCOPE_LABELS[pa.aura.scope] ?? pa.aura.scope }}</n-tag>
                <n-tag v-if="pa.aura.requiredDamageTags?.length" size="tiny" type="info">
                  限定: {{ pa.aura.requiredDamageTags.join('/') }}
                </n-tag>
              </div>
              <div class="mt-0.5 text-xs text-slate-700 dark:text-slate-300 tabular-nums">{{ pa.previewText }}</div>
            </div>
          </div>
          <div v-if="pa.maxStacks > 1" class="flex items-center gap-1.5 text-xs shrink-0">
            <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ pa.stacks }}/{{ pa.maxStacks }}层</span>
            <n-slider
              class="w-20"
              :min="0"
              :max="pa.maxStacks"
              :step="1"
              :value="pa.stacks"
              @update:value="(v) => emit('toggleBuff', {
                id: pa.aura.sourceId,
                enabled: true,
                sourceRole: pa.role,
                stacks: v,
              })"
            />
          </div>
        </div>
      </div>

      <div
        v-for="pf in teamPetAuraRows.factors"
        :key="pf.key"
        class="rounded-lg border p-2 transition-colors"
        :class="
          pf.enabled
            ? 'border-emerald-400/70 bg-emerald-50/50 dark:border-emerald-700/60 dark:bg-emerald-950/25'
            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :disabled="pf.alwaysOn"
              :checked="pf.enabled"
              :aria-label="`启用战斗因子 ${pf.factor.name}`"
              @update:checked="(v) => emit('toggleBuff', {
                id: pf.factor.factorId,
                enabled: v,
                sourceRole: pf.role,
                stacks: pf.stacks,
              })"
            />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <n-tag size="tiny" round>{{ pf.ownerName }}</n-tag>
                <span class="text-xs font-medium text-slate-900 dark:text-slate-100">{{ pf.factor.name }}</span>
                <n-tag v-if="pf.alwaysOn" size="tiny" type="info">常驻</n-tag>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">{{ pf.factor.description }}</div>
            </div>
          </div>
          <div v-if="pf.maxStacks > 1 && !pf.alwaysOn" class="flex items-center gap-1.5 text-xs shrink-0">
            <span class="tabular-nums text-slate-600 dark:text-slate-400">{{ pf.stacks }}/{{ pf.maxStacks }}层</span>
            <n-slider
              class="w-20"
              :min="0"
              :max="pf.maxStacks"
              :step="1"
              :value="pf.stacks"
              @update:value="(v) => emit('toggleBuff', {
                id: pf.factor.factorId,
                enabled: true,
                sourceRole: pf.role,
                stacks: v,
              })"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- E. Combat Food -->
    <div class="space-y-1.5">
      <div class="text-xs font-semibold text-slate-700 dark:text-slate-300">
        战斗料理加成
      </div>
      <n-select
        v-model:value="selectedFoodIdToAdd"
        size="small"
        filterable
        clearable
        placeholder="搜索并勾选战斗料理 (如 攻击/暴击/属伤料理)..."
        :options="foodSelectOptions"
        @update:value="handleAddFood"
      />
      <div v-if="activeFoods.length > 0" class="flex flex-wrap gap-1.5 pt-1">
        <div
          v-for="food in activeFoods"
          :key="food.foodId"
          class="inline-flex items-center gap-1.5 rounded border border-emerald-400/70 bg-emerald-50/70 dark:border-emerald-700/70 dark:bg-emerald-950/30 px-2 py-1 text-xs"
        >
          <span class="font-medium text-slate-900 dark:text-slate-100">{{ food.title }}</span>
          <span class="text-[11px] text-slate-600 dark:text-slate-400">{{ food.summary }}</span>
          <n-button size="tiny" quaternary type="error" @click="handleRemoveFood(food.foodId)">
            移除
          </n-button>
        </div>
      </div>
    </div>

    <!-- Optional Full Catalog Reference -->
    <div
      v-if="showFullCatalog"
      class="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/60 p-2.5 space-y-2"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-slate-700 dark:text-slate-300">
          全图鉴 Buff 目录参考 (角色 / 套装 / 辅助灵子)
        </span>
        <n-input
          v-model:value="catalogSearch"
          size="tiny"
          clearable
          placeholder="搜索角色、套装或灵子..."
          class="w-48"
        />
      </div>
      <div class="max-h-64 overflow-y-auto space-y-2 pr-1 text-xs">
        <div v-for="h in fullCatalogFiltered.heroes" :key="h.heroId" class="space-y-1">
          <div class="font-semibold text-slate-800 dark:text-slate-200">
            {{ h.heroName }} ({{ h.element }} · {{ h.profession }})
          </div>
          <div
            v-for="b in h.buffs"
            :key="b.id"
            class="pl-2 border-l-2 border-slate-300 dark:border-slate-700 text-[11px] text-slate-600 dark:text-slate-400"
          >
            {{ b.name }} [{{ SCOPE_LABELS[b.scope] ?? b.scope }}]
            <span v-if="b.grade"> · {{ b.grade }}阶定弦</span>
          </div>
        </div>
        <div v-for="s in fullCatalogFiltered.sets" :key="s.setId" class="text-[11px] text-slate-600 dark:text-slate-400">
          <strong class="text-slate-800 dark:text-slate-200">{{ s.setName }} 4件套：</strong>{{ s.fourPiece?.description }}
        </div>
        <div v-for="so in fullCatalogFiltered.souls" :key="so.soulId" class="text-[11px] text-slate-600 dark:text-slate-400">
          <strong class="text-slate-800 dark:text-slate-200">{{ so.soulName }}：</strong>
          {{ so.passiveLevels[so.passiveLevels.length - 1]?.description }}
        </div>
      </div>
    </div>
  </div>
</template>
