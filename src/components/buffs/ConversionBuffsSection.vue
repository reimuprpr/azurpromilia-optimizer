<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NCheckbox,
  NEmpty,
  NInput,
  NInputNumber,
  NPopover,
  NSelect,
  NSlider,
  NSwitch,
  NTag,
} from 'naive-ui';
import { getAttribute, getHero, getOverrides, getPet } from '@/data/loader';
import {
  ATTR_ID,
  evaluateHeroConversionMath,
  evaluatePetConversionMath,
  getAllHeroConversions,
  getAllPetConversions,
  getPetConversionSkillLevel,
  isBugActive,
  resolveHeroConversionDefsForHero,
  resolveHeroElements,
  resolvePetConversionDefsForPet,
  type BugToggles,
  type CheckedBuffConfig,
  type ConversionEvalResult,
  type HeroConversionDef,
  type KnownBugId,
  type PetConversionDef,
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
    alsoDisableIds?: string[];
    enableSiblingIds?: string[];
  }];
  updateBugOverride: [payload: { bugId: KnownBugId; value: boolean | undefined }];
}>();

interface LiveBugMeta {
  id: KnownBugId;
  title: string;
  severity: string;
  affectedConversionIds: string[];
  liveBehavior?: { summary?: string };
  fixedBehavior?: { summary?: string };
}

const BUFF_TO_CONV_REVERSE: Record<string, string[]> = {
  'conv-hero-lanxiangzi-passive-base': ['hb-101014-t1'],
  'conv-hero-lanxiangzi-passive-g6': ['hb-101014-t1'],
  'conv-hero-misha-ult-wood-base': ['hb-107002-q'],
  'conv-hero-misha-ult-wind-base': ['hb-107002-q'],
  'conv-hero-misha-ult-wood-g4': ['hb-107002-q'],
  'conv-hero-misha-ult-wind-g4': ['hb-107002-q'],
  'conv-hero-misha-passive-wood': ['hb-107002-t1'],
  'conv-hero-misha-passive-wind': ['hb-107002-t1'],
  'conv-hero-luluka-skill-critrate': ['hb-108002-e'],
  'conv-hero-luluka-passive-critdmg-base': ['hb-108002-t1'],
  'conv-hero-luluka-passive-critdmg-g6': ['hb-108002-t1'],
  'conv-hero-katalu-assist-base': ['hb-108005-assist'],
  'conv-hero-katalu-assist-g6': ['hb-108005-assist'],
  'conv-hero-fengtang-g2': ['hb-199008-c2'],
};

const ROLE_LABELS: Record<TeamMemberRole, string> = {
  mainDps: '主C',
  teammate1: '队友1',
  teammate2: '队友2',
};

const SCOPE_LABELS: Record<string, string> = {
  allAllies: '全队(角色+奇波)',
  mainControl: '当前主控',
  buffHolder: '指定受增益角色',
  elementPartner: '同属性搭档',
  fieldAllies: '场上角色+奇波',
  otherAllies: '队友及奇波',
  enemy: '敌人(减益)',
  elementAllies: '同属性友方',
  selfAndPartner: '自身与搭档',
  selfAndElementPartner: '自身与同属搭档',
  self: '奇波自身',
};

const showAll88 = ref(false);
const searchText = ref('');

const bugMetaMap = computed(() => {
  const list = (getOverrides().statConversions.liveBugs as unknown as LiveBugMeta[]) ?? [];
  const map = new Map<KnownBugId, LiveBugMeta>();
  for (const b of list) {
    map.set(b.id, b);
  }
  return map;
});

const bugToggles = computed<BugToggles>(() => ({
  mode: props.teamConfig.bugMode,
  overrides: props.teamConfig.bugOverrides,
}));

function findCheckedEntry(
  convId: string,
  role: TeamMemberRole,
  extraIds: string[] = [],
): CheckedBuffConfig | undefined {
  const candidateIds = new Set([convId, ...extraIds]);
  const exact = props.teamConfig.checkedBuffs.find(
    (b) => b.enabled && candidateIds.has(b.id) && b.sourceRole === role,
  );
  if (exact) return exact;
  return props.teamConfig.checkedBuffs.find(
    (b) => b.enabled && candidateIds.has(b.id) && !b.sourceRole,
  );
}

function formatSourceVal(attrId: string, value: number): string {
  const attr = getAttribute(attrId);
  if (attr?.ratio) {
    return `${(value * 100).toFixed(2)}%`;
  }
  return Math.round(value).toLocaleString('zh-CN');
}

function formatBonusVal(targetAttrId: string, injectMode: 'fixedAdd' | 'pct', value: number): string {
  const attr = getAttribute(targetAttrId);
  const isPct = injectMode === 'pct' || Boolean(attr?.ratio);
  const sign = value > 0 ? '+' : '';
  if (isPct) {
    return `${sign}${(value * 100).toFixed(2)}%`;
  }
  return `${sign}${value.toFixed(1)}`;
}

interface TeamConversionRow {
  key: string;
  kind: 'hero' | 'pet';
  role: TeamMemberRole;
  ownerName: string;
  convId: string;
  title: string;
  sourceAttrId: string;
  sourceAttrName: string;
  sourceValue: number;
  targetAttrId: string;
  targetAttrName: string;
  targetScopeLabel: string;
  injectMode: 'fixedAdd' | 'pct';
  enabled: boolean;
  checkedConfig?: CheckedBuffConfig;
  stacks: number;
  maxStacks: number;
  skillLevel: number;
  maxSkillLevel: number;
  perStackValue: number;
  totalValue: number;
  capValue: number | null;
  capApplied: number | null;
  bugId: KnownBugId | null;
  bugActive: boolean;
  isUiIconSwapped: boolean;
  bug3Targets?: Array<{ role: TeamMemberRole; heroName: string; def2: number; atkBonus: number }>;
  wrapperIds: string[];
  allowTargetRole: boolean;
  formulaHint: string;
}

const teamConversionRows = computed<TeamConversionRow[]>(() => {
  const rows: TeamConversionRow[] = [];
  const roles: TeamMemberRole[] = ['mainDps', 'teammate1', 'teammate2'];

  for (const role of roles) {
    const heroCfg = role === 'mainDps'
      ? props.teamConfig.mainDps
      : role === 'teammate1'
        ? props.teamConfig.teammate1
        : props.teamConfig.teammate2;
    const heroSnap = props.teamResolution.heroes[role];
    if (!heroCfg || !heroSnap) continue;
    const heroData = getHero(heroCfg.heroId);

    // Hero conversions
    const heroConvs: HeroConversionDef[] = resolveHeroConversionDefsForHero(
      heroCfg.heroId,
      heroCfg.constellation,
    );
    for (const conv of heroConvs) {
      const wrapperIds = BUFF_TO_CONV_REVERSE[conv.id] ?? [];
      const checked = findCheckedEntry(conv.id, role, wrapperIds);
      const srcVal = heroSnap.stage2[conv.sourceAttrId] ?? 0;
      const stacks = Math.max(0, Math.min(conv.maxStacks, checked?.stacks ?? conv.maxStacks));
      const evalRes = evaluateHeroConversionMath(conv, srcVal, stacks, bugToggles.value);

      const resolvedMatches: ConversionEvalResult | undefined = props.teamResolution.conversions.find(
        (c) => c.id === conv.id && c.sourceEntityRole === role,
      );

      rows.push({
        key: `hero:${role}:${conv.id}`,
        kind: 'hero',
        role,
        ownerName: heroData?.name ?? conv.heroName,
        convId: conv.id,
        title: `${conv.heroName} · ${conv.skillName ?? conv.constellationName ?? conv.targetAttrName}`,
        sourceAttrId: conv.sourceAttrId,
        sourceAttrName: conv.sourceAttrName,
        sourceValue: resolvedMatches?.sourceValue ?? srcVal,
        targetAttrId: conv.targetAttrIds[0],
        targetAttrName: conv.targetAttrName,
        targetScopeLabel: SCOPE_LABELS[conv.scope] ?? conv.scope,
        injectMode: conv.injectMode,
        enabled: Boolean(checked),
        checkedConfig: checked,
        stacks,
        maxStacks: conv.maxStacks,
        skillLevel: 1,
        maxSkillLevel: 1,
        perStackValue: resolvedMatches?.perStackValue ?? evalRes.perStackValue,
        totalValue: resolvedMatches?.totalValue ?? evalRes.totalValue,
        capValue: conv.cap,
        capApplied: resolvedMatches?.capApplied ?? evalRes.capApplied,
        bugId: conv.bugId ?? null,
        bugActive: evalRes.bugActive,
        isUiIconSwapped: false,
        wrapperIds,
        allowTargetRole: conv.scope === 'buffHolder',
        formulaHint: `基础 ${(conv.base * 100).toFixed(2)}% + ${(conv.exactSlopePerPoint * 10000).toFixed(3)}%/百点`,
      });
    }

    // Pet conversions
    const petCfg = heroCfg.pet;
    const petSnap = props.teamResolution.pets[role];
    if (!petCfg || !petSnap || petCfg.mode === 'arena') continue;
    const petData = getPet(petCfg.petId);
    const petConvs: PetConversionDef[] = resolvePetConversionDefsForPet(petCfg.petId);

    for (const conv of petConvs) {
      const checked = findCheckedEntry(conv.id, role, [conv.petSkillId]);
      const skillLv = getPetConversionSkillLevel(petCfg, conv, checked?.level);
      const lvDef =
        conv.levels.find((l) => l.level === skillLv) ??
        conv.levels[Math.max(0, Math.min(conv.levels.length - 1, skillLv - 1))];
      const stacks = Math.max(0, Math.min(conv.maxStacks, checked?.stacks ?? conv.maxStacks));
      const isBug3Live =
        conv.bugId === 'bug-3-puyilong-reads-target-def' &&
        isBugActive(conv.bugId, bugToggles.value);

      if (isBug3Live) {
        const bug3Targets: Array<{ role: TeamMemberRole; heroName: string; def2: number; atkBonus: number }> = [];
        for (const allyRole of roles) {
          const allyCfg = allyRole === 'mainDps'
            ? props.teamConfig.mainDps
            : allyRole === 'teammate1'
              ? props.teamConfig.teammate1
              : props.teamConfig.teammate2;
          const allySnap = props.teamResolution.heroes[allyRole];
          if (!allyCfg || !allySnap) continue;
          if (!resolveHeroElements(allyCfg.heroId).includes('地')) continue;
          const def2 = allySnap.stage2[ATTR_ID.DEF] ?? 0;
          const res = evaluatePetConversionMath(conv, skillLv, def2, stacks, bugToggles.value);
          bug3Targets.push({
            role: allyRole,
            heroName: getHero(allyCfg.heroId)?.name ?? allyCfg.heroId,
            def2,
            atkBonus: res.totalValue,
          });
        }
        const firstTarget = bug3Targets[0];
        rows.push({
          key: `pet:${role}:${conv.id}`,
          kind: 'pet',
          role,
          ownerName: `${petData?.name ?? conv.petName}(随${heroData?.name ?? ROLE_LABELS[role]})`,
          convId: conv.id,
          title: `${conv.petName} · ${conv.petSkillName}`,
          sourceAttrId: ATTR_ID.DEF,
          sourceAttrName: '受增益地友方二阶防御',
          sourceValue: firstTarget?.def2 ?? 0,
          targetAttrId: conv.targetAttrId,
          targetAttrName: conv.targetAttrName,
          targetScopeLabel: SCOPE_LABELS[conv.scope] ?? conv.scope,
          injectMode: 'fixedAdd',
          enabled: Boolean(checked),
          checkedConfig: checked,
          stacks,
          maxStacks: conv.maxStacks,
          skillLevel: skillLv,
          maxSkillLevel: conv.levels.length,
          perStackValue: firstTarget?.atkBonus ?? 0,
          totalValue: firstTarget?.atkBonus ?? 0,
          capValue: lvDef.cap,
          capApplied: null,
          bugId: conv.bugId ?? null,
          bugActive: true,
          isUiIconSwapped: false,
          bug3Targets,
          wrapperIds: [conv.petSkillId],
          allowTargetRole: false,
          formulaHint: '实机Bug：读取受增益地属性友方二阶防御 × 30%',
        });
        continue;
      }

      const srcVal = petSnap.stage2[conv.sourceAttrId] ?? 0;
      const evalRes = evaluatePetConversionMath(conv, skillLv, srcVal, stacks, bugToggles.value);
      const resolvedMatch = props.teamResolution.conversions.find(
        (c) => c.id === conv.id && c.sourceEntityRole === `pet:${role}`,
      );

      rows.push({
        key: `pet:${role}:${conv.id}`,
        kind: 'pet',
        role,
        ownerName: `${petData?.name ?? conv.petName}(随${heroData?.name ?? ROLE_LABELS[role]})`,
        convId: conv.id,
        title: `${conv.petName} · ${conv.petSkillName}`,
        sourceAttrId: conv.sourceAttrId,
        sourceAttrName: conv.sourceAttrName,
        sourceValue: resolvedMatch?.sourceValue ?? srcVal,
        targetAttrId: conv.targetAttrId,
        targetAttrName: conv.targetAttrName,
        targetScopeLabel: SCOPE_LABELS[conv.scope] ?? conv.scope,
        injectMode: resolvedMatch?.injectMode ?? evalRes.injectMode,
        enabled: Boolean(checked),
        checkedConfig: checked,
        stacks,
        maxStacks: conv.maxStacks,
        skillLevel: skillLv,
        maxSkillLevel: conv.levels.length,
        perStackValue: resolvedMatch?.perStackValue ?? evalRes.perStackValue,
        totalValue: resolvedMatch?.totalValue ?? evalRes.totalValue,
        capValue: lvDef.cap,
        capApplied: resolvedMatch?.capApplied ?? evalRes.capApplied,
        bugId: conv.bugId ?? null,
        bugActive: evalRes.bugActive,
        isUiIconSwapped: resolvedMatch?.isUiIconSwapped ?? evalRes.isUiIconSwapped,
        wrapperIds: [conv.petSkillId],
        allowTargetRole: false,
        formulaHint: conv.injectMode === 'fixedAdd' && !getAttribute(conv.targetAttrId)?.ratio
          ? `基础 ${lvDef.base} + ${(lvDef.exactSlopePerPoint * 100).toFixed(2)}点/百点`
          : `基础 ${(lvDef.base * 100).toFixed(2)}% + ${(lvDef.exactSlopePerPoint * 10000).toFixed(3)}%/百点`,
      });
    }
  }

  return rows;
});

const all88CatalogList = computed(() => {
  const q = searchText.value.trim().toLowerCase();
  const teamConvIds = new Set(teamConversionRows.value.map((r) => r.convId));

  const heroItems = getAllHeroConversions().map((c) => ({
    id: c.id,
    kind: '角色' as const,
    name: `${c.heroName} · ${c.skillName ?? c.constellationName ?? c.targetAttrName}`,
    sub: `${c.constellationRange}阶定弦 · ${c.sourceAttrName} → ${c.targetAttrName}`,
    scope: SCOPE_LABELS[c.scope] ?? c.scope,
    capText: c.cap !== null ? `上限 ${(c.cap * 100).toFixed(1)}%${c.maxStacks > 1 ? ` ×${c.maxStacks}层` : ''}` : '无上限',
    bugId: c.bugId ?? null,
    inTeam: teamConvIds.has(c.id),
  }));

  const petItems = getAllPetConversions().map((c) => {
    const lv5 = c.levels[c.levels.length - 1];
    const isRatioTarget = c.injectMode === 'pct' || Boolean(getAttribute(c.targetAttrId)?.ratio);
    const capText = lv5?.cap !== null && lv5?.cap !== undefined
      ? isRatioTarget
        ? `Lv${lv5.level}上限 ${(lv5.cap * 100).toFixed(2)}%${c.maxStacks > 1 ? ` ×${c.maxStacks}层` : ''}`
        : `Lv${lv5.level}上限 ${lv5.cap}`
      : '无上限';
    return {
      id: c.id,
      kind: '奇波' as const,
      name: `${c.petName} · ${c.petSkillName}`,
      sub: `${c.sourceAttrName} → ${c.targetAttrName}`,
      scope: SCOPE_LABELS[c.scope] ?? c.scope,
      capText,
      bugId: c.bugId ?? null,
      inTeam: teamConvIds.has(c.id),
    };
  });

  const combined = [...heroItems, ...petItems];
  if (!q) return combined;
  return combined.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      item.sub.toLowerCase().includes(q) ||
      item.id.toLowerCase().includes(q),
  );
});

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

function getBugOverrideSelectValue(bugId: KnownBugId): 'global' | 'live' | 'fixed' {
  const ov = props.teamConfig.bugOverrides?.[bugId];
  if (ov === undefined) return 'global';
  return ov ? 'live' : 'fixed';
}

function handleBugOverrideChange(bugId: KnownBugId, val: 'global' | 'live' | 'fixed') {
  emit('updateBugOverride', {
    bugId,
    value: val === 'global' ? undefined : val === 'live',
  });
}

function handleRowToggle(row: TeamConversionRow, checked: boolean) {
  let enableSiblingIds: string[] | undefined;
  if (!checked && row.kind === 'hero' && row.wrapperIds.length > 0) {
    const wrapperEnabled = props.teamConfig.checkedBuffs.some(
      (b) =>
        b.enabled &&
        row.wrapperIds.includes(b.id) &&
        (!b.sourceRole || b.sourceRole === row.role),
    );
    if (wrapperEnabled) {
      enableSiblingIds = teamConversionRows.value
        .filter(
          (other) =>
            other.key !== row.key &&
            other.role === row.role &&
            other.wrapperIds.some((wid) => row.wrapperIds.includes(wid)),
        )
        .map((other) => other.convId);
    }
  }
  emit('toggleBuff', {
    id: row.convId,
    enabled: checked,
    sourceRole: row.role,
    stacks: row.stacks,
    level: row.maxSkillLevel > 1 ? row.skillLevel : undefined,
    targetRole: row.checkedConfig?.targetRole,
    alsoDisableIds: row.wrapperIds,
    enableSiblingIds,
  });
}

function handleRowStacks(row: TeamConversionRow, stacks: number) {
  let enableSiblingIds: string[] | undefined;
  if (row.kind === 'hero' && row.wrapperIds.length > 0) {
    enableSiblingIds = teamConversionRows.value
      .filter(
        (other) =>
          other.key !== row.key &&
          other.role === row.role &&
          other.enabled &&
          other.wrapperIds.some((wid) => row.wrapperIds.includes(wid)),
      )
      .map((other) => other.convId);
  }
  emit('toggleBuff', {
    id: row.convId,
    enabled: true,
    sourceRole: row.role,
    stacks,
    level: row.maxSkillLevel > 1 ? row.skillLevel : undefined,
    targetRole: row.checkedConfig?.targetRole,
    alsoDisableIds: row.wrapperIds,
    enableSiblingIds,
  });
}

function handleRowLevel(row: TeamConversionRow, level: number | null) {
  if (!level) return;
  emit('toggleBuff', {
    id: row.convId,
    enabled: true,
    sourceRole: row.role,
    stacks: row.stacks,
    level,
    targetRole: row.checkedConfig?.targetRole,
    alsoDisableIds: row.wrapperIds,
  });
}

function handleRowTargetRole(row: TeamConversionRow, targetRole: TeamMemberRole) {
  emit('toggleBuff', {
    id: row.convId,
    enabled: true,
    sourceRole: row.role,
    stacks: row.stacks,
    targetRole,
  });
}
</script>

<template>
  <div class="space-y-2.5">
    <div class="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
      <span>当前队伍可用转化 <strong class="tabular-nums text-slate-900 dark:text-slate-100">{{ teamConversionRows.length }}</strong> 项（共 88 项全量图鉴）</span>
      <label class="inline-flex items-center gap-1.5 cursor-pointer select-none">
        <n-switch v-model:value="showAll88" size="small" />
        <span>浏览全图鉴 88 项</span>
      </label>
    </div>

    <n-empty
      v-if="teamConversionRows.length === 0 && !showAll88"
      size="small"
      description="当前 3 人小队及伴战奇波无属性转化技能"
    />

    <div v-if="teamConversionRows.length > 0" class="space-y-2">
      <div
        v-for="row in teamConversionRows"
        :key="row.key"
        class="rounded-lg border p-2.5 transition-colors"
        :class="
          row.enabled
            ? 'border-sky-400/70 bg-sky-50/70 dark:border-sky-600/60 dark:bg-sky-950/30'
            : 'border-slate-200 bg-slate-50/70 dark:border-slate-700/70 dark:bg-slate-800/40'
        "
      >
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div class="flex items-start gap-2 min-w-0 flex-1">
            <n-checkbox
              :checked="row.enabled"
              :aria-label="`启用转化拐 ${row.title}`"
              @update:checked="(v) => handleRowToggle(row, v)"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-1.5">
                <n-tag size="tiny" :type="row.role === 'mainDps' ? 'info' : 'default'" round>
                  {{ ROLE_LABELS[row.role] }} · {{ row.ownerName }}
                </n-tag>
                <span class="font-medium text-xs text-slate-900 dark:text-slate-100">
                  {{ row.title }}
                </span>
                <n-tag size="tiny" :bordered="false" class="opacity-85">
                  {{ row.targetScopeLabel }}
                </n-tag>

                <!-- Bug Badge + Tooltip + Per-Bug Override -->
                <n-popover v-if="row.bugId" trigger="click" placement="top" :width="340">
                  <template #trigger>
                    <button
                      type="button"
                      class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium border transition-colors cursor-pointer"
                      :class="
                        row.bugActive
                          ? 'border-amber-400 bg-amber-100 text-amber-900 dark:border-amber-600 dark:bg-amber-950/80 dark:text-amber-300'
                          : 'border-emerald-400 bg-emerald-100 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      "
                      :aria-label="`查看 Bug 详情：${bugMetaMap.get(row.bugId)?.title ?? row.bugId}`"
                    >
                      <span>{{ row.bugActive ? '实机 Bug 生效' : '已切换理论修复' }}</span>
                    </button>
                  </template>
                  <div class="space-y-2 text-xs">
                    <div class="font-semibold text-slate-900 dark:text-slate-100">
                      {{ bugMetaMap.get(row.bugId)?.title ?? row.bugId }}
                    </div>
                    <div class="rounded bg-amber-50 dark:bg-amber-950/60 p-1.5 border border-amber-200 dark:border-amber-800/60">
                      <div class="font-medium text-amber-800 dark:text-amber-300">实机现状</div>
                      <div class="text-slate-700 dark:text-slate-300">
                        {{ bugMetaMap.get(row.bugId)?.liveBehavior?.summary }}
                      </div>
                    </div>
                    <div class="rounded bg-emerald-50 dark:bg-emerald-950/60 p-1.5 border border-emerald-200 dark:border-emerald-800/60">
                      <div class="font-medium text-emerald-800 dark:text-emerald-300">理论修复</div>
                      <div class="text-slate-700 dark:text-slate-300">
                        {{ bugMetaMap.get(row.bugId)?.fixedBehavior?.summary }}
                      </div>
                    </div>
                    <div class="flex items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-700">
                      <span class="text-slate-600 dark:text-slate-400">单项覆写模式</span>
                      <n-select
                        size="tiny"
                        class="w-32"
                        :value="getBugOverrideSelectValue(row.bugId)"
                        :options="[
                          { label: '跟随全局', value: 'global' },
                          { label: '强制实机 Bug', value: 'live' },
                          { label: '强制理论修复', value: 'fixed' },
                        ]"
                        @update:value="(v) => handleBugOverrideChange(row.bugId!, v)"
                      />
                    </div>
                  </div>
                </n-popover>

                <n-tag v-if="row.isUiIconSwapped" size="tiny" type="warning">
                  实机图标互换(数值按真实通道结算)
                </n-tag>
              </div>

              <!-- Live Source -> Computed Bonus -->
              <div class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <template v-if="row.bug3Targets">
                  <span v-if="row.bug3Targets.length === 0" class="text-amber-700 dark:text-amber-300">
                    队伍中暂无地属性角色，实机 Bug 下此转化无目标
                  </span>
                  <span
                    v-for="bt in row.bug3Targets"
                    :key="bt.role"
                    class="inline-flex items-center gap-1 tabular-nums"
                  >
                    <span class="text-slate-600 dark:text-slate-400">{{ bt.heroName }}二阶防御</span>
                    <strong class="text-slate-900 dark:text-slate-100">{{ Math.round(bt.def2).toLocaleString('zh-CN') }}</strong>
                    <span class="text-slate-400">→</span>
                    <strong class="text-emerald-600 dark:text-emerald-400">+{{ bt.atkBonus.toFixed(1) }} 攻击</strong>
                  </span>
                </template>
                <template v-else>
                  <span class="inline-flex items-center gap-1 tabular-nums">
                    <span class="text-slate-600 dark:text-slate-400">二阶{{ row.sourceAttrName }}</span>
                    <strong class="text-slate-900 dark:text-slate-100">{{ formatSourceVal(row.sourceAttrId, row.sourceValue) }}</strong>
                    <span class="text-slate-400">→</span>
                    <strong
                      :class="
                        row.enabled
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-slate-700 dark:text-slate-300'
                      "
                    >
                      {{ formatBonusVal(row.targetAttrId, row.injectMode, row.totalValue) }}
                    </strong>
                    <span class="text-slate-600 dark:text-slate-400">
                      {{ row.targetAttrName }}
                      <template v-if="row.injectMode === 'pct' && row.targetAttrId === '8'">(三阶乘算150%基数)</template>
                    </span>
                  </span>
                  <span v-if="row.capApplied !== null" class="text-[11px] text-amber-700 dark:text-amber-300">
                    [已触及上限]
                  </span>
                </template>
              </div>
              <div class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {{ row.formulaHint }}
              </div>
            </div>
          </div>

          <!-- Controls: stacks, pet skill level, targetRole -->
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <div v-if="row.maxSkillLevel > 1" class="flex items-center gap-1 text-xs">
              <span class="text-slate-600 dark:text-slate-400">技Lv</span>
              <n-input-number
                size="tiny"
                class="w-[84px]"
                :min="1"
                :max="row.maxSkillLevel"
                :value="row.skillLevel"
                @update:value="(v) => handleRowLevel(row, v)"
              />
            </div>

            <div v-if="row.maxStacks > 1" class="flex items-center gap-1.5 text-xs">
              <span class="text-slate-600 dark:text-slate-400 tabular-nums">
                层数 {{ row.stacks }}/{{ row.maxStacks }}
              </span>
              <n-slider
                class="w-20"
                :min="0"
                :max="row.maxStacks"
                :step="1"
                :value="row.stacks"
                @update:value="(v) => handleRowStacks(row, v)"
              />
            </div>

            <n-select
              v-if="row.allowTargetRole"
              size="tiny"
              class="w-28"
              :value="row.checkedConfig?.targetRole ?? 'mainDps'"
              :options="roleTargetOptions"
              @update:value="(v) => handleRowTargetRole(row, v)"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- All 88 catalog inspection drawer/list -->
    <div
      v-if="showAll88"
      class="rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-900/60 p-2.5 space-y-2"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="text-xs font-medium text-slate-700 dark:text-slate-300">
          全量 88 项转化目录 ({{ all88CatalogList.length }})
        </span>
        <n-input
          v-model:value="searchText"
          size="tiny"
          clearable
          placeholder="搜索角色/奇波/属性..."
          class="w-48"
        />
      </div>
      <div class="max-h-64 overflow-y-auto space-y-1 pr-1">
        <div
          v-for="item in all88CatalogList"
          :key="item.id"
          class="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80"
        >
          <div class="min-w-0">
            <div class="flex items-center gap-1.5 flex-wrap">
              <n-tag size="tiny" :type="item.kind === '角色' ? 'info' : 'success'">{{ item.kind }}</n-tag>
              <span class="font-medium text-slate-900 dark:text-slate-100">{{ item.name }}</span>
              <n-tag v-if="item.inTeam" size="tiny" type="primary">在队</n-tag>
              <n-tag v-if="item.bugId" size="tiny" type="warning">含Bug</n-tag>
            </div>
            <div class="text-[11px] text-slate-600 dark:text-slate-400">
              {{ item.sub }} · {{ item.scope }} · {{ item.capText }}
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
