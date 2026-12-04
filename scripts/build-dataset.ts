import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import type {
  AffixData,
  AttributesDataset,
  DatasetMeta,
  EnemiesDataset,
  EnemyData,
  EnemyLevelTuple,
  EquipData,
  EquipSetData,
  EquipsDataset,
  FoodData,
  FoodsDataset,
  HeroData,
  HeroSkillData,
  HeroSkillGroup,
  HeroSkillGroupHitMeta,
  HeroTeamBuffGroup,
  OverridesDataset,
  PendingSkillSummaryItem,
  PetBattleSkill,
  PetData,
  PetPulseBonus,
  PetSkillGroup,
  PetsDataset,
  SkillConditionalBranch,
  SkillSegmentOverrideBlock,
  SoulData,
  SoulsDataset,
  VerificationStatus,
} from '../src/data/types.ts';
import type {
  RawCatalogFile,
  RawCatalogItem,
  RawEnemyDetail,
  RawHeroDetail,
  RawHeroLoadout,
  RawPetAttributeModel,
  RawPetDetail,
  RawSkillNativeGroup,
} from './types-raw.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT_DIR = resolve(__dirname, '..');
const RAW_CACHE_DIR = resolve(ROOT_DIR, 'data', 'raw-cache');
const OVERRIDES_DIR = resolve(ROOT_DIR, 'data', 'overrides');
const GENERATED_DIR = resolve(ROOT_DIR, 'src', 'data', 'generated');

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`[build-dataset] Assertion failed: ${message}`);
  }
}

function readGzipJson<T>(relPath: string): T {
  const fullPath = resolve(RAW_CACHE_DIR, relPath);
  assert(existsSync(fullPath), `Missing cached raw file: ${fullPath}. Run "npm run sync-data" first.`);
  const raw = gunzipSync(readFileSync(fullPath)).toString('utf8');
  return JSON.parse(raw) as T;
}

function readOverrideJson<T extends Record<string, unknown>>(filename: string): T {
  const fullPath = resolve(OVERRIDES_DIR, filename);
  assert(existsSync(fullPath), `Missing override file: ${fullPath}`);
  const parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as unknown;
  assert(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed), `${filename} must be a JSON object`);
  return parsed as T;
}

function readGeneratedJson<T>(filename: string): T {
  const fullPath = resolve(GENERATED_DIR, filename);
  assert(existsSync(fullPath), `Missing canonical generated file: ${fullPath}. Run full build-dataset first.`);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as T;
}

function extractGroupHitMeta(g: RawSkillNativeGroup): {
  rawHitsDeduped: HeroSkillGroupHitMeta[];
  formIndexes: number[];
  hitCount: number;
  hitCountSource: 'hits' | 'formWindows' | 'default';
} {
  const rawHitsDeduped: HeroSkillGroupHitMeta[] = [];
  const seenHitKeys = new Set<string>();
  for (const h of g.hits ?? []) {
    if (!h || typeof h.count !== 'number' || h.count <= 0) continue;
    const key = `${h.playerId ?? ''}:${h.count}:${h.confirmed ? 1 : 0}`;
    if (seenHitKeys.has(key)) continue;
    seenHitKeys.add(key);
    rawHitsDeduped.push({
      ...(typeof h.playerId === 'number' ? { playerId: h.playerId } : {}),
      count: h.count,
      ...(h.confirmed !== undefined ? { confirmed: h.confirmed } : {}),
    });
  }

  const fwList = Array.isArray(g.nativeEvidence?.formWindows) ? g.nativeEvidence.formWindows : [];
  const formIndexes = [
    ...new Set(
      fwList
        .map((w) => w?.formIndex)
        .filter((fi): fi is number => typeof fi === 'number' && Number.isFinite(fi)),
    ),
  ].sort((a, b) => a - b);

  let primaryFwCount = 0;
  if (fwList.length > 0) {
    const firstPsi = fwList[0]?.playerSkillId ?? '';
    const firstFi = fwList[0]?.formIndex ?? 0;
    primaryFwCount = fwList.filter(
      (w) => (w?.playerSkillId ?? '') === firstPsi && (w?.formIndex ?? 0) === firstFi,
    ).length;
  }

  const hitCount =
    rawHitsDeduped.length > 0
      ? rawHitsDeduped[0].count
      : primaryFwCount > 0
        ? primaryFwCount
        : 1;
  const hitCountSource: 'hits' | 'formWindows' | 'default' =
    rawHitsDeduped.length > 0
      ? 'hits'
      : primaryFwCount > 0
        ? 'formWindows'
        : 'default';

  return { rawHitsDeduped, formIndexes, hitCount, hitCountSource };
}

function parseRarity(label: string | undefined): number {
  if (!label) return 0;
  const match = label.match(/(\d+)\s*星/);
  return match ? Number(match[1]) : 0;
}

function normalizeStatus(raw: string | undefined): VerificationStatus {
  if (raw === 'verified' || raw === 'partial' || raw === 'pending' || raw === 'no-direct-damage') {
    return raw;
  }
  return 'pending';
}

/**
 * Normalize an ordered list of element names:
 * - preserves primary-first order and deduplicates
 * - drops placeholder '无' when an actual element exists (e.g. single-element hero 副属性='无'),
 *   keeping ['无'] only when the entity is genuinely neutral.
 */
function normalizeElementNames(rawNames: readonly string[]): string[] {
  const deduped: string[] = [];
  for (const raw of rawNames) {
    const trimmed = raw.trim();
    if (trimmed && !deduped.includes(trimmed)) {
      deduped.push(trimmed);
    }
  }
  if (deduped.length === 0) return [];
  const nonNeutral = deduped.filter((name) => name !== '无');
  return nonNeutral.length > 0 ? nonNeutral : ['无'];
}

function resolveHeroElements(
  item: RawCatalogItem,
  detail: RawHeroDetail,
  elementNamesRaw: Record<string, string>,
  elementIdByName: Map<string, string>,
): { elementIds: string[]; elementNames: string[] } {
  const primaryAttr = detail.attributes?.find((a) => a.label === '主属性')?.value;
  const secondaryAttr = detail.attributes?.find((a) => a.label === '副属性')?.value;
  const attrInputs = [primaryAttr, secondaryAttr].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const fromAttrs = normalizeElementNames(attrInputs);
  const fromFacets = normalizeElementNames(item.facets?.['元素'] ?? []);

  if (fromAttrs.length > 0 && fromFacets.length > 0) {
    assert(
      fromAttrs.length === fromFacets.length && fromAttrs.every((name, idx) => name === fromFacets[idx]),
      `Hero ${item.id} (${item.title}) element mismatch between attributes (${fromAttrs.join('/')}) and facets (${fromFacets.join('/')})`,
    );
  }

  const elemNames = fromAttrs.length > 0 ? fromAttrs : fromFacets;
  assert(
    elemNames.length >= 1 && elemNames.length <= 2,
    `Hero ${item.id} (${item.title}) expected 1-2 elements, got ${JSON.stringify(elemNames)}`,
  );
  if (elemNames.length > 1) {
    assert(
      !elemNames.includes('无'),
      `Hero ${item.id} (${item.title}) cannot combine '无' with another element: ${JSON.stringify(elemNames)}`,
    );
  }

  const elementIds = elemNames.map((name) => {
    const eid = elementIdByName.get(name);
    assert(
      eid !== undefined && elementNamesRaw[eid] === name,
      `Hero ${item.id} (${item.title}) has unknown element name '${name}'`,
    );
    return eid;
  });

  return { elementIds, elementNames: elemNames };
}

function validateOverrides(overrides: OverridesDataset): {
  statConversionsCount: number;
  knownBugsCount: number;
  pdfVersion: string;
} {
  // 1. Pet bond feedback
  const bond = overrides.petBondFeedback;
  const heroFeedback = bond.heroFeedback as Record<string, unknown> | undefined;
  assert(heroFeedback && typeof heroFeedback === 'object', 'pet-bond-feedback.json must define heroFeedback');
  const perLevel = heroFeedback.perLevel as Record<string, number> | undefined;
  assert(
    perLevel && perLevel['1'] === 10 && perLevel['3'] === 2 && perLevel['5'] === 40 && perLevel['229'] === 5,
    'pet-bond-feedback.json heroFeedback.perLevel must be +10 ATK / +2 DEF / +40 HP / +5 Overdrive',
  );
  const bondLevels = heroFeedback.levels as unknown[];
  assert(Array.isArray(bondLevels) && bondLevels.length === 10, 'pet-bond-feedback.json must define Lv1~10');
  const petInheritance = bond.petInheritance as Record<string, unknown> | undefined;
  assert(
    petInheritance && petInheritance.excludeBondFeedback === true,
    'pet-bond-feedback.json petInheritance.excludeBondFeedback must be true',
  );
  const inheritedAttrIds = petInheritance.inheritedAttrIds as unknown;
  assert(
    Array.isArray(inheritedAttrIds) &&
      inheritedAttrIds.length === 3 &&
      ['1', '3', '5'].every((id) => inheritedAttrIds.map(String).includes(id)),
    'pet-bond-feedback.json petInheritance.inheritedAttrIds must be strictly ["1", "3", "5"]',
  );

  // 2. Pet pulse stage routing
  const pulse = overrides.petPulseStage;
  const routing = pulse.routing as Record<string, Record<string, unknown>> | undefined;
  assert(routing && routing.standard && routing.arena, 'pet-pulse-stage.json must define routing.standard and routing.arena');
  const stage1Ids = routing.standard.pulseIdsToStage1 as unknown;
  assert(
    Array.isArray(stage1Ids) && ['2001', '2003', '2005'].every((id) => stage1Ids.map(String).includes(id)),
    'pet-pulse-stage.json must route 2001, 2003, 2005 to stage 1 in standard mode',
  );
  const arenaStage1RemainIds = routing.arena.stage1RemainAttrIds as unknown;
  assert(
    Array.isArray(arenaStage1RemainIds) && ['7', '229', '230', '231'].every((id) => arenaStage1RemainIds.map(String).includes(id)),
    'pet-pulse-stage.json must keep 7, 229, 230, 231 at stage 1 in arena mode',
  );
  const arenaKeptStage2Ids = routing.arena.pulseIdsKeptStage2 as unknown;
  assert(
    Array.isArray(arenaKeptStage2Ids) && ['2001', '2003', '2005'].every((id) => arenaKeptStage2Ids.map(String).includes(id)),
    'pet-pulse-stage.json must keep 2001, 2003, 2005 at stage 2 in arena mode',
  );
  const skillCorrection = pulse.skillLevelCorrection as Record<string, unknown> | undefined;
  assert(
    skillCorrection && skillCorrection.cumulativePulseSkillLevels === 4 && skillCorrection.maxSkillLevel === 5,
    'pet-pulse-stage.json must specify +4 skill level correction (Lv1->Lv5)',
  );

  // 3. Stat conversions (88 = 14 hero + 74 pet, 6 bugs)
  const sc = overrides.statConversions;
  const heroConversions = sc.heroConversions as Array<Record<string, unknown>> | undefined;
  const petConversions = sc.petConversions as Array<Record<string, unknown>> | undefined;
  assert(Array.isArray(heroConversions) && heroConversions.length === 14, `Expected 14 heroConversions, got ${Array.isArray(heroConversions) ? heroConversions.length : 'none'}`);
  assert(Array.isArray(petConversions) && petConversions.length === 74, `Expected 74 petConversions, got ${Array.isArray(petConversions) ? petConversions.length : 'none'}`);

  const liveBugs = sc.liveBugs as Array<Record<string, unknown>> | undefined;
  assert(Array.isArray(liveBugs) && liveBugs.length === 6, `Expected 6 liveBugs, got ${Array.isArray(liveBugs) ? liveBugs.length : 'none'}`);
  for (const bug of liveBugs) {
    assert(bug.liveBehavior && typeof bug.liveBehavior === 'object', `Known bug ${String(bug.id)} must define liveBehavior`);
    assert(bug.fixedBehavior && typeof bug.fixedBehavior === 'object', `Known bug ${String(bug.id)} must define fixedBehavior`);
  }

  // 4. Skill overrides
  const sk = overrides.skillOverrides;
  const xiaer = sk.xiaerHeavy2Hit3 as Record<string, unknown> | undefined;
  assert(xiaer && xiaer.heroId === '109002' && xiaer.skillId === '10900201', 'skill-overrides.json must define xiaerHeavy2Hit3 for hero 109002');
  assert(Array.isArray(xiaer.levels) && xiaer.levels.length === 12, 'xiaerHeavy2Hit3 must define 12 levels');
  const odRouting = sk.overdriveAndMarkRouting as Record<string, unknown> | undefined;
  assert(odRouting && odRouting.fireOverdriveBurn && odRouting.lightMarkPeriodic, 'skill-overrides.json must define fireOverdriveBurn and lightMarkPeriodic');

  const segOverrides = sk.skillSegmentOverrides as Record<string, SkillSegmentOverrideBlock> | undefined;
  assert(
    segOverrides && typeof segOverrides === 'object' && !Array.isArray(segOverrides) && Object.keys(segOverrides).length > 0,
    'skill-overrides.json must define non-empty skillSegmentOverrides',
  );
  for (const [skillId, block] of Object.entries(segOverrides)) {
    assert(Array.isArray(block.segments) && block.segments.length > 0, `skillSegmentOverrides[${skillId}] must define segments[]`);
    const seenSegIds = new Set<string>();
    const seenSynthIndices = new Set<number>();
    for (const seg of block.segments) {
      assert(typeof seg.id === 'string' && seg.id.length > 0, `skillSegmentOverrides[${skillId}] segment missing id`);
      assert(!seenSegIds.has(seg.id), `skillSegmentOverrides[${skillId}] duplicate segment id '${seg.id}'`);
      seenSegIds.add(seg.id);
      const hasGroups = Array.isArray(seg.groupIndices) && seg.groupIndices.length > 0;
      const hasSynth = Array.isArray(seg.syntheticHits) && seg.syntheticHits.length > 0;
      assert(hasGroups || hasSynth, `skillSegmentOverrides[${skillId}].${seg.id} must define groupIndices or syntheticHits`);
      if (seg.scalePerLvOverride !== undefined) {
        assert(
          typeof seg.scalePerLvOverride === 'number' && Number.isFinite(seg.scalePerLvOverride) && seg.scalePerLvOverride >= 0,
          `skillSegmentOverrides[${skillId}].${seg.id} invalid scalePerLvOverride`,
        );
      }
      if (seg.syntheticHits) {
        for (const sh of seg.syntheticHits) {
          assert(typeof sh.label === 'string' && sh.label.length > 0, `skillSegmentOverrides[${skillId}].${seg.id} syntheticHit missing label`);
          assert(typeof sh.lv1Pct === 'number' && sh.lv1Pct > 0, `skillSegmentOverrides[${skillId}].${seg.id} syntheticHit '${sh.label}' invalid lv1Pct`);
          if (sh.groupIndex !== undefined) {
            assert(
              Number.isInteger(sh.groupIndex) && sh.groupIndex < 0,
              `skillSegmentOverrides[${skillId}].${seg.id} syntheticHit '${sh.label}' groupIndex must be a negative integer`,
            );
            assert(
              !seenSynthIndices.has(sh.groupIndex),
              `skillSegmentOverrides[${skillId}] duplicate synthetic groupIndex ${sh.groupIndex}`,
            );
            seenSynthIndices.add(sh.groupIndex);
          }
          if (sh.hitCount !== undefined) {
            assert(Number.isInteger(sh.hitCount) && sh.hitCount > 0, `skillSegmentOverrides[${skillId}].${seg.id} syntheticHit '${sh.label}' invalid hitCount`);
          }
        }
      }
    }
  }

  const condBranches = sk.skillConditionalBranches as SkillConditionalBranch[] | undefined;
  assert(Array.isArray(condBranches), 'skill-overrides.json must define skillConditionalBranches[]');
  const seenBranchIds = new Set<string>();
  for (const br of condBranches) {
    assert(typeof br.id === 'string' && br.id.length > 0, 'skillConditionalBranches entry missing id');
    assert(!seenBranchIds.has(br.id), `Duplicate skillConditionalBranches id '${br.id}'`);
    seenBranchIds.add(br.id);
    assert(typeof br.heroId === 'string' && br.heroId.length > 0, `Branch ${br.id} missing heroId`);
    assert(typeof br.skillId === 'string' && br.skillId.length > 0, `Branch ${br.id} missing skillId`);
    const mode = br.mode ?? 'toggle';
    assert(mode === 'toggle' || mode === 'choice', `Branch ${br.id} invalid mode '${String(br.mode)}'`);
    if (mode === 'choice') {
      assert(Array.isArray(br.choices) && br.choices.length > 0, `Choice branch ${br.id} must define choices[]`);
    }
  }

  // 5. Buff catalog
  const bc = overrides.buffCatalog;
  assert(Array.isArray(bc.heroTeamBuffs) && bc.heroTeamBuffs.length === 23, 'buff-catalog.json must cover 23 heroes');
  const seenHeroBuffIds = new Set<string>();
  for (const heroGroup of bc.heroTeamBuffs as HeroTeamBuffGroup[]) {
    assert(typeof heroGroup.heroId === 'string' && heroGroup.heroId.length > 0, 'buff-catalog heroTeamBuffs entry missing heroId');
    assert(Array.isArray(heroGroup.buffs), `buff-catalog hero ${heroGroup.heroId} missing buffs[]`);
    for (const buff of heroGroup.buffs) {
      assert(typeof buff.id === 'string' && buff.id.length > 0, `buff-catalog hero ${heroGroup.heroId} buff missing id`);
      assert(!seenHeroBuffIds.has(buff.id), `buff-catalog duplicate hero buff id '${buff.id}'`);
      seenHeroBuffIds.add(buff.id);
      assert(typeof buff.name === 'string' && buff.name.length > 0, `buff-catalog buff ${buff.id} missing name`);
    }
  }
  assert(Array.isArray(bc.equipmentSets) && bc.equipmentSets.length === 10, 'buff-catalog.json must cover 10 equip sets');
  assert(Array.isArray(bc.equipmentAffixes) && bc.equipmentAffixes.length === 23, 'buff-catalog.json must cover 23 equip affixes');
  assert(Array.isArray(bc.souls) && bc.souls.length === 77, 'buff-catalog.json must cover 77 souls');

  const sourceText = String(sc.source ?? bond.source ?? sk.source ?? '');
  const verMatch = sourceText.match(/v\d+\.\d+/);
  const pdfVersion = verMatch ? verMatch[0] : 'v2.11';

  return {
    statConversionsCount: heroConversions.length + petConversions.length,
    knownBugsCount: liveBugs.length,
    pdfVersion,
  };
}

function validateOverrideReferentialIntegrity(
  overrides: OverridesDataset,
  heroes: HeroData[],
  petIds: Set<string>,
  setIds: Set<string>,
  affixIds: Set<string>,
  soulIds: Set<string>,
): void {
  const heroIds = new Set(heroes.map((h) => h.id));
  const heroById = new Map(heroes.map((h) => [h.id, h]));
  const skillLookup = new Map<string, { hero: HeroData; skill: HeroSkillData; groupIndices: Set<number> }>();
  for (const h of heroes) {
    for (const sk of h.skills) {
      skillLookup.set(sk.id, {
        hero: h,
        skill: sk,
        groupIndices: new Set(sk.groups.map((g) => g.index)),
      });
    }
  }

  const sc = overrides.statConversions;
  for (const hc of sc.heroConversions as Array<Record<string, unknown>>) {
    assert(heroIds.has(String(hc.heroId)), `stat-conversions heroId ${String(hc.heroId)} not found in canonical heroes`);
  }
  for (const pc of sc.petConversions as Array<Record<string, unknown>>) {
    assert(petIds.has(String(pc.petId)), `stat-conversions petId ${String(pc.petId)} not found in canonical pets`);
  }

  const sk = overrides.skillOverrides;
  const segOverrides = (sk.skillSegmentOverrides ?? {}) as Record<string, SkillSegmentOverrideBlock>;
  for (const [skillId, block] of Object.entries(segOverrides)) {
    const entry = skillLookup.get(skillId);
    assert(entry, `skillSegmentOverrides skillId ${skillId} not found in canonical heroes`);
    const segIdSet = new Set(block.segments.map((s) => s.id));
    for (const seg of block.segments) {
      for (const idx of seg.groupIndices ?? []) {
        if (idx >= 0) {
          assert(
            entry.groupIndices.has(idx),
            `skillSegmentOverrides[${skillId}].${seg.id} groupIndex ${idx} not found in skill groups`,
          );
        }
      }
      if (seg.groupHitCounts) {
        for (const [k, count] of Object.entries(seg.groupHitCounts)) {
          const idx = Number(k);
          assert(Number.isInteger(count) && count > 0, `skillSegmentOverrides[${skillId}].${seg.id} groupHitCounts[${k}] must be positive integer`);
          if (idx >= 0) {
            assert(
              entry.groupIndices.has(idx),
              `skillSegmentOverrides[${skillId}].${seg.id} groupHitCounts key ${k} not found in skill groups`,
            );
          }
        }
      }
      if (seg.scaleFromSkillId) {
        const refEntry = skillLookup.get(seg.scaleFromSkillId);
        assert(refEntry, `skillSegmentOverrides[${skillId}].${seg.id} scaleFromSkillId ${seg.scaleFromSkillId} not found`);
        assert(
          refEntry.hero.id === entry.hero.id,
          `skillSegmentOverrides[${skillId}].${seg.id} scaleFromSkillId ${seg.scaleFromSkillId} belongs to ${refEntry.hero.id}, expected ${entry.hero.id}`,
        );
        if (seg.scaleFromGroupMap) {
          for (const [srcKey, targetIdx] of Object.entries(seg.scaleFromGroupMap)) {
            const srcIdx = Number(srcKey);
            assert(
              entry.groupIndices.has(srcIdx),
              `skillSegmentOverrides[${skillId}].${seg.id} scaleFromGroupMap source group ${srcKey} not found`,
            );
            assert(
              refEntry.groupIndices.has(targetIdx),
              `skillSegmentOverrides[${skillId}].${seg.id} scaleFromGroupMap target group ${targetIdx} not found in ${seg.scaleFromSkillId}`,
            );
          }
        }
      }
    }
    if (block.summarySets) {
      for (const ss of block.summarySets) {
        for (const refSegId of ss.segmentIds) {
          assert(
            segIdSet.has(refSegId),
            `skillSegmentOverrides[${skillId}] summarySet '${ss.id}' references unknown segmentId '${refSegId}'`,
          );
        }
      }
    }
  }

  const condBranches = (sk.skillConditionalBranches ?? []) as SkillConditionalBranch[];
  for (const br of condBranches) {
    const entry = skillLookup.get(br.skillId);
    assert(entry, `skillConditionalBranches[${br.id}] skillId ${br.skillId} not found in canonical heroes`);
    assert(
      entry.hero.id === br.heroId,
      `skillConditionalBranches[${br.id}] heroId ${br.heroId} mismatches owner ${entry.hero.id}`,
    );
    const checkGroupIdx = (idx: number, field: string) => {
      assert(
        entry.groupIndices.has(idx),
        `skillConditionalBranches[${br.id}] ${field} groupIndex ${idx} not found in skill ${br.skillId}`,
      );
    };
    const checkReplacements = (repl?: Record<string, number>, field = 'groupReplacements') => {
      if (!repl) return;
      for (const [fromStr, toIdx] of Object.entries(repl)) {
        checkGroupIdx(Number(fromStr), `${field} key`);
        checkGroupIdx(toIdx, `${field} target`);
      }
    };
    const checkExtras = (extras?: number[], hitCounts?: Record<string, number>, lv1Overrides?: Record<string, number>, prefix = '') => {
      for (const idx of extras ?? []) checkGroupIdx(idx, `${prefix}extraGroupIndices`);
      for (const k of Object.keys(hitCounts ?? {})) checkGroupIdx(Number(k), `${prefix}extraGroupHitCounts`);
      for (const k of Object.keys(lv1Overrides ?? {})) checkGroupIdx(Number(k), `${prefix}groupLv1PctOverrides`);
    };
    checkReplacements(br.groupReplacements);
    checkExtras(br.extraGroupIndices, br.extraGroupHitCounts);
    for (const opt of br.choices ?? []) {
      checkReplacements(opt.groupReplacements, `choices[${opt.value}].groupReplacements`);
      checkExtras(opt.extraGroupIndices, opt.extraGroupHitCounts, opt.groupLv1PctOverrides, `choices[${opt.value}].`);
    }
  }

  const bc = overrides.buffCatalog;
  for (const h of bc.heroTeamBuffs as HeroTeamBuffGroup[]) {
    const hero = heroById.get(String(h.heroId));
    assert(hero, `buff-catalog heroId ${String(h.heroId)} not found in canonical heroes`);
    const heroSkillIds = new Set(hero.skills.map((s) => s.id));
    for (const buff of h.buffs) {
      const checkBaseMult = (bm?: { skillIds?: string[] }, label = buff.id) => {
        for (const sid of bm?.skillIds ?? []) {
          assert(heroSkillIds.has(sid), `buff-catalog buff ${label} baseMultBonus.skillId ${sid} not found on hero ${hero.id}`);
        }
      };
      checkBaseMult(buff.baseMultBonus);
      for (const ef of buff.effects ?? []) {
        checkBaseMult(ef.baseMultBonus, `${buff.id}.effects`);
      }
    }
  }
  for (const s of bc.equipmentSets as Array<Record<string, unknown>>) {
    assert(setIds.has(String(s.setId ?? s.id)), `buff-catalog setId ${String(s.setId ?? s.id)} not found in canonical sets`);
  }
  for (const a of bc.equipmentAffixes as Array<Record<string, unknown>>) {
    assert(affixIds.has(String(a.entryId ?? a.affixId ?? a.id)), `buff-catalog affix entryId ${String(a.entryId ?? a.affixId ?? a.id)} not found in canonical affixes`);
  }
  for (const sl of bc.souls as Array<Record<string, unknown>>) {
    assert(soulIds.has(String(sl.soulId ?? sl.id)), `buff-catalog soulId ${String(sl.soulId ?? sl.id)} not found in canonical souls`);
  }
}

function loadAndValidateOverrides(): {
  overrides: OverridesDataset;
  overrideMeta: ReturnType<typeof validateOverrides>;
} {
  console.log('[build-dataset] Reading and validating data/overrides/...');
  const overrides: OverridesDataset = {
    petBondFeedback: readOverrideJson('pet-bond-feedback.json'),
    petPulseStage: readOverrideJson('pet-pulse-stage.json'),
    statConversions: readOverrideJson('stat-conversions.json'),
    skillOverrides: readOverrideJson('skill-overrides.json'),
    buffCatalog: readOverrideJson('buff-catalog.json'),
  };
  const overrideMeta = validateOverrides(overrides);
  return { overrides, overrideMeta };
}

function writeJson(filename: string, data: unknown): void {
  mkdirSync(GENERATED_DIR, { recursive: true });
  const target = resolve(GENERATED_DIR, filename);
  writeFileSync(target, JSON.stringify(data), 'utf8');
}

function buildOverridesOnly(): void {
  const { overrides, overrideMeta } = loadAndValidateOverrides();
  console.log('[build-dataset] Validating overrides against canonical src/data/generated/*.json...');
  const heroesJson = readGeneratedJson<{ items: HeroData[] }>('heroes.json');
  const petsJson = readGeneratedJson<PetsDataset>('pets.json');
  const equipsJson = readGeneratedJson<EquipsDataset>('equips.json');
  const soulsJson = readGeneratedJson<SoulsDataset>('souls.json');

  validateOverrideReferentialIntegrity(
    overrides,
    heroesJson.items,
    new Set(petsJson.items.map((p) => p.id)),
    new Set(equipsJson.sets.map((s) => s.id)),
    new Set(equipsJson.affixes.map((a) => a.id)),
    new Set(soulsJson.items.map((s) => s.id)),
  );

  writeJson('overrides.json', overrides);

  const segOverrideCount = Object.keys((overrides.skillOverrides.skillSegmentOverrides ?? {}) as Record<string, unknown>).length;
  const branchCount = ((overrides.skillOverrides.skillConditionalBranches ?? []) as unknown[]).length;
  const heroBuffCount = (overrides.buffCatalog.heroTeamBuffs as HeroTeamBuffGroup[]).reduce((s, h) => s + h.buffs.length, 0);
  console.log(
    `[build-dataset] --overrides-only success! Wrote src/data/generated/overrides.json ` +
      `(skillSegmentOverrides=${segOverrideCount}, skillConditionalBranches=${branchCount}, ` +
      `heroTeamBuffs=${heroBuffCount}, statConversions=${overrideMeta.statConversionsCount}, knownBugs=${overrideMeta.knownBugsCount})`,
  );
}

function main(): void {
  if (process.argv.includes('--overrides-only')) {
    buildOverridesOnly();
    return;
  }

  console.log('[build-dataset] Reading cached wiki payloads...');
  const heroLoadout = readGzipJson<RawHeroLoadout>('hero-loadout.json.gz');
  const petModel = readGzipJson<RawPetAttributeModel>('pet-attribute-model.json.gz');
  const heroCat = readGzipJson<RawCatalogFile>('catalogs/hero.json.gz');
  const equipCat = readGzipJson<RawCatalogFile>('catalogs/equipment.json.gz');
  const soulCat = readGzipJson<RawCatalogFile>('catalogs/soulessence.json.gz');
  const petCat = readGzipJson<RawCatalogFile>('catalogs/pet.json.gz');
  const enemyCat = readGzipJson<RawCatalogFile>('catalogs/enemy.json.gz');
  const foodCat = readGzipJson<RawCatalogFile>('catalogs/food.json.gz');

  const { overrides, overrideMeta } = loadAndValidateOverrides();

  // 1. Attributes
  const elementNamesRaw = (equipCat.elementFacetSource?.elementNames ?? {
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
  }) as Record<string, string>;

  const elementIdByName = new Map<string, string>();
  for (const [eid, ename] of Object.entries(elementNamesRaw)) {
    assert(eid.length > 0 && ename.length > 0, `Invalid elementNames entry: ${eid} -> ${ename}`);
    elementIdByName.set(ename, eid);
  }
  for (const expectedId of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']) {
    assert(
      typeof elementNamesRaw[expectedId] === 'string' && elementNamesRaw[expectedId].length > 0,
      `Missing canonical element ID ${expectedId} in elementNames`,
    );
  }

  const heroAttrIdSet = new Set(heroLoadout.attributes.map((a) => a.id));
  const attributesDataset: AttributesDataset = {
    heroAttributes: heroLoadout.attributes.map((a) => ({
      id: a.id,
      name: a.name,
      ratio: Boolean(a.ratio),
      baseId: a.baseId ?? a.id,
      groupType: a.groupType ?? 0,
    })),
    petExtraAttributes: petModel.attributes
      .filter((a) => !heroAttrIdSet.has(a.id))
      .map((a) => ({
        id: a.id,
        name: a.name,
        ratio: Boolean(a.ratio),
        baseId: a.baseId ?? a.id,
        groupType: a.groupType ?? 0,
      })),
    sixDimensions: petModel.sixDimensions.map((d) => ({ id: d.id, name: d.name })),
    elementNames: elementNamesRaw,
  };
  assert(attributesDataset.heroAttributes.length === 193, `Expected 193 hero attributes, got ${attributesDataset.heroAttributes.length}`);

  // 2. Heroes (23)
  const pendingSkillItems: PendingSkillSummaryItem[] = [];
  const statusCounts: Record<VerificationStatus, number> = {
    verified: 0,
    partial: 0,
    pending: 0,
    'no-direct-damage': 0,
  };
  let totalSkills = 0;

  const heroes: HeroData[] = heroCat.items.map((item) => {
    const loadoutHero = heroLoadout.heroes[item.id];
    assert(loadoutHero, `Hero ${item.id} (${item.title}) missing in hero-loadout.json.gz`);
    const detail = readGzipJson<RawHeroDetail>(`details/hero/${item.id}.json.gz`);

    assert(loadoutHero.base.length === 100, `Hero ${item.id} base length expected 100, got ${loadoutHero.base.length}`);
    assert(detail.numeric.ranks.length === 12, `Hero ${item.id} ranks length expected 12, got ${detail.numeric.ranks.length}`);
    const totalRunes = detail.numeric.ranks.reduce((sum, r) => sum + r.runes.length, 0);
    assert(totalRunes === 60, `Hero ${item.id} total runes expected 60, got ${totalRunes}`);
    assert(loadoutHero.grades.length === 6, `Hero ${item.id} grades expected 6, got ${loadoutHero.grades.length}`);

    const { elementIds, elementNames: elemNames } = resolveHeroElements(
      item,
      detail,
      elementNamesRaw,
      elementIdByName,
    );
    const profAttr = detail.attributes?.find((a) => a.label === '职业')?.value ?? item.category ?? '';
    assert(profAttr.length > 0, `Hero ${item.id} (${item.title}) missing professionName`);

    const skills: HeroSkillData[] = detail.skills.map((sk) => {
      totalSkills++;
      const lv0Groups = sk.levels[0]?.breakInfo?.damageDetails?.groups ?? [];
      const groups: HeroSkillGroup[] = lv0Groups.map((g, gIdx) => {
        const { rawHitsDeduped, formIndexes, hitCount, hitCountSource } = extractGroupHitMeta(g);
        const evidenceState = g.nativeEvidence?.state;

        return {
          index: g.index ?? gIdx + 1,
          type: g.type ?? '',
          damageType: g.damageType ?? 1,
          damageElementalType: g.damageElementalType ?? 0,
          basis: g.basis ?? 'ATK',
          actionSkillId: g.actionSkillId ?? sk.id,
          actionLabel: g.actionLabel ?? '',
          names: g.names ?? [],
          formulaIds: g.nativeEvidence?.formula?.ids ?? [],
          damagePercentByLevel: sk.levels.map((lv) => {
            const matched = lv.breakInfo?.damageDetails?.groups?.[gIdx];
            return matched && typeof matched.damagePercent === 'number' ? matched.damagePercent : null;
          }),
          breakPercentByLevel: sk.levels.map((lv) => {
            const matched = lv.breakInfo?.damageDetails?.groups?.[gIdx];
            return matched && typeof matched.breakPercent === 'number' ? matched.breakPercent : null;
          }),
          hitCount,
          hitCountSource,
          ...(formIndexes.length > 0 ? { formIndexes } : {}),
          ...(rawHitsDeduped.length > 0 ? { rawHits: rawHitsDeduped } : {}),
          ...(evidenceState ? { evidenceState } : {}),
        };
      });

      const levels = sk.levels.map((lv) => ({
        level: lv.level,
        description: lv.description,
        cooldownSeconds: typeof lv.cooldownSeconds === 'number' ? lv.cooldownSeconds : null,
        energyCost: typeof lv.energyCost === 'number' ? lv.energyCost : null,
        breakStatus: normalizeStatus(lv.breakInfo?.status),
        segments: (lv.breakInfo?.damageDetails?.segments ?? []).map((seg) => ({
          label: seg.label,
          description: seg.description ?? '',
          result: seg.result ?? '',
          status: seg.status,
        })),
      }));

      const verificationStatus = levels[0]?.breakStatus ?? 'pending';
      statusCounts[verificationStatus]++;
      if (verificationStatus === 'pending' || verificationStatus === 'partial') {
        const pendingSegs = (levels[0]?.segments ?? [])
          .filter((s) => s.status !== 'verified')
          .map((s) => s.label);
        pendingSkillItems.push({
          heroId: item.id,
          heroName: item.title,
          skillId: sk.id,
          skillTitle: sk.title,
          skillKind: sk.kind ?? '',
          status: verificationStatus,
          pendingSegments: pendingSegs,
        });
      }

      return {
        id: sk.id,
        title: sk.title,
        kind: sk.kind ?? '',
        verificationStatus,
        levels,
        groups,
      };
    });

    return {
      id: item.id,
      name: item.title,
      subtitle: item.subtitle ?? '',
      rarity: parseRarity(item.subtitle),
      professionId: loadoutHero.profession,
      professionName: profAttr,
      elementIds,
      elementNames: elemNames,
      recommendedSoulIds: loadoutHero.recommendedSoulIds ?? [],
      baseLevels: loadoutHero.base,
      ranks: detail.numeric.ranks.map((r) => ({
        rank: r.rank,
        levelLimit: r.levelLimit,
        attributes: r.attributes ?? {},
        runes: r.runes.map((ru) => ({
          id: ru.id,
          slot: ru.slot,
          name: ru.name,
          attributes: ru.attributes ?? {},
        })),
      })),
      favorability: loadoutHero.favorability.map((f) => ({
        level: f.level,
        attributes: f.attributes ?? {},
      })),
      grades: loadoutHero.grades.map((g) => ({
        grade: g.grade,
        name: g.name,
        description: g.description,
        attributes: g.attributes ?? {},
        effectIds: g.effectIds ?? [],
      })),
      skills,
    };
  });
  assert(heroes.length === 23, `Expected 23 heroes, got ${heroes.length}`);

  // 3. Equipment (147), Sets (10), Affixes (23)
  const equipCatById = new Map(equipCat.items.map((i) => [i.id, i]));
  const setsMap = new Map<string, EquipSetData>();
  const affixIdSet = new Set<string>();

  const equips: EquipData[] = heroLoadout.equipment.map((eq) => {
    if (eq.set && !setsMap.has(eq.set.id)) {
      setsMap.set(eq.set.id, {
        id: eq.set.id,
        name: eq.set.name,
        effects: eq.set.effects.map((ef) => ({
          pieces: ef.pieces,
          id: ef.id,
          name: ef.name,
          description: ef.description,
          attributes: ef.attributes ?? {},
          conditional: Boolean(ef.conditional),
        })),
      });
    }
    for (const entry of eq.entries ?? []) {
      affixIdSet.add(String(entry.id));
    }
    const catItem = equipCatById.get(eq.id);
    const elements = catItem?.facets?.['元素'] ?? [];
    assert(elements.length > 0, `Equip ${eq.id} (${eq.name}) missing facets['元素']`);

    return {
      id: eq.id,
      name: eq.name,
      slot: eq.slot,
      rarity: parseRarity(eq.rarityLabel),
      rarityLabel: eq.rarityLabel,
      professionName: eq.professionName,
      elements,
      maxLevel: eq.maxLevel,
      maxStar: eq.maxStar,
      quality: eq.quality,
      main: eq.main.map((m) => ({
        id: m.id,
        name: m.name,
        battleInfo: m.battleInfo,
        ratio: Boolean(m.ratio),
        valuesByLevel: m.levels.map((l) => l.value),
      })),
      entries: eq.entries ?? [],
      setId: eq.set?.id ?? null,
    };
  });

  const sets = [...setsMap.values()].sort((a, b) => Number(a.id) - Number(b.id));
  const affixes: AffixData[] = [...affixIdSet]
    .sort((a, b) => Number(a) - Number(b))
    .map((id) => {
      const levelsRaw = heroLoadout.entries[id];
      assert(Array.isArray(levelsRaw) && levelsRaw.length > 0, `Missing affix entry levels for ${id}`);
      const first = levelsRaw[0];
      return {
        id,
        name: first.name,
        maxLevel: levelsRaw.length,
        conditional: levelsRaw.some((l) => Boolean(l.conditional)),
        levels: levelsRaw.map((l) => ({
          level: l.level,
          description: l.description,
          attributes: l.attributes ?? {},
          conditional: Boolean(l.conditional),
        })),
      };
    });

  assert(equips.length === 147, `Expected 147 equips, got ${equips.length}`);
  assert(sets.length === 10, `Expected 10 equip sets, got ${sets.length}`);
  assert(affixes.length === 23, `Expected 23 equip skill affixes, got ${affixes.length}`);

  const equipsDataset: EquipsDataset = { items: equips, sets, affixes };

  // 4. Souls (77) + Soul Passives
  const soulPassives: SoulsDataset['passives'] = {};
  for (const [entryId, levels] of Object.entries(heroLoadout.entries)) {
    if (!affixIdSet.has(entryId)) {
      soulPassives[entryId] = levels.map((l) => ({
        id: l.id,
        level: l.level,
        name: l.name,
        description: l.description,
        attributes: l.attributes ?? {},
        conditional: Boolean(l.conditional),
      }));
    }
  }

  const souls: SoulData[] = heroLoadout.souls.map((s) => ({
    id: s.id,
    name: s.name,
    rarity: parseRarity(s.rarityLabel),
    rarityLabel: s.rarityLabel,
    professionId: s.profession,
    professionName: s.professionName,
    maxLevel: s.maxLevel,
    attributes: s.attributes.map((a) => ({
      id: a.id,
      name: a.name,
      isRatio: Boolean(a.isRatio),
      values: a.values,
      bonuses: a.bonuses ?? [],
    })),
    ranks: s.ranks.map((r) => ({
      rank: r.rank,
      levelLimit: r.levelLimit,
      bonus: r.bonus ?? {},
    })),
    grades: s.grades,
  }));
  assert(souls.length === 77, `Expected 77 souls, got ${souls.length}`);
  assert(souls.length === soulCat.items.length, `Soul count mismatch between hero-loadout and catalog`);

  const soulsDataset: SoulsDataset = { items: souls, passives: soulPassives };

  // 5. Pets (215)
  const pulseRoutingStd = (overrides.petPulseStage.routing as Record<string, Record<string, unknown>>).standard;
  const pulseRoutingArena = (overrides.petPulseStage.routing as Record<string, Record<string, unknown>>).arena;
  const stdToStage1Ids = new Set((pulseRoutingStd.pulseIdsToStage1 as unknown[]).map(String));
  const arenaRemainStage1Ids = new Set((pulseRoutingArena.stage1RemainAttrIds as unknown[]).map(String));
  const arenaKeptStage2Ids = new Set((pulseRoutingArena.pulseIdsKeptStage2 as unknown[]).map(String));
  const researchById = new Map(petModel.researchCatalog.map((r) => [r.id, r]));

  const mapPulseBonus = (b: { id: string; name: string; value: number; isRatio: boolean }): PetPulseBonus => {
    let standardStage: 1 | 2;
    let arenaStage: 1 | 2;
    if (arenaRemainStage1Ids.has(b.id)) {
      standardStage = 1;
      arenaStage = 1;
    } else if (stdToStage1Ids.has(b.id) && arenaKeptStage2Ids.has(b.id)) {
      standardStage = 1;
      arenaStage = 2;
    } else {
      throw new Error(`[build-dataset] Unmapped pet pulse bonus attrId: ${b.id} (${b.name})`);
    }
    return {
      id: b.id,
      name: b.name,
      value: b.value,
      isRatio: Boolean(b.isRatio),
      standardStage,
      arenaStage,
    };
  };

  const pets: PetData[] = petCat.items.map((item) => {
    const detail = readGzipJson<RawPetDetail>(`details/pet/${item.id}.json.gz`);
    const baseAttributes: Record<string, number[]> = {};
    for (const curve of detail.petAttributeModel.preciseBaseAttributes) {
      assert(curve.values.length === 100, `Pet ${item.id} attr ${curve.id} base curve expected 100 levels`);
      baseAttributes[curve.id] = curve.values;
    }

    const pulseStages = (detail.petProgress?.pulse?.stages ?? []).map((st) => ({
      group: st.group,
      nodes: st.nodes.map((n) => ({
        id: n.id,
        node: n.node,
        breakthrough: Boolean(n.breakthrough),
        bonuses: (n.bonuses ?? []).map(mapPulseBonus),
        cumulativeBonuses: (n.cumulativeBonuses ?? []).map(mapPulseBonus),
        skillLevels: n.skillLevels ?? 0,
        cumulativeSkillLevels: n.cumulativeSkillLevels ?? 0,
      })),
    }));

    const researchEntry = researchById.get(item.id);
    const researchLevels = researchEntry?.variants?.[0]?.levels ?? [];

    const battleSkills: PetBattleSkill[] = (detail.petSkills?.battle ?? []).map((bs) => {
      const variant = bs.variants?.[0];
      const levels = variant?.levels ?? [];
      const g0 = levels[0]?.breakInfo?.damageDetails?.groups ?? [];
      const groups: PetSkillGroup[] = g0.map((g, gIdx) => {
        const { rawHitsDeduped, hitCount, hitCountSource } = extractGroupHitMeta(g);
        return {
          index: g.index ?? gIdx + 1,
          type: g.type ?? '',
          damageType: g.damageType ?? 1,
          damageElementalType: g.damageElementalType ?? 0,
          basis: g.basis ?? 'ATK',
          names: g.names ?? [],
          damagePercentByLevel: levels.map((lv) => {
            const matched = lv.breakInfo?.damageDetails?.groups?.[gIdx];
            return matched && typeof matched.damagePercent === 'number' ? matched.damagePercent : null;
          }),
          breakPercentByLevel: levels.map((lv) => {
            const matched = lv.breakInfo?.damageDetails?.groups?.[gIdx];
            return matched && typeof matched.breakPercent === 'number' ? matched.breakPercent : null;
          }),
          hitCount,
          hitCountSource,
          ...(rawHitsDeduped.length > 0 ? { rawHits: rawHitsDeduped } : {}),
        };
      });

      const baseLevel = bs.configuredLevel ?? 1;
      const pulseBonus = 4; // Confirmed by PDF & petProgress cumulativeSkillLevels: 4
      return {
        id: bs.id,
        slot: bs.slot ?? 1,
        title: bs.title,
        category: bs.category ?? '特技',
        cooldownSeconds: typeof bs.cooldownSeconds === 'number' ? bs.cooldownSeconds : null,
        baseLevel,
        pulseSkillLevelBonus: pulseBonus,
        maxLevel: baseLevel + pulseBonus,
        levels: levels.map((lv) => ({
          level: lv.level,
          description: lv.description,
          power: typeof lv.power === 'number' ? lv.power : null,
          breakStatus: normalizeStatus(lv.breakInfo?.status),
        })),
        groups,
      };
    });

    const arenaRaw = petModel.arena.pets[item.id] as
      | { templateId?: string; baseAttributes?: Record<string, number> }
      | undefined;

    const primaryElement = detail.petAttributeModel.primaryElement ?? '';
    const primaryElementName = detail.petAttributeModel.primaryElementName ?? '';
    const petElements = normalizeElementNames(item.facets?.['元素'] ?? []);
    assert(
      primaryElement.length > 0 && elementNamesRaw[primaryElement] !== undefined,
      `Pet ${item.id} (${item.title}) invalid primaryElement '${primaryElement}'`,
    );
    assert(
      primaryElementName.replace(/属性$/, '') === elementNamesRaw[primaryElement],
      `Pet ${item.id} (${item.title}) primaryElementName '${primaryElementName}' mismatches ID ${primaryElement} (${elementNamesRaw[primaryElement]})`,
    );
    assert(
      petElements.length >= 1 && petElements[0] === elementNamesRaw[primaryElement],
      `Pet ${item.id} (${item.title}) elements ${JSON.stringify(petElements)} must start with primary element ${elementNamesRaw[primaryElement]}`,
    );
    for (const elName of petElements) {
      assert(elementIdByName.has(elName), `Pet ${item.id} (${item.title}) unknown element name '${elName}'`);
    }

    return {
      id: item.id,
      name: item.title,
      category: item.category ?? '',
      rarity: detail.petAttributeModel.rarity ?? 0,
      primaryElement,
      primaryElementName,
      elements: petElements,
      recommended: detail.petAttributeModel.recommended ?? [],
      baseAttributes,
      pulseStages,
      researchLevels,
      battleSkills,
      traits: (detail.petTraits ?? []).map((t) => ({
        id: String(t.id),
        title: t.title,
        body: t.body,
      })),
      arena: arenaRaw
        ? {
            templateId: String(arenaRaw.templateId ?? ''),
            baseAttributes: arenaRaw.baseAttributes ?? {},
          }
        : null,
    };
  });

  assert(pets.length === 215, `Expected 215 pets, got ${pets.length}`);
  assert(petModel.factors.length === 234, `Expected 234 pet factors, got ${petModel.factors.length}`);

  const petsDataset: PetsDataset = {
    items: pets,
    factors: petModel.factors,
    favorability: petModel.favorability.map((f) => ({
      level: f.level,
      exp: f.exp,
      inheritRatePercent: f.effect / 100, // 900 -> 9%, ..., 1800 -> 18%
      description: f.description,
    })),
    crownBands: petModel.crownBands.map((c) => ({
      id: c.id,
      min: c.min,
      max: c.max,
      displayLevel: c.displayLevel,
    })),
    qualification: petModel.qualification,
    arenaMeta: {
      rules: (petModel.arena.rules ?? {}) as Record<string, unknown>,
      scaledAttributes: petModel.arena.scaledAttributes ?? [],
      levelAttributes: petModel.arena.levelAttributes,
      calculation: String(petModel.arena.calculation ?? ''),
      pulsePolicy: String(petModel.arena.pulsePolicy ?? ''),
    },
  };

  // 6. Enemies (390)
  const enemies: EnemyData[] = enemyCat.items.map((item) => {
    const detail = readGzipJson<RawEnemyDetail>(`details/enemy/${item.id}.json.gz`);
    const facetElements = normalizeElementNames(item.facets?.['元素'] ?? []);
    const elementIds =
      detail.source?.elementIds && detail.source.elementIds.length > 0
        ? detail.source.elementIds
        : facetElements.map((name) => {
            const eid = elementIdByName.get(name);
            assert(eid !== undefined, `Enemy ${item.id} (${item.title}) unknown facet element '${name}'`);
            return eid;
          });
    const elNames = elementIds.map((eid) => {
      const name = elementNamesRaw[eid];
      assert(name !== undefined, `Enemy ${item.id} (${item.title}) unknown elementId '${eid}'`);
      return name;
    });
    assert(elementIds.length >= 1 && elementIds.length === elNames.length, `Enemy ${item.id} (${item.title}) must have non-empty matching elementIds/elementNames`);
    if (facetElements.length > 0) {
      assert(
        facetElements.length === elNames.length && facetElements.every((name, idx) => name === elNames[idx]),
        `Enemy ${item.id} (${item.title}) element mismatch between source (${elNames.join('/')}) and facets (${facetElements.join('/')})`,
      );
    }
    const enemyTypeId = detail.source?.enemyTypeId ?? '';
    assert(enemyTypeId.length > 0, `Enemy ${item.id} (${item.title}) missing enemyTypeId`);
    const levelsRaw = detail.enemyStats?.levels ?? [];
    const levels: EnemyLevelTuple[] = levelsRaw.map((l) => [l.attack, l.defense, l.hp, l.weaknessPoint]);

    return {
      id: item.id,
      name: item.title,
      category: item.category ?? '',
      enemyTypeId,
      elementIds,
      elementNames: elNames,
      maxLevel: detail.enemyStats?.maxLevel ?? levelsRaw.length,
      critRate: detail.enemyStats?.critRate ?? 0,
      critDamage: detail.enemyStats?.critDamage ?? 150,
      multipliers: detail.enemyStats?.multipliers ?? {},
      levels,
      presets: (detail.enemyStats?.presets ?? []).map((p) => ({
        id: p.id,
        kind: p.kind,
        label: p.label,
        level: p.level,
      })),
      stance: detail.enemyStance
        ? {
            preBreakPercent: detail.enemyStance.preBreakPercent ?? null,
            littleWeakPercent: detail.enemyStance.littleWeakPercent ?? [],
            hitPauseSeconds: detail.enemyStance.hitPauseSeconds ?? null,
            breakSeconds: detail.enemyStance.breakSeconds ?? null,
            standupSeconds: detail.enemyStance.standupSeconds ?? null,
            recoveryDelaySeconds: detail.enemyStance.recoveryDelaySeconds ?? null,
            recoveryRateRaw: detail.enemyStance.recoveryRateRaw ?? null,
            diminishingReturns: Boolean(detail.enemyStance.diminishingReturns),
            breakVulnerabilityBonusPercent: detail.enemyStance.breakVulnerability?.bonusPercent ?? null,
          }
        : null,
    };
  });
  assert(enemies.length === 390, `Expected 390 enemies, got ${enemies.length}`);
  const enemiesDataset: EnemiesDataset = { items: enemies };

  // Validate referential integrity of all override IDs against canonical raw-cache IDs
  validateOverrideReferentialIntegrity(
    overrides,
    heroes,
    new Set(pets.map((p) => p.id)),
    new Set(sets.map((s) => s.id)),
    new Set(affixes.map((a) => a.id)),
    new Set(souls.map((s) => s.id)),
  );

  // 7. Battle Foods
  const foods: FoodData[] = foodCat.items
    .filter((f) => f.category === '战斗')
    .map((f) => ({
      id: f.id,
      name: f.title,
      rarity: parseRarity(f.subtitle),
      category: f.category ?? '战斗',
      summary: f.summary ?? '',
      tags: f.tags ?? [],
    }));
  const foodsDataset: FoodsDataset = { items: foods };

  // 8. Meta
  const meta: DatasetMeta = {
    generatedAt: new Date().toISOString(),
    sourceOrigin: 'https://promilia.wiki',
    license: 'CC BY-NC 4.0',
    sourcePackageVersion: heroLoadout.sourcePackageVersion,
    pdfVersion: overrideMeta.pdfVersion,
    counts: {
      heroes: heroes.length,
      equips: equips.length,
      sets: sets.length,
      affixes: affixes.length,
      souls: souls.length,
      soulPassives: Object.keys(soulPassives).length,
      pets: pets.length,
      petFactors: petModel.factors.length,
      enemies: enemies.length,
      foods: foods.length,
      attributes: attributesDataset.heroAttributes.length,
      statConversions: overrideMeta.statConversionsCount,
      knownBugs: overrideMeta.knownBugsCount,
    },
    pendingSkills: {
      totalSkills,
      byStatus: statusCounts,
      items: pendingSkillItems,
    },
  };

  console.log('[build-dataset] Writing generated JSON bundles to src/data/generated/...');
  writeJson('attributes.json', attributesDataset);
  writeJson('heroes.json', { items: heroes });
  writeJson('equips.json', equipsDataset);
  writeJson('souls.json', soulsDataset);
  writeJson('pets.json', petsDataset);
  writeJson('enemies.json', enemiesDataset);
  writeJson('foods.json', foodsDataset);
  writeJson('overrides.json', overrides);
  writeJson('meta.json', meta);

  console.log('[build-dataset] Success! Counts:', JSON.stringify(meta.counts));
  console.log('[build-dataset] Skill verification breakdown:', JSON.stringify(meta.pendingSkills.byStatus));
}

main();
