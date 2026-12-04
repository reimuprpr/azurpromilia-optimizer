import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import {
  getEquip,
  getHero,
  getHeroTeamBuffCatalog,
  getPet,
  getSoul,
} from '@/data/loader';
import {
  computeMarginalGains,
  evaluateCombo,
  evaluateComboEntryDamage,
  evaluateSkillSegments,
  getAllHeroConversions,
  resolveHeroConversionDefsForHero,
  resolveHeroElements,
  resolvePetConversionDefsForPet,
  resolveTeamEnvironment,
  type BugMode,
  type ComboEntry,
  type ComboResult,
  type DamageResult,
  type ElementName,
  type EnemyConfig,
  type EquipSlot,
  type EquipSlotConfig,
  type HeroBuildConfig,
  type KnownBugId,
  type MarginalGainItem,
  type OverdriveTriggerMeta,
  type PetBuildConfig,
  type SkillOverrideInput,
  type SkillSegmentResult,
  type SkillSegmentSummarySetResult,
  type SoulConfig,
  type TeamConfig,
  type TeamMemberRole,
  type TeamResolutionResult,
} from '@/engine';
import {
  cloneDeep,
  createDefaultComboForHero,
  createDefaultHeroBuild,
  createDefaultPetBuild,
  generateId,
  pruneStaleCheckedBuffsForRoleOnTeam,
  pruneStaleCheckedBuffsForTeam,
  reconcileComboEntriesForHero,
  reconcileComboEntryAgainstSegments,
  usePresetStore,
} from './presetStore';
import type { CompareSnapshot } from './types';

export const ALL_OVERDRIVE_ELEMENTS: readonly ElementName[] = [
  '火',
  '风',
  '地',
  '木',
  '冰',
  '水',
  '雷',
  '光',
  '暗',
] as const;

export interface HeroSkillResultItem {
  skillId: string;
  skillName: string;
  skillType: string;
  level: number;
  verificationStatus: string;
  result: DamageResult;
  segments: SkillSegmentResult[];
  segmentSummarySets: SkillSegmentSummarySetResult[];
  overdriveTriggers: OverdriveTriggerMeta[];
  hasOverdriveTrigger: boolean;
  segmentNotes?: string;
}

export interface PetSkillResultItem {
  skillId: string;
  skillName: string;
  level: number;
  verificationStatus: string;
  result: DamageResult;
}

function getHeroSkillLevel(heroCfg: HeroBuildConfig, skillId: string): number {
  if (heroCfg.skillLevels?.[skillId] !== undefined) {
    return Math.max(1, Math.min(12, Math.trunc(heroCfg.skillLevels[skillId])));
  }
  const nodes = typeof heroCfg.starGiftNodes === 'number'
    ? heroCfg.starGiftNodes
    : heroCfg.starGiftNodes.length;
  return nodes >= 60 ? 11 : 1;
}

function getPetSkillLevel(petCfg: PetBuildConfig, skillId: string): number {
  const pet = getPet(petCfg.petId);
  const skill = pet?.battleSkills.find((s) => s.id === skillId);
  if (!pet || !skill) return 1;
  if (petCfg.skillLevels?.[skillId] !== undefined) {
    return Math.max(1, Math.min(skill.maxLevel, Math.trunc(petCfg.skillLevels[skillId])));
  }
  const allPulseNodes = pet.pulseStages.flatMap((s) => s.nodes);
  const pulseCount = Math.max(0, Math.min(allPulseNodes.length, Math.trunc(petCfg.pulseNodes)));
  const bonus = pulseCount > 0 ? (allPulseNodes[pulseCount - 1]?.cumulativeSkillLevels ?? 0) : 0;
  return Math.max(1, Math.min(skill.maxLevel, skill.baseLevel + bonus));
}

function getEffectiveBuffMaxStacks(
  buff: { maxStacks?: number; c1MaxStacks?: number; c4MaxStacks?: number },
  constellation: number,
): number | undefined {
  let maxStacks = typeof buff.maxStacks === 'number' ? buff.maxStacks : undefined;
  if (typeof buff.c1MaxStacks === 'number' && constellation >= 1) {
    maxStacks = buff.c1MaxStacks;
  }
  if (typeof buff.c4MaxStacks === 'number' && constellation >= 4) {
    maxStacks = buff.c4MaxStacks;
  }
  return maxStacks;
}

export const useCalculatorStore = defineStore('calculator', () => {
  const presetStore = usePresetStore();

  const initialPreset = presetStore.activePreset;
  const initialTeam = cloneDeep(initialPreset.teamConfig);
  initialTeam.checkedBuffs = pruneStaleCheckedBuffsForTeam(initialTeam);
  const activeRole = ref<TeamMemberRole>('mainDps');
  const teamConfig = ref<TeamConfig>(initialTeam);
  const enemyConfig = ref<EnemyConfig>(cloneDeep(initialPreset.enemyConfig));
  const activeActor = ref<'hero' | 'pet'>(initialPreset.activeActor);
  const selectedSkillId = ref<string>(initialPreset.selectedSkillId);
  const selectedSegmentId = ref<string | null>(initialPreset.selectedSegmentId ?? null);
  const segmentOverdriveSelections = ref<
    Record<string, Record<string, { element?: ElementName; stacks?: number }>>
  >({});
  const skillOverrides = ref<Record<string, SkillOverrideInput>>(cloneDeep(initialPreset.skillOverrides));
  const comboEntries = ref<ComboEntry[]>(
    reconcileComboEntriesForHero(cloneDeep(initialPreset.comboEntries), initialTeam.mainDps),
  );

  let isHydrating = false;

  function hydrateFromPreset(): void {
    const p = presetStore.activePreset;
    isHydrating = true;
    const nextTeam = cloneDeep(p.teamConfig);
    nextTeam.checkedBuffs = pruneStaleCheckedBuffsForTeam(nextTeam);
    teamConfig.value = nextTeam;
    enemyConfig.value = cloneDeep(p.enemyConfig);
    activeActor.value = p.activeActor;
    selectedSkillId.value = p.selectedSkillId;
    selectedSegmentId.value = p.selectedSegmentId ?? null;
    skillOverrides.value = cloneDeep(p.skillOverrides);
    comboEntries.value = reconcileComboEntriesForHero(cloneDeep(p.comboEntries), nextTeam.mainDps);
    isHydrating = false;
  }

  function syncToPreset(): void {
    if (isHydrating) return;
    presetStore.updateActivePreset({
      teamConfig: cloneDeep(teamConfig.value),
      enemyConfig: cloneDeep(enemyConfig.value),
      activeActor: activeActor.value,
      selectedSkillId: selectedSkillId.value,
      selectedSegmentId: selectedSegmentId.value,
      skillOverrides: cloneDeep(skillOverrides.value),
      comboEntries: cloneDeep(comboEntries.value),
    });
  }

  watch(() => presetStore.activePresetId, hydrateFromPreset, { flush: 'sync' });

  watch(
    [teamConfig, enemyConfig, activeActor, selectedSkillId, selectedSegmentId, skillOverrides, comboEntries],
    syncToPreset,
    { deep: true, flush: 'sync' },
  );

  // Core Engine Computeds
  const teamResolution = computed<TeamResolutionResult>(() => {
    return resolveTeamEnvironment(teamConfig.value, enemyConfig.value);
  });

  const activeMember = computed<HeroBuildConfig | null>(() => {
    if (activeRole.value === 'mainDps') return teamConfig.value.mainDps;
    if (activeRole.value === 'teammate1') return teamConfig.value.teammate1;
    return teamConfig.value.teammate2;
  });

  const heroSkillResults = computed<HeroSkillResultItem[]>(() => {
    const heroCfg = teamConfig.value.mainDps;
    const hero = getHero(heroCfg.heroId);
    if (!hero) return [];
    const activeSkills = hero.skills.filter((s) => !s.id.endsWith('61') && !s.id.endsWith('62'));
    return activeSkills.map((skill) => {
      const lv = getHeroSkillLevel(heroCfg, skill.id);
      const segSelections = segmentOverdriveSelections.value[skill.id] ?? {};
      const selectedOverdriveElementBySegment: Record<string, ElementName> = {};
      const selectedOverdriveStacksBySegment: Record<string, number> = {};
      for (const [segId, sel] of Object.entries(segSelections)) {
        if (sel.element) selectedOverdriveElementBySegment[segId] = sel.element;
        if (sel.stacks !== undefined) selectedOverdriveStacksBySegment[segId] = sel.stacks;
      }
      const segEval = evaluateSkillSegments({
        heroId: heroCfg.heroId,
        skillId: skill.id,
        skillLevel: lv,
        team: teamConfig.value,
        enemy: enemyConfig.value,
        resolution: teamResolution.value,
        memberRole: 'mainDps',
        override: skillOverrides.value[skill.id],
        selectedOverdriveElementBySegment,
        selectedOverdriveStacksBySegment,
      });

      let result: DamageResult;
      if (segEval.segments.length === 1) {
        result = segEval.segments[0].result;
      } else if (segEval.segments.length > 1) {
        const defSet =
          segEval.summarySets.find((ss) => ss.isDefaultForm) ?? segEval.summarySets[0];
        if (defSet) {
          const groupIndices: number[] = [];
          const seenGroups = new Set<number>();
          const groupHitCounts: Record<number, number> = {};
          for (const sid of defSet.segmentIds) {
            const segItem = segEval.segments.find((s) => s.segment.id === sid);
            if (!segItem) continue;
            for (const gi of segItem.segment.groupIndices) {
              if (!seenGroups.has(gi)) {
                seenGroups.add(gi);
                groupIndices.push(gi);
              }
              groupHitCounts[gi] = segItem.segment.groupHitCounts[gi] ?? 1;
            }
          }
          const summaryEntry: ComboEntry = {
            id: `preview-hero-${skill.id}`,
            actor: 'hero',
            memberRole: 'mainDps',
            skillId: skill.id,
            skillLevel: lv,
            groupIndices,
            groupHitCounts,
            segmentLabel: defSet.label,
            count: 1,
            override: skillOverrides.value[skill.id],
          };
          result = evaluateComboEntryDamage(
            summaryEntry,
            teamConfig.value,
            teamResolution.value,
            enemyConfig.value,
          );
        } else {
          result = segEval.segments[0].result;
        }
      } else {
        const entry: ComboEntry = {
          id: `preview-hero-${skill.id}`,
          actor: 'hero',
          memberRole: 'mainDps',
          skillId: skill.id,
          skillLevel: lv,
          count: 1,
          override: skillOverrides.value[skill.id],
        };
        result = evaluateComboEntryDamage(
          entry,
          teamConfig.value,
          teamResolution.value,
          enemyConfig.value,
        );
      }

      return {
        skillId: skill.id,
        skillName: skill.title,
        skillType: skill.kind,
        level: lv,
        verificationStatus: skill.verificationStatus,
        result,
        segments: segEval.segments,
        segmentSummarySets: segEval.summarySets,
        overdriveTriggers: segEval.skillOverdriveTriggers,
        hasOverdriveTrigger: segEval.segments.some((s) => Boolean(s.segment.overdriveTrigger)),
        segmentNotes: segEval.notes,
      };
    });
  });

  const petSkillResults = computed<PetSkillResultItem[]>(() => {
    const petCfg = teamConfig.value.mainDps.pet;
    if (!petCfg) return [];
    const pet = getPet(petCfg.petId);
    if (!pet) return [];
    return pet.battleSkills.map((skill) => {
      const lv = getPetSkillLevel(petCfg, skill.id);
      const entry: ComboEntry = {
        id: `preview-pet-${skill.id}`,
        actor: 'pet',
        memberRole: 'mainDps',
        skillId: skill.id,
        skillLevel: lv,
        count: 1,
        override: skillOverrides.value[skill.id],
      };
      const result = evaluateComboEntryDamage(
        entry,
        teamConfig.value,
        teamResolution.value,
        enemyConfig.value,
      );
      return {
        skillId: skill.id,
        skillName: skill.title,
        level: lv,
        verificationStatus: result.verificationStatus,
        result,
      };
    });
  });

  const resolvedComboEntries = computed<ComboEntry[]>(() => {
    const hero = getHero(teamConfig.value.mainDps.heroId);
    const petCfg = teamConfig.value.mainDps.pet;
    const pet = petCfg ? getPet(petCfg.petId) : undefined;
    const heroSkillIds = new Set(hero?.skills.map((s) => s.id) ?? []);
    const petSkillIds = new Set(pet?.battleSkills.map((s) => s.id) ?? []);

    const valid: ComboEntry[] = [];
    for (const entry of comboEntries.value) {
      if (entry.specialAction) {
        valid.push(entry);
        continue;
      }
      if (entry.actor === 'pet') {
        if (!petCfg || !petSkillIds.has(entry.skillId)) continue;
        valid.push({
          ...entry,
          skillLevel: getPetSkillLevel(petCfg, entry.skillId),
          override: skillOverrides.value[entry.skillId] ?? entry.override,
        });
      } else {
        if (!heroSkillIds.has(entry.skillId)) continue;
        valid.push(
          reconcileComboEntryAgainstSegments(
            {
              ...entry,
              skillLevel: getHeroSkillLevel(teamConfig.value.mainDps, entry.skillId),
              override: skillOverrides.value[entry.skillId] ?? entry.override,
            },
            teamConfig.value.mainDps,
          ),
        );
      }
    }
    return valid;
  });

  const comboResult = computed<ComboResult>(() => {
    return evaluateCombo(
      resolvedComboEntries.value,
      teamConfig.value,
      enemyConfig.value,
      teamResolution.value,
    );
  });

  const selectedSkillItem = computed(() => {
    if (activeActor.value === 'pet') {
      return (
        petSkillResults.value.find((s) => s.skillId === selectedSkillId.value) ??
        petSkillResults.value[0] ??
        null
      );
    }
    return (
      heroSkillResults.value.find((s) => s.skillId === selectedSkillId.value) ??
      heroSkillResults.value[0] ??
      null
    );
  });

  const selectedSegmentItem = computed<SkillSegmentResult | null>(() => {
    if (activeActor.value !== 'hero' || !selectedSegmentId.value) return null;
    const skillItem = selectedSkillItem.value as HeroSkillResultItem | null;
    if (!skillItem || !Array.isArray(skillItem.segments)) return null;
    return skillItem.segments.find((s) => s.segment.id === selectedSegmentId.value) ?? null;
  });

  watch(
    [selectedSkillId, activeActor],
    () => {
      if (activeActor.value !== 'hero') {
        selectedSegmentId.value = null;
        return;
      }
      const skillItem = selectedSkillItem.value as HeroSkillResultItem | null;
      if (selectedSegmentId.value && !skillItem?.segments.some((s) => s.segment.id === selectedSegmentId.value)) {
        selectedSegmentId.value = null;
      }
    },
    { flush: 'sync' },
  );

  const marginalGains = computed<MarginalGainItem[]>(() => {
    let targetEntries = resolvedComboEntries.value;
    if (targetEntries.length === 0) {
      if (activeActor.value === 'pet' && petSkillResults.value.length > 0 && teamConfig.value.mainDps.pet) {
        const s = selectedSkillItem.value ?? petSkillResults.value[0];
        targetEntries = [
          {
            id: 'marginal-fallback-pet',
            actor: 'pet',
            memberRole: 'mainDps',
            skillId: s.skillId,
            skillLevel: s.level,
            count: 1,
            override: skillOverrides.value[s.skillId],
          },
        ];
      } else if (heroSkillResults.value.length > 0) {
        const s = (selectedSkillItem.value as HeroSkillResultItem | null) ?? heroSkillResults.value[0];
        const seg = selectedSegmentItem.value ?? (s.segments.length === 1 ? s.segments[0] : null);
        targetEntries = [
          {
            id: 'marginal-fallback-hero',
            actor: 'hero',
            memberRole: 'mainDps',
            skillId: s.skillId,
            skillLevel: s.level,
            ...(seg
              ? {
                  segmentId: seg.segment.id,
                  segmentLabel: seg.segment.label,
                  groupIndices: seg.segment.groupIndices,
                  groupHitCounts: seg.segment.groupHitCounts,
                }
              : {}),
            count: 1,
            override: skillOverrides.value[s.skillId],
          },
        ];
      }
    }

    if (targetEntries.length === 0) return [];

    return computeMarginalGains(
      targetEntries,
      teamConfig.value,
      enemyConfig.value,
      'auto',
    );
  });

  // Member Mutators
  function getMember(role: TeamMemberRole): HeroBuildConfig | null {
    if (role === 'mainDps') return teamConfig.value.mainDps;
    if (role === 'teammate1') return teamConfig.value.teammate1;
    return teamConfig.value.teammate2;
  }

  function setMember(role: TeamMemberRole, build: HeroBuildConfig | null): void {
    if (role === 'mainDps') {
      if (build) teamConfig.value.mainDps = build;
    } else if (role === 'teammate1') {
      teamConfig.value.teammate1 = build;
    } else {
      teamConfig.value.teammate2 = build;
    }
  }

  function removeCheckedBuffsByPrefix(role: TeamMemberRole, prefixes: string[]): void {
    teamConfig.value.checkedBuffs = teamConfig.value.checkedBuffs.filter((b) => {
      if (b.sourceRole && b.sourceRole !== role) return true;
      return !prefixes.some((p) => b.id.startsWith(p));
    });
  }

  function pruneStaleCheckedBuffsForRole(role: TeamMemberRole): void {
    teamConfig.value.checkedBuffs = pruneStaleCheckedBuffsForRoleOnTeam(teamConfig.value, role);
  }

  function setMemberEquips(
    role: TeamMemberRole,
    equips: Partial<Record<EquipSlot, EquipSlotConfig>>,
  ): void {
    const member = getMember(role);
    if (!member) return;
    member.equips = cloneDeep(equips);
    pruneStaleCheckedBuffsForRole(role);
  }

  function setMemberSoul(role: TeamMemberRole, soul: SoulConfig | null): void {
    const member = getMember(role);
    if (!member) return;
    member.soul = soul ? cloneDeep(soul) : null;
    pruneStaleCheckedBuffsForRole(role);
  }

  function ensureCheckedBuff(id: string, role: TeamMemberRole, stacks?: number): void {
    const exists = teamConfig.value.checkedBuffs.find(
      (b) => b.id === id && (!b.sourceRole || b.sourceRole === role),
    );
    if (!exists) {
      teamConfig.value.checkedBuffs.push({
        id,
        enabled: true,
        sourceRole: role,
        ...(stacks !== undefined ? { stacks } : {}),
      });
    } else {
      exists.enabled = true;
      if (stacks !== undefined && exists.stacks === undefined) {
        exists.stacks = stacks;
      }
    }
  }

  function syncHeroBuffsForHero(role: TeamMemberRole, heroId: string, constellation: number): void {
    // Auto-enable active conversions for this hero at current constellation
    const convs = resolveHeroConversionDefsForHero(heroId, constellation);
    for (const c of convs) {
      ensureCheckedBuff(c.id, role, c.maxStacks > 1 ? c.maxStacks : undefined);
    }
    // Auto-enable catalog buffs for this hero unlocked at constellation
    const catalog = getHeroTeamBuffCatalog();
    const entry = catalog.find((h) => h.heroId === heroId);
    if (!entry) return;

    // Resolve mutuallyExclusiveGroup winners (prefer highest unlocked grade)
    const exclusiveWinner = new Map<string, string>();
    for (const b of entry.buffs) {
      if (b.injectMode === 'conversion') continue;
      const gradeReq = b.grade ?? 0;
      if (gradeReq > constellation) continue;
      if (b.mutuallyExclusiveGroup) {
        const prevId = exclusiveWinner.get(b.mutuallyExclusiveGroup);
        const prevBuff = prevId ? entry.buffs.find((x) => x.id === prevId) : undefined;
        if (!prevBuff || gradeReq >= (prevBuff.grade ?? 0)) {
          exclusiveWinner.set(b.mutuallyExclusiveGroup, b.id);
        }
      }
    }

    for (const b of entry.buffs) {
      if (b.injectMode === 'conversion') continue;
      const gradeReq = b.grade ?? 0;
      if (gradeReq > constellation) continue;
      if (
        b.mutuallyExclusiveGroup &&
        exclusiveWinner.get(b.mutuallyExclusiveGroup) !== b.id
      ) {
        continue;
      }
      const maxStacks = getEffectiveBuffMaxStacks(b, constellation);
      ensureCheckedBuff(b.id, role, maxStacks);
    }
  }

  function setHeroId(role: TeamMemberRole, heroId: string): void {
    const newHero = getHero(heroId);
    if (!newHero) return;

    const current = getMember(role);
    const oldHeroId = current?.heroId;

    if (!current) {
      const created = createDefaultHeroBuild(heroId);
      setMember(role, created);
      syncHeroBuffsForHero(role, heroId, created.constellation);
      return;
    }

    // Check soul compatibility
    let nextSoul = current.soul ? { ...current.soul } : null;
    if (nextSoul) {
      const soulData = getSoul(nextSoul.soulId);
      if (
        !soulData ||
        (soulData.professionId !== '0' &&
          soulData.professionId !== '' &&
          soulData.professionId !== newHero.professionId)
      ) {
        const recId = newHero.recommendedSoulIds[0];
        const recSoul = recId ? getSoul(recId) : undefined;
        nextSoul = recSoul
          ? {
              soulId: recSoul.id,
              level: recSoul.maxLevel,
              stage: Math.min(5, recSoul.grades.length || 5),
              activePassive: true,
            }
          : null;
      }
    }

    // Check weapon profession compatibility
    const nextEquips = { ...current.equips };
    if (nextEquips[1]) {
      const weapon = getEquip(nextEquips[1].equipId);
      if (
        weapon &&
        weapon.professionName !== '全职业通用' &&
        weapon.professionName !== newHero.professionName
      ) {
        delete nextEquips[1];
      }
    }

    if (oldHeroId) {
      removeCheckedBuffsByPrefix(role, [`hb-${oldHeroId}-`, 'conv-hero-']);
    }

    const updated: HeroBuildConfig = {
      ...current,
      heroId,
      soul: nextSoul,
      equips: nextEquips,
      skillLevels: {},
    };
    setMember(role, updated);
    pruneStaleCheckedBuffsForRole(role);
    syncHeroBuffsForHero(role, heroId, updated.constellation);

    if (role === 'mainDps') {
      activeActor.value = 'hero';
      const activeSkills = newHero.skills.filter((s) => !s.id.endsWith('61') && !s.id.endsWith('62'));
      selectedSkillId.value = activeSkills[0]?.id ?? '';
      selectedSegmentId.value = null;
      segmentOverdriveSelections.value = {};
      skillOverrides.value = {};
      comboEntries.value = createDefaultComboForHero(heroId);
    }
  }

  function updateMemberConstellation(role: TeamMemberRole, constellation: number): void {
    const member = getMember(role);
    if (!member) return;
    const prevConstellation = member.constellation;
    const clamped = Math.max(0, Math.min(6, Math.trunc(constellation)));
    member.constellation = clamped;

    const allHeroConvs = getAllHeroConversions().filter((c) => c.heroId === member.heroId);
    const activeConvs = resolveHeroConversionDefsForHero(member.heroId, clamped);
    const activeIds = new Set(activeConvs.map((c) => c.id));

    const enabledEntries = teamConfig.value.checkedBuffs.filter(
      (b) => b.enabled && (!b.sourceRole || b.sourceRole === role),
    );
    const enabledIds = new Set(enabledEntries.map((b) => b.id));

    // Disable inactive conversions in this hero's replacement chain so stale flags don't linger
    for (const c of allHeroConvs) {
      if (!activeIds.has(c.id)) {
        for (const b of teamConfig.value.checkedBuffs) {
          if (b.id === c.id && (!b.sourceRole || b.sourceRole === role)) {
            b.enabled = false;
          }
        }
      }
    }

    // Re-sync replaced conversions in both upgrade and downgrade directions
    for (const c of activeConvs) {
      const replacedLowerChecked = Boolean(
        c.replacesConversionId && enabledIds.has(c.replacesConversionId),
      );
      const replacingHigher = allHeroConvs.find(
        (higher) =>
          !activeIds.has(higher.id) &&
          higher.replacesConversionId === c.id &&
          enabledIds.has(higher.id),
      );
      if (replacedLowerChecked || replacingHigher) {
        const refEntry = enabledEntries.find(
          (b) => b.id === c.replacesConversionId || b.id === replacingHigher?.id,
        );
        ensureCheckedBuff(
          c.id,
          role,
          refEntry?.stacks ?? (c.maxStacks > 1 ? c.maxStacks : undefined),
        );
      }
    }

    // Sync hero catalog buffs (unlocking/locking hb-* buffs + updating c1MaxStacks/c4MaxStacks)
    const heroCatalogEntry = getHeroTeamBuffCatalog().find((h) => h.heroId === member.heroId);
    if (heroCatalogEntry) {
      const exclusiveWinner = new Map<string, string>();
      for (const buff of heroCatalogEntry.buffs) {
        if (buff.injectMode === 'conversion') continue;
        const gradeReq = buff.grade ?? 0;
        if (gradeReq > clamped) continue;
        if (buff.mutuallyExclusiveGroup) {
          const prevId = exclusiveWinner.get(buff.mutuallyExclusiveGroup);
          const prevBuff = prevId ? heroCatalogEntry.buffs.find((x) => x.id === prevId) : undefined;
          if (!prevBuff || gradeReq >= (prevBuff.grade ?? 0)) {
            exclusiveWinner.set(buff.mutuallyExclusiveGroup, buff.id);
          }
        }
      }

      for (const buff of heroCatalogEntry.buffs) {
        if (buff.injectMode === 'conversion') continue;
        const gradeReq = buff.grade ?? 0;
        const isUnlocked = gradeReq <= clamped;
        const wasUnlocked = gradeReq <= prevConstellation;
        const supersededByExclusive = Boolean(
          buff.mutuallyExclusiveGroup &&
            exclusiveWinner.get(buff.mutuallyExclusiveGroup) !== buff.id,
        );

        if (!isUnlocked || supersededByExclusive) {
          for (const b of teamConfig.value.checkedBuffs) {
            if (b.id === buff.id && (!b.sourceRole || b.sourceRole === role)) {
              b.enabled = false;
            }
          }
          continue;
        }

        const prevMax = getEffectiveBuffMaxStacks(buff, prevConstellation);
        const nextMax = getEffectiveBuffMaxStacks(buff, clamped);

        // Auto-enable newly unlocked constellation buffs (or exclusive fallback on downgrade)
        const wasSuperseded = Boolean(
          buff.mutuallyExclusiveGroup &&
            heroCatalogEntry.buffs.some(
              (other) =>
                other.id !== buff.id &&
                other.mutuallyExclusiveGroup === buff.mutuallyExclusiveGroup &&
                (other.grade ?? 0) > gradeReq &&
                (other.grade ?? 0) <= prevConstellation &&
                (other.grade ?? 0) > clamped &&
                enabledIds.has(other.id),
            ),
        );
        if ((!wasUnlocked && isUnlocked) || wasSuperseded) {
          ensureCheckedBuff(buff.id, role, nextMax);
          continue;
        }

        // Update stack counts when c1MaxStacks / c4MaxStacks changes on an existing buff
        if (prevMax !== nextMax && nextMax !== undefined) {
          const existing = teamConfig.value.checkedBuffs.find(
            (b) => b.id === buff.id && (!b.sourceRole || b.sourceRole === role),
          );
          if (existing && existing.enabled) {
            if (
              existing.stacks === undefined ||
              existing.stacks === prevMax ||
              existing.stacks > nextMax
            ) {
              existing.stacks = nextMax;
            }
          }
        }
      }
    }
  }

  function enableTeammate(role: 'teammate1' | 'teammate2', heroId = '101003'): void {
    if (getMember(role)) return;
    const build = createDefaultHeroBuild(heroId);
    setMember(role, build);
    pruneStaleCheckedBuffsForRole(role);
    syncHeroBuffsForHero(role, heroId, build.constellation);
    activeRole.value = role;
  }

  function disableTeammate(role: 'teammate1' | 'teammate2'): void {
    const old = getMember(role);
    if (!old) return;
    setMember(role, null);
    pruneStaleCheckedBuffsForRole(role);
    if (activeRole.value === role) {
      activeRole.value = 'mainDps';
    }
  }

  function setPetId(role: TeamMemberRole, petId: string | null): void {
    const member = getMember(role);
    if (!member) return;
    removeCheckedBuffsByPrefix(role, ['conv-pet-', 'petAura:']);
    if (!petId) {
      member.pet = null;
      pruneStaleCheckedBuffsForRole(role);
      if (role === 'mainDps' && activeActor.value === 'pet') {
        activeActor.value = 'hero';
        selectedSkillId.value = heroSkillResults.value[0]?.skillId ?? '';
      }
      return;
    }

    if (member.pet) {
      member.pet = {
        ...member.pet,
        petId,
        skillLevels: {},
      };
    } else {
      member.pet = createDefaultPetBuild(petId);
    }
    pruneStaleCheckedBuffsForRole(role);
    const petConvs = resolvePetConversionDefsForPet(petId);
    for (const c of petConvs) {
      ensureCheckedBuff(c.id, role, c.maxStacks > 1 ? c.maxStacks : undefined);
    }
  }

  function setBugMode(mode: BugMode): void {
    teamConfig.value.bugMode = mode;
  }

  function toggleBugOverride(bugId: KnownBugId, value: boolean | undefined): void {
    if (!teamConfig.value.bugOverrides) {
      teamConfig.value.bugOverrides = {};
    }
    if (value === undefined) {
      delete teamConfig.value.bugOverrides[bugId];
    } else {
      teamConfig.value.bugOverrides[bugId] = value;
    }
  }

  function updateSkillLevel(payload: { actor: 'hero' | 'pet'; skillId: string; level: number }): void {
    if (payload.actor === 'hero') {
      if (!teamConfig.value.mainDps.skillLevels) {
        teamConfig.value.mainDps.skillLevels = {};
      }
      teamConfig.value.mainDps.skillLevels[payload.skillId] = payload.level;
    } else if (teamConfig.value.mainDps.pet) {
      if (!teamConfig.value.mainDps.pet.skillLevels) {
        teamConfig.value.mainDps.pet.skillLevels = {};
      }
      teamConfig.value.mainDps.pet.skillLevels[payload.skillId] = payload.level;
    }

    for (const entry of comboEntries.value) {
      if (!entry.specialAction && entry.actor === payload.actor && entry.skillId === payload.skillId) {
        entry.skillLevel = payload.level;
      }
    }
  }

  function updateSkillOverride(payload: {
    skillId: string;
    override: SkillOverrideInput | undefined;
  }): void {
    if (payload.override === undefined) {
      delete skillOverrides.value[payload.skillId];
    } else {
      skillOverrides.value[payload.skillId] = { ...payload.override };
    }
    for (const entry of comboEntries.value) {
      if (!entry.specialAction && entry.skillId === payload.skillId) {
        entry.override = payload.override ? { ...payload.override } : undefined;
      }
    }
  }

  function setActiveActor(actor: 'hero' | 'pet'): void {
    if (actor === 'pet' && !teamConfig.value.mainDps.pet) return;
    activeActor.value = actor;
    if (actor === 'pet') {
      if (!petSkillResults.value.some((s) => s.skillId === selectedSkillId.value)) {
        selectedSkillId.value = petSkillResults.value[0]?.skillId ?? '';
      }
    } else {
      if (!heroSkillResults.value.some((s) => s.skillId === selectedSkillId.value)) {
        selectedSkillId.value = heroSkillResults.value[0]?.skillId ?? '';
      }
    }
  }

  function setSelectedSegment(segmentId: string | null): void {
    selectedSegmentId.value = segmentId;
  }

  function setSegmentOverdriveConfig(
    skillId: string,
    segmentId: string,
    opts: { element?: ElementName; stacks?: number },
  ): void {
    const bySkill = { ...(segmentOverdriveSelections.value[skillId] ?? {}) };
    bySkill[segmentId] = {
      ...(bySkill[segmentId] ?? {}),
      ...(opts.element !== undefined ? { element: opts.element } : {}),
      ...(opts.stacks !== undefined ? { stacks: Math.max(1, Math.min(5, Math.trunc(opts.stacks))) } : {}),
    };
    segmentOverdriveSelections.value = {
      ...segmentOverdriveSelections.value,
      [skillId]: bySkill,
    };
  }

  function buildComboEntryFromSegment(
    skillId: string,
    segmentId: string,
    opts?: {
      count?: number;
      includeTriggeredOverdrive?: boolean;
      overdriveElement?: ElementName;
      overdriveMarkStacks?: number;
      overdriveIncludeFollowup?: boolean;
    },
  ): ComboEntry | null {
    const skillItem = heroSkillResults.value.find((s) => s.skillId === skillId);
    const segItem = skillItem?.segments.find((s) => s.segment.id === segmentId);
    if (!skillItem || !segItem) return null;

    const savedSel = segmentOverdriveSelections.value[skillId]?.[segmentId];
    const hasTrigger = Boolean(segItem.segment.overdriveTrigger);
    const includeOd = opts?.includeTriggeredOverdrive ?? false;

    return {
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId,
      skillLevel: skillItem.level,
      groupIndices: [...segItem.segment.groupIndices],
      groupHitCounts: { ...segItem.segment.groupHitCounts },
      segmentId: segItem.segment.id,
      segmentLabel: segItem.segment.label,
      count: Math.max(1, opts?.count ?? 1),
      ...(skillOverrides.value[skillId] ? { override: { ...skillOverrides.value[skillId] } } : {}),
      ...(hasTrigger && includeOd
        ? {
            includeTriggeredOverdrive: true,
            ...(opts?.overdriveElement ?? savedSel?.element
              ? { overdriveElement: opts?.overdriveElement ?? savedSel?.element }
              : {}),
            overdriveMarkStacks:
              opts?.overdriveMarkStacks ??
              savedSel?.stacks ??
              segItem.segment.overdriveTrigger!.defaultMarkStacks,
            ...(opts?.overdriveIncludeFollowup !== undefined
              ? { overdriveIncludeFollowup: opts.overdriveIncludeFollowup }
              : {}),
          }
        : {}),
    };
  }

  function addSegmentComboEntry(
    skillId: string,
    segmentId: string,
    opts?: {
      count?: number;
      includeTriggeredOverdrive?: boolean;
      overdriveElement?: ElementName;
      overdriveMarkStacks?: number;
      overdriveIncludeFollowup?: boolean;
    },
  ): ComboEntry | null {
    const entry = buildComboEntryFromSegment(skillId, segmentId, opts);
    if (!entry) return null;
    comboEntries.value.push(entry);
    return entry;
  }

  function addStandaloneOverdriveComboEntry(
    action: 'overdriveBurst' | 'fireOverdriveBurn' | 'lightMarkPeriodic' | 'lightOverdriveTrue',
    opts?: { element?: ElementName; stacks?: number; count?: number },
  ): ComboEntry {
    const heroElems = resolveHeroElements(teamConfig.value.mainDps.heroId);
    const defaultElem = (heroElems.find((e) => e !== '无') as ElementName | undefined) ?? '火';
    const element: ElementName =
      action === 'fireOverdriveBurn'
        ? '火'
        : action === 'lightMarkPeriodic' || action === 'lightOverdriveTrue'
          ? '光'
          : (opts?.element ?? defaultElem);
    const stacks = Math.max(1, Math.min(5, Math.trunc(opts?.stacks ?? 5)));
    const entry: ComboEntry = {
      id: generateId('combo'),
      actor: 'hero',
      memberRole: 'mainDps',
      skillId: `__special_${action}`,
      skillLevel: 1,
      count: Math.max(1, opts?.count ?? 1),
      specialAction: action,
      specialElement: element,
      specialStacks: stacks,
    };
    comboEntries.value.push(entry);
    return entry;
  }

  function applyMainDpsLoadout(
    equips: Partial<Record<EquipSlot, EquipSlotConfig>>,
    soul: SoulConfig | null,
  ): void {
    teamConfig.value.mainDps.equips = cloneDeep(equips);
    teamConfig.value.mainDps.soul = soul ? cloneDeep(soul) : null;
    pruneStaleCheckedBuffsForRole('mainDps');
  }

  function captureCompareSnapshot(customLabel?: string): CompareSnapshot {
    const hero = getHero(teamConfig.value.mainDps.heroId);
    const heroName = hero?.name ?? teamConfig.value.mainDps.heroId;
    const panel = teamResolution.value.heroes.mainDps!;
    const selected = selectedSkillItem.value;
    const segItem = selectedSegmentItem.value;
    const presetName = presetStore.activePreset.name;
    const defaultLabel = presetName.startsWith(heroName)
      ? presetName
      : `${heroName} · ${presetName}`;
    const label = customLabel?.trim() || defaultLabel;

    return {
      id: generateId('cmp'),
      label,
      capturedAt: new Date().toISOString(),
      heroId: teamConfig.value.mainDps.heroId,
      heroName,
      teamConfig: cloneDeep(teamConfig.value),
      enemyConfig: cloneDeep(enemyConfig.value),
      panel: cloneDeep(panel),
      selectedSkillName: selected
        ? segItem
          ? `${selected.skillName} · ${segItem.segment.label}`
          : selected.skillName
        : '未选择技能',
      selectedSkillResult: segItem
        ? cloneDeep(segItem.result)
        : selected
          ? cloneDeep(selected.result)
          : null,
      comboResult: cloneDeep(comboResult.value),
      activeSetCounts: { ...teamResolution.value.mainDpsSetCounts },
      activeAffixLevels: { ...teamResolution.value.mainDpsAffixLevels },
    };
  }

  function sendToCompare(slot: 'A' | 'B', customLabel?: string): CompareSnapshot {
    const snap = captureCompareSnapshot(customLabel);
    presetStore.setCompareSlot(slot, snap);
    return snap;
  }

  function applyCompareSnapshot(slot: 'A' | 'B'): boolean {
    const snap = slot === 'A' ? presetStore.compareSlotA : presetStore.compareSlotB;
    if (!snap) return false;
    isHydrating = true;
    const nextTeam = cloneDeep(snap.teamConfig);
    nextTeam.checkedBuffs = pruneStaleCheckedBuffsForTeam(nextTeam);
    teamConfig.value = nextTeam;
    enemyConfig.value = cloneDeep(snap.enemyConfig);
    const hero = getHero(nextTeam.mainDps.heroId);
    const activeSkills = hero?.skills.filter((s) => !s.id.endsWith('61') && !s.id.endsWith('62')) ?? [];
    activeActor.value = 'hero';
    if (!activeSkills.some((s) => s.id === selectedSkillId.value)) {
      selectedSkillId.value = activeSkills[0]?.id ?? '';
    }
    comboEntries.value = createDefaultComboForHero(nextTeam.mainDps.heroId);
    isHydrating = false;
    syncToPreset();
    return true;
  }

  return {
    activeRole,
    activeMember,
    teamConfig,
    enemyConfig,
    activeActor,
    selectedSkillId,
    selectedSegmentId,
    segmentOverdriveSelections,
    skillOverrides,
    comboEntries,
    teamResolution,
    heroSkillResults,
    petSkillResults,
    resolvedComboEntries,
    comboResult,
    selectedSkillItem,
    selectedSegmentItem,
    marginalGains,
    allOverdriveElements: ALL_OVERDRIVE_ELEMENTS,
    setHeroId,
    setMemberEquips,
    setMemberSoul,
    pruneStaleCheckedBuffsForRole,
    setSelectedSegment,
    setSegmentOverdriveConfig,
    buildComboEntryFromSegment,
    addSegmentComboEntry,
    addStandaloneOverdriveComboEntry,
    updateMemberConstellation,
    enableTeammate,
    disableTeammate,
    setPetId,
    setBugMode,
    toggleBugOverride,
    updateSkillLevel,
    updateSkillOverride,
    setActiveActor,
    applyMainDpsLoadout,
    captureCompareSnapshot,
    sendToCompare,
    applyCompareSnapshot,
  };
});
