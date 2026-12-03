import { describe, expect, it } from 'vitest';
import { getEquipsBySlot, getHero, getSoul } from '@/data/loader';
import {
  ATTR_ID,
  buildFrozenTeamEnv,
  buildSkillSegments,
  evaluateCombo,
  evaluateMainDpsWithFrozenEnv,
  evaluateSingleSkill,
  resolveBugToggles,
  type ComboEntry,
  type EnemyConfig,
  type EquipSlot,
  type EquipSlotConfig,
  type HeroBuildConfig,
  type PetPotentials,
  type SoulConfig,
  type TeamConfig,
  type TeamResolutionResult,
} from '@/engine';
import {
  OptimizerCancelledError,
  buildEquipCandidate,
  createOptimizerWorkerHandler,
  prepareOptimizerTeamConfig,
  prepareSlotCandidates,
  pruneSlotEquips,
  solveGearOptimization,
  solveGearOptimizationAsync,
  type OptimizerConfig,
  type OptimizerWorkerResponse,
} from '../index';

const DEFAULT_POT: PetPotentials = {
  hp: 5,
  atk: 5,
  def: 5,
  breakValue: 5,
  critRate: 5,
  overdrive: 5,
};

function makeHero(
  heroId: string,
  constellation = 6,
  petId?: string,
): HeroBuildConfig {
  return {
    heroId,
    level: 100,
    rank: 12,
    starGiftNodes: 60,
    affinityLevel: 10,
    constellation,
    soul: null,
    equips: {},
    pet: petId
      ? {
          petId,
          level: 100,
          pulseNodes: 20,
          potentials: DEFAULT_POT,
          bondLevel: 10,
          factors: [],
          mode: 'standard',
        }
      : null,
  };
}

function makeEnemy(isBroken = false): EnemyConfig {
  return {
    enemyId: '300001',
    level: 100,
    isBroken,
    levelSuppressionEnabled: false,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
  };
}

/**
 * Pure reference brute-force evaluator built strictly on top of src/engine primitives
 * without calling any optimizer solver/pruner code.
 */
function bruteForceEvaluateSubset(
  config: OptimizerConfig,
  subsetEquipsBySlot: Record<EquipSlot, Array<EquipSlotConfig | null>>,
  subsetSouls: Array<SoulConfig | null>,
) {
  const effectiveTeam = prepareOptimizerTeamConfig(config);
  const frozenEnv = buildFrozenTeamEnv(effectiveTeam, config.enemyConfig);

  interface BruteRow {
    key: string;
    score: number;
    nonCrit: number;
    crit: number;
    expected: number;
    effectiveCritRate: number;
    bucket: '4pc' | '2+2' | '2pc' | 'rainbow';
    setCounts: Record<string, number>;
    equips: Partial<Record<EquipSlot, EquipSlotConfig>>;
    soul: SoulConfig | null;
  }

  const all: BruteRow[] = [];
  for (const soul of subsetSouls) {
    for (const s1 of subsetEquipsBySlot[1]) {
      for (const s2 of subsetEquipsBySlot[2]) {
        for (const s3 of subsetEquipsBySlot[3]) {
          for (const s4 of subsetEquipsBySlot[4]) {
            for (const s5 of subsetEquipsBySlot[5]) {
              const equips: Partial<Record<EquipSlot, EquipSlotConfig>> = {};
              if (s1) equips[1] = s1;
              if (s2) equips[2] = s2;
              if (s3) equips[3] = s3;
              if (s4) equips[4] = s4;
              if (s5) equips[5] = s5;

              const evalRes = evaluateMainDpsWithFrozenEnv(frozenEnv, equips, soul);
              const hp3 = evalRes.mainHeroSnapshot.stage3Preview[ATTR_ID.HP] ?? 0;
              const def3 = evalRes.mainHeroSnapshot.stage3Preview[ATTR_ID.DEF] ?? 0;
              const od3 = evalRes.mainHeroSnapshot.stage3Preview[ATTR_ID.OVERDRIVE] ?? 0;
              if (config.minHp !== undefined && hp3 < config.minHp) continue;
              if (config.minDef !== undefined && def3 < config.minDef) continue;
              if (config.minOverdrive !== undefined && od3 < config.minOverdrive) continue;

              const candidateTeam: TeamConfig = {
                ...effectiveTeam,
                mainDps: { ...effectiveTeam.mainDps, equips, soul },
              };
              const teamRes: TeamResolutionResult = {
                heroes: { mainDps: evalRes.mainHeroSnapshot, teammate1: null, teammate2: null },
                pets: { mainDps: evalRes.mainPetSnapshot, teammate1: null, teammate2: null },
                conversions: evalRes.conversions,
                heroPools: { mainDps: evalRes.heroPool, teammate1: evalRes.heroPool, teammate2: evalRes.heroPool },
                petPools: { mainDps: evalRes.petPool, teammate1: evalRes.petPool, teammate2: evalRes.petPool },
                enemyPool: evalRes.enemyPool,
                bugToggles: resolveBugToggles(effectiveTeam),
                mainDpsAffixLevels: evalRes.affixLevels,
                mainDpsSetCounts: evalRes.setCounts,
              };

              let nonCrit = 0;
              let crit = 0;
              let expected = 0;
              let effectiveCritRate = 0;
              if (config.targetMode === 'single' && config.singleEntry) {
                const res = evaluateSingleSkill(config.singleEntry, candidateTeam, config.enemyConfig, teamRes);
                nonCrit = res.totalNonCrit;
                crit = res.totalCrit;
                expected = res.totalExpected;
                effectiveCritRate =
                  res.single.perGroupResults?.[0]?.breakdown.effectiveCritRate ??
                  (res.single.track === 'normal' ? res.single.breakdown.effectiveCritRate : 0);
              } else {
                const res = evaluateCombo(config.comboEntries ?? [], candidateTeam, config.enemyConfig, teamRes);
                nonCrit = res.totalNonCrit;
                crit = res.totalCrit;
                expected = res.totalExpected;
                let t1Cr = 0;
                let t1Exp = 0;
                for (const item of res.entries) {
                  const gs = item.single.perGroupResults ?? [];
                  if (gs.length > 0) {
                    const hm =
                      !item.entry.groupHitCounts && item.entry.override?.hitCount && gs.length === 1
                        ? item.entry.override.hitCount
                        : 1;
                    for (const g of gs) {
                      if (g.track === 'normal') {
                        t1Cr += g.breakdown.effectiveCritRate * g.expected * hm * item.entry.count;
                        t1Exp += g.expected * hm * item.entry.count;
                      }
                    }
                  } else if (item.single.track === 'normal') {
                    t1Cr += item.single.breakdown.effectiveCritRate * item.totalExpected;
                    t1Exp += item.totalExpected;
                  }
                }
                effectiveCritRate = t1Exp > 0 ? t1Cr / t1Exp : 0;
              }

              if (config.minCritRate !== undefined && effectiveCritRate + 1e-7 < config.minCritRate) {
                continue;
              }

              const activeTwoPlus = Object.values(evalRes.setCounts).filter((c) => c >= 2).length;
              const hasFour = Object.values(evalRes.setCounts).some((c) => c >= 4);
              const bucket: BruteRow['bucket'] = hasFour
                ? '4pc'
                : activeTwoPlus >= 2
                  ? '2+2'
                  : activeTwoPlus === 1
                    ? '2pc'
                    : 'rainbow';
              const score =
                config.sortMetric === 'crit' ? crit : config.sortMetric === 'nonCrit' ? nonCrit : expected;
              const key = `${s1?.equipId ?? ''}|${s2?.equipId ?? ''}|${s3?.equipId ?? ''}|${s4?.equipId ?? ''}|${s5?.equipId ?? ''}|${soul?.soulId ?? ''}`;

              all.push({
                key,
                score,
                nonCrit,
                crit,
                expected,
                effectiveCritRate,
                bucket,
                setCounts: evalRes.setCounts,
                equips,
                soul,
              });
            }
          }
        }
      }
    }
  }

  all.sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return {
    overall: all,
    best4pc: all.filter((r) => r.bucket === '4pc'),
    best2plus2: all.filter((r) => r.bucket === '2+2'),
    bestRainbow: all.filter((r) => r.bucket === 'rainbow'),
  };
}

describe('M3 Web Worker Gear Optimizer', () => {
  it('matches pure unpruned brute-force enumeration across overall, 4pc, 2+2, and rainbow Top-1 & Top-5 with 0 missed solutions', () => {
    const mainDps: HeroBuildConfig = {
      ...makeHero('109002', 2, '500001'), // Xiaer C2 (Water/Light)
      soul: { soulId: '10237', level: 100, stage: 5 },
      equips: {
        1: { equipId: '1467911', quality: 5, enhanceLevel: 15 },
      },
    };
    const teammate1 = makeHero('108002', 6, '500044'); // Luluka C6 + Butterfly
    const team: TeamConfig = {
      mainDps,
      teammate1,
      teammate2: null,
      checkedBuffs: [
        { id: 'hb-109002-c2', enabled: true, sourceRole: 'mainDps' },
        { id: 'conv-hero-luluka-skill-critrate', enabled: true, sourceRole: 'teammate1' },
        { id: 'conv-hero-luluka-passive-critdmg-g6', enabled: true, sourceRole: 'teammate1' },
        { id: 'soul-10237', enabled: true, sourceRole: 'mainDps' },
      ],
      tuning: { marks: { 水: 5, 光: 3 }, overdriveActive: { 暗: { active: true, stacks: 5 } } },
      customBuffs: [],
      bugMode: 'live',
    };
    const enemy = makeEnemy(true);

    // Subset covering sets 7, 9, 10, 11 + a 4-star piece (1370111) to test pruning + 4pc / 2+2 / rainbow / 2pc
    const subsetIds = [
      // Slot 2: sets 7(4★ & 5★), 9, 10, 11
      '1370111',
      '1460111',
      '1461711',
      '1462511',
      '1467311',
      // Slot 3: sets 7, 9, 10, 11
      '1460211',
      '1461811',
      '1462611',
      '1467411',
      // Slot 4: sets 7(风), 9(光 & 火), 10(雷), 11(水)
      '1460511',
      '1461911',
      '1462111',
      '1462911',
      '1467511',
      // Slot 5: sets 7(火), 9(光 & 暗), 10(雷), 11(水)
      '1460711',
      '1462211',
      '1462311',
      '1463211',
      '1467711',
    ];
    // Verify slot 5 id 1467711 exists or swap with valid set 11 slot 5 item
    const slot5Ids = getEquipsBySlot(5)
      .filter((e) => e.rarity === 5 && ['7', '9', '10', '11'].includes(e.setId ?? ''))
      .slice(0, 5)
      .map((e) => e.id);
    const activeSubsetIds = [...subsetIds.slice(0, 14), ...slot5Ids];

    const comboEntries: ComboEntry[] = [
      {
        id: 'xiaer-na',
        actor: 'hero',
        skillId: '10900201',
        skillLevel: 11,
        groupIndices: [25, 26, 27],
        count: 1,
        override: { xiaerHeavy2Tier: 'ge2Marks_with8sTag' },
      },
      { id: 'xiaer-e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
      {
        id: 'od-burst',
        actor: 'hero',
        skillId: '10900212',
        skillLevel: 11,
        count: 1,
        specialAction: 'overdriveBurst',
        specialElement: '水',
        specialStacks: 5,
      },
    ];

    const optConfig: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: enemy,
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '4and5star',
      targetMode: 'combo',
      comboEntries,
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1467911', ...activeSubsetIds],
    };

    const optRes = solveGearOptimization(optConfig);

    // Build unpruned brute force input
    const makeCfg = (id: string): EquipSlotConfig => {
      const eq = getEquipsBySlot(1)
        .concat(getEquipsBySlot(2), getEquipsBySlot(3), getEquipsBySlot(4), getEquipsBySlot(5))
        .find((x) => x.id === id)!;
      return { equipId: eq.id, quality: 5, enhanceLevel: Math.min(15, eq.maxLevel), star: eq.maxStar };
    };
    const slotIds = (sl: number) =>
      activeSubsetIds.filter((id) => getEquipsBySlot(sl).some((e) => e.id === id)).map(makeCfg);

    const brute = bruteForceEvaluateSubset(
      optConfig,
      {
        1: [mainDps.equips[1]!],
        2: slotIds(2),
        3: slotIds(3),
        4: slotIds(4),
        5: slotIds(5),
      },
      [mainDps.soul],
    );

    expect(optRes.stats.truncated).toBe(false);
    // Pruner should have eliminated 1370111 (dominated by 1460111 in group 7|1004,1007)
    expect(optRes.stats.prunedCandidatesPerSlot['2']).toBe(4);

    // Assert Top-5 exact score parity across ALL 4 buckets
    const assertBucketParity = (
      optList: typeof optRes.overall,
      bruteList: typeof brute.overall,
      expectedBucket?: '4pc' | '2+2' | 'rainbow',
    ) => {
      const len = Math.min(5, bruteList.length);
      expect(optList).toHaveLength(len);
      for (let i = 0; i < len; i++) {
        expect(optList[i].score).toBe(bruteList[i].score);
        expect(optList[i].nonCrit).toBe(bruteList[i].nonCrit);
        expect(optList[i].crit).toBe(bruteList[i].crit);
        expect(optList[i].expected).toBe(bruteList[i].expected);
        expect(optList[i].effectiveCritRate).toBeCloseTo(bruteList[i].effectiveCritRate, 6);
        if (expectedBucket) {
          expect(optList[i].bucket).toBe(expectedBucket);
        }
      }
    };

    assertBucketParity(optRes.overall, brute.overall);
    assertBucketParity(optRes.best4pc, brute.best4pc, '4pc');
    assertBucketParity(optRes.best2plus2, brute.best2plus2, '2+2');
    assertBucketParity(optRes.bestRainbow, brute.bestRainbow, 'rainbow');

    // Strictly verify bestRainbow has 0 sets >= 2 pieces
    for (const r of optRes.bestRainbow) {
      expect(Object.values(r.activeSetCounts).every((c) => c < 2)).toBe(true);
    }
  });

  it('maintains bit-for-bit parity under complex conversions, Bug 3/4/6, pet skill, and Track 2/3 special actions', () => {
    // Earth hero 101007 + 500557 (Bug 4) + teammate 108002 (Bug 6) + teammate pet 500137 (Bug 3)
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('101007', 0, '500557'),
        soul: { soulId: '10248', level: 100, stage: 5 },
        equips: { 1: { equipId: '1468211', quality: 5, enhanceLevel: 15 } },
      },
      teammate1: makeHero('108002', 6, '500137'),
      teammate2: null,
      checkedBuffs: [
        { id: 'conv-pet-500557-50055701-8', enabled: true, sourceRole: 'mainDps' },
        { id: 'conv-hero-luluka-passive-critdmg-g6', enabled: true, sourceRole: 'teammate1' },
        { id: 'conv-pet-500135-5101309-1', enabled: true, sourceRole: 'teammate1' },
        { id: 'soul-10248', enabled: true, sourceRole: 'mainDps' },
      ],
      tuning: { marks: { 地: 5, 火: 5 }, overdriveActive: { 火: { active: true, stacks: 5 } } },
      customBuffs: [
        {
          id: 'all-hp',
          name: 'All HP +10%',
          target: 'allAllies',
          attrId: ATTR_ID.HP,
          injectMode: 'stage2Pct',
          value: 0.1,
        },
      ],
      bugMode: 'live',
    };
    const enemy = makeEnemy(true);

    const comboEntries: ComboEntry[] = [
      { id: 'e', actor: 'hero', skillId: '10100712', skillLevel: 11, count: 1 },
      { id: 'burn', actor: 'hero', skillId: '10100712', skillLevel: 11, count: 1, specialAction: 'fireOverdriveBurn', specialStacks: 5 },
      { id: 'light-true', actor: 'hero', skillId: '10100712', skillLevel: 11, count: 1, specialAction: 'lightOverdriveTrue', specialStacks: 5 },
      { id: 'pet-atk', actor: 'pet', skillId: '50055701', skillLevel: 5, count: 1 },
    ];

    const subIds = [
      '1462511', '1461711', // slot 2
      '1462611', '1461811', // slot 3
      '1462711', '1464411', // slot 4
      '1463011', '1464711', // slot 5
    ];

    const optConfig: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: enemy,
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'combo',
      comboEntries,
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1468211', ...subIds],
    };

    const optRes = solveGearOptimization(optConfig);
    const makeCfg = (id: string): EquipSlotConfig => ({
      equipId: id,
      quality: 5,
      enhanceLevel: 15,
      star: 6,
    });
    const brute = bruteForceEvaluateSubset(
      optConfig,
      {
        1: [team.mainDps.equips[1]!],
        2: ['1462511', '1461711'].map(makeCfg),
        3: ['1462611', '1461811'].map(makeCfg),
        4: ['1462711', '1464411'].map(makeCfg),
        5: ['1463011', '1464711'].map(makeCfg),
      },
      [team.mainDps.soul],
    );

    expect(optRes.overall[0].score).toBe(brute.overall[0].score);
    expect(optRes.overall[0].nonCrit).toBe(brute.overall[0].nonCrit);
    expect(optRes.overall[0].crit).toBe(brute.overall[0].crit);
    expect(optRes.overall[0].expected).toBe(brute.overall[0].expected);
  });

  it('protects rainbow / off-set items with distinct nonlinear affix signatures from false dominance pruning', () => {
    const mainDps: HeroBuildConfig = {
      ...makeHero('109002', 0), // Xiaer (Water/Light)
      soul: { soulId: '10074', level: 100, stage: 5 },
      equips: { 1: { equipId: '1467911', quality: 5, enhanceLevel: 15 } },
    };
    const team: TeamConfig = {
      mainDps,
      teammate1: null,
      teammate2: null,
      checkedBuffs: [{ id: 'affix-1001', enabled: true, stacks: 10, sourceRole: 'mainDps' }],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    // Slot 5 comparison:
    // 1462211 (Set 9, LightDmg, affixes 1006, 1009, 1022)
    // 1460811 (Set 7, WindDmg, affixes 1005, 1007, 1024)
    // 1460611 (Set 12, ThunderDmg, affixes 1001, 1004, 1013) -> has 1001 step-up affix!
    // Even for a Light/Water hero, 1460611 (Thunder main stat = 0 dmg) must NOT be pruned by 1462211 because
    // both setId and affix signature differ!
    const slot5Items = ['1462211', '1460811', '1460611', '1464611'].map(
      (id) => buildEquipCandidate(5, { equipId: id, quality: 5, enhanceLevel: 15, star: 6 })!,
    );
    const pruned5 = pruneSlotEquips(
      slot5Items,
      new Set([ATTR_ID.ATK, ATTR_ID.CRIT_RATE, ATTR_ID.CRIT_DMG, ATTR_ID.ELEM_DMG_LIGHT, ATTR_ID.GEN_DMG_BONUS]),
    );
    expect(pruned5.map((x) => x.equip.id).sort()).toEqual(['1460611', '1460811', '1462211', '1464611']);

    // Now test end-to-end step-up affix 1001 reaching Lv 10 (+12% DMG):
    // Combine 1468411 (Weapon: 1001 Lv6) + 1460911 (Slot2: 1001 Lv4) -> reaches Lv 10 ONLY when 1460911 is kept!
    const optRes = solveGearOptimization({
      teamConfig: {
        ...team,
        mainDps: {
          ...mainDps,
          equips: { 1: { equipId: '1468411', quality: 5, enhanceLevel: 15 } }, // 1001 Lv6
        },
      },
      enemyConfig: makeEnemy(false),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'na', actor: 'hero', skillId: '10900201', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: [
        '1468411',
        '1460911', '1461711', // slot 2: 1460911 has 1001 Lv4 (6+4=10!) vs 1461711 has 1002
        '1460211', '1461811', // slot 3
        '1461911', '1462711', // slot 4: Set 9 vs Set 10 (enables 0-set rainbow builds)
        '1462211', '1467711', // slot 5: Set 9 vs Set 11
      ],
    });
    // Check both pruned and unpruned agree 100%
    const unprunedRes = solveGearOptimization({
      teamConfig: {
        ...team,
        mainDps: {
          ...mainDps,
          equips: { 1: { equipId: '1468411', quality: 5, enhanceLevel: 15 } },
        },
      },
      enemyConfig: makeEnemy(false),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'na', actor: 'hero', skillId: '10900201', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      disablePruning: true,
      candidateEquipIds: [
        '1468411',
        '1460911', '1461711',
        '1460211', '1461811',
        '1461911', '1462711',
        '1462211', '1467711',
      ],
    });
    expect(optRes.overall[0].score).toBe(unprunedRes.overall[0].score);
    expect(optRes.bestRainbow[0].score).toBe(unprunedRes.bestRainbow[0].score);
  });

  it('dynamically shifts optimal build rankings under opposing external buff regimes (high ATK% vs high CritDmg/DMG%)', () => {
    const baseHero: HeroBuildConfig = {
      ...makeHero('101014', 0), // 兰香子 (Ice/Dark) - both Set 9 and Set 10 have Dark slot 4/5 pieces
      soul: { soulId: '10074', level: 100, stage: 5 },
      equips: { 1: { equipId: '1468011', quality: 5, enhanceLevel: 15 } },
    };
    const singleEntry: ComboEntry = {
      id: 'q',
      actor: 'hero',
      skillId: '10101413',
      skillLevel: 11,
      groupIndices: [1, 2, 3],
      count: 1,
    };

    const runWithBuffs = (customBuffs: TeamConfig['customBuffs']) =>
      solveGearOptimization({
        teamConfig: {
          mainDps: baseHero,
          teammate1: null,
          teammate2: null,
          checkedBuffs: [],
          tuning: { marks: {}, overdriveActive: {} },
          customBuffs,
          bugMode: 'live',
        },
        enemyConfig: makeEnemy(true),
        lockedSlots: { 1: true, soul: true },
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'single',
        singleEntry,
        sortMetric: 'expected',
        topN: 10,
      });

    // Regime A: massive external ATK% (both Stage 2 +300% and Stage 3 +300%) + CritRate (+80%) saturates ATK -> Set 9 (CritDmg 4pc) surges ahead of Set 10 (ATK% 4pc)
    const resHighAtk = runWithBuffs([
      { id: 'b-atk2', name: 'Stage2 ATK +300%', target: 'mainDps', attrId: ATTR_ID.ATK, injectMode: 'stage2Pct', value: 3.0 },
      { id: 'b-atk3', name: 'Stage3 ATK +300%', target: 'mainDps', attrId: ATTR_ID.ATK, injectMode: 'pct', value: 3.0 },
      { id: 'b-cr', name: 'CR +80%', target: 'mainDps', attrId: ATTR_ID.CRIT_RATE, injectMode: 'fixedAdd', value: 0.8 },
    ]);

    // Regime B: massive external CritDmg (+1200%) + GenDmg (+200%) + CritRate (+80%) -> Set 10 (ATK%) overtakes Set 9 (CritDmg)
    const resHighCdDmg = runWithBuffs([
      { id: 'b-cd', name: 'CD +1200%', target: 'mainDps', attrId: ATTR_ID.CRIT_DMG, injectMode: 'fixedAdd', value: 12.0 },
      { id: 'b-dmg', name: 'DMG +200%', target: 'mainDps', attrId: ATTR_ID.GEN_DMG_BONUS, injectMode: 'fixedAdd', value: 2.0 },
      { id: 'b-cr', name: 'CR +80%', target: 'mainDps', attrId: ATTR_ID.CRIT_RATE, injectMode: 'fixedAdd', value: 0.8 },
    ]);

    const getSetScore = (list: typeof resHighAtk.best4pc, setId: string) =>
      list.find((c) => (c.activeSetCounts[setId] ?? 0) >= 4)?.score ?? 0;

    const highAtkSet9 = getSetScore(resHighAtk.best4pc, '9');
    const highAtkSet10 = getSetScore(resHighAtk.best4pc, '10');
    const highCdSet9 = getSetScore(resHighCdDmg.best4pc, '9');
    const highCdSet10 = getSetScore(resHighCdDmg.best4pc, '10');

    expect(highAtkSet9).toBeGreaterThan(highAtkSet10);
    expect(highCdSet10).toBeGreaterThan(highCdSet9);
  });

  it('enforces minCritRate, minHp, minDef, minOverdrive constraints, locked slots, and sortMetrics', () => {
    const mainDps: HeroBuildConfig = {
      ...makeHero('109002', 0),
      soul: { soulId: '10070', level: 80, stage: 3 }, // +10% CR universal soul
      equips: {
        1: { equipId: '1467911', quality: 3, enhanceLevel: 7, star: 2 },
        2: { equipId: '1461711', quality: 4, enhanceLevel: 10, star: 3 },
      },
    };
    const team: TeamConfig = {
      mainDps,
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    const res = solveGearOptimization({
      teamConfig: team,
      enemyConfig: makeEnemy(false),
      lockedSlots: { 1: true, 2: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
      sortMetric: 'crit',
      minCritRate: 0.45,
      minHp: 20000,
      topN: 5,
    });

    expect(res.overall.length).toBeGreaterThan(0);
    for (const c of [...res.overall, ...res.best4pc, ...res.best2plus2, ...res.bestRainbow]) {
      expect(c.effectiveCritRate).toBeGreaterThanOrEqual(0.45 - 1e-6);
      expect(c.stage3Preview[ATTR_ID.HP]).toBeGreaterThanOrEqual(20000);
      // Locked slots preserved verbatim
      expect(c.equips[1]).toEqual(mainDps.equips[1]);
      expect(c.equips[2]).toEqual(mainDps.equips[2]);
      expect(c.soul).toEqual(mainDps.soul);
      // sortMetric === 'crit'
      expect(c.score).toBe(c.crit);
    }

    // Impossible constraint returns empty buckets gracefully
    const emptyRes = solveGearOptimization({
      teamConfig: team,
      enemyConfig: makeEnemy(false),
      lockedSlots: { 1: true, 2: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      minCritRate: 0.99,
      topN: 5,
    });
    expect(emptyRes.overall).toHaveLength(0);
    expect(emptyRes.recommendation.leadVsSecondPct).toBe(0);
  });

  it('filters souls by hero profession + universal, supports 6-slot shortlist, and executes Web Worker handler with cooperative cancel', async () => {
    const heroId = '109002'; // prof '1' (爆发)
    const hero = getHero(heroId)!;
    const team: TeamConfig = {
      mainDps: makeHero(heroId, 0),
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    const pruned = prepareSlotCandidates(
      {
        teamConfig: team,
        enemyConfig: makeEnemy(false),
        lockedSlots: {},
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'single',
        singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
        sortMetric: 'expected',
        topN: 5,
      },
      team,
    );
    for (const sc of pruned.souls) {
      expect(sc.soul).not.toBeNull();
      expect(sc.soul!.professionId === '0' || sc.soul!.professionId === hero.professionId).toBe(true);
    }

    // 6-slot shortlist run (subset of equips + all 5★ souls, small exactExhaustiveLimit triggers shortlist)
    const shortlistRes = solveGearOptimization({
      teamConfig: team,
      enemyConfig: makeEnemy(false),
      lockedSlots: {},
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      maxWeaponSoulPairs: 6,
      exactExhaustiveLimit: 100,
      candidateEquipIds: [
        '1467911', '1468311', '1468111',
        '1461711', '1460111',
        '1461811', '1460211',
        '1461911', '1460411',
        '1462211', '1460711',
      ],
    });
    expect(shortlistRes.stats.truncated).toBe(true);
    expect(shortlistRes.overall.length).toBeGreaterThan(0);
    const topSoul = getSoul(shortlistRes.overall[0].soul!.soulId)!;
    expect(topSoul.professionId === '0' || topSoul.professionId === hero.professionId).toBe(true);

    // Web Worker handler: start -> progress -> done
    const messages: OptimizerWorkerResponse[] = [];
    const handler = createOptimizerWorkerHandler((m) => messages.push(m));
    await handler({
      type: 'start',
      requestId: 'req-1',
      config: {
        teamConfig: team,
        enemyConfig: makeEnemy(false),
        lockedSlots: { 1: true, soul: true },
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'single',
        singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
        sortMetric: 'expected',
        topN: 5,
        candidateEquipIds: [
          '1461711', '1460111', '1462511',
          '1461811', '1460211', '1462611',
          '1461911', '1460411', '1462711',
          '1462211', '1460711', '1463011',
        ],
      },
    });
    expect(messages.some((m) => m.type === 'done' && m.requestId === 'req-1')).toBe(true);

    // Cooperative cancel test via shouldCancel & worker cancel message
    await expect(
      solveGearOptimizationAsync(
        {
          teamConfig: team,
          enemyConfig: makeEnemy(false),
          lockedSlots: { 1: true, soul: true },
          quality: 5,
          enhanceLevel: 15,
          useMaxStar: true,
          soulLevel: 100,
          soulStage: 5,
          rarityFilter: '5star',
          targetMode: 'single',
          singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
          sortMetric: 'expected',
          topN: 5,
        },
        {
          shouldCancel: () => true,
        },
      ),
    ).rejects.toBeInstanceOf(OptimizerCancelledError);

    const cancelMsgs: OptimizerWorkerResponse[] = [];
    const cancelHandler = createOptimizerWorkerHandler((m) => cancelMsgs.push(m));
    const pStart = cancelHandler({
      type: 'start',
      requestId: 'req-cancel',
      config: {
        teamConfig: team,
        enemyConfig: makeEnemy(false),
        lockedSlots: { 1: true, soul: true },
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'single',
        singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
        sortMetric: 'expected',
        topN: 5,
      },
    });
    await cancelHandler({ type: 'cancel', requestId: 'req-cancel' });
    await pStart;
    expect(cancelMsgs.some((m) => m.type === 'cancelled' && m.requestId === 'req-cancel')).toBe(true);

    // Invalid hero error message
    const errMsgs: OptimizerWorkerResponse[] = [];
    const errHandler = createOptimizerWorkerHandler((m) => errMsgs.push(m));
    await errHandler({
      type: 'start',
      requestId: 'req-err',
      config: {
        teamConfig: { ...team, mainDps: { ...team.mainDps, heroId: 'invalid-hero' } },
        enemyConfig: makeEnemy(false),
        lockedSlots: { 1: true, soul: true },
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'single',
        singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
        sortMetric: 'expected',
        topN: 5,
      },
    });
    expect(errMsgs.some((m) => m.type === 'error' && m.requestId === 'req-err')).toBe(true);
  });

  it('benchmarks full-catalog 4-armor-slot optimization under 500ms', () => {
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('109002', 2, '500001'),
        soul: { soulId: '10237', level: 100, stage: 5 },
        equips: {
          1: { equipId: '1467911', quality: 5, enhanceLevel: 15 },
        },
      },
      teammate1: makeHero('108002', 6, '500044'),
      teammate2: null,
      checkedBuffs: [
        { id: 'hb-109002-c2', enabled: true, sourceRole: 'mainDps' },
        { id: 'conv-hero-luluka-skill-critrate', enabled: true, sourceRole: 'teammate1' },
        { id: 'conv-hero-luluka-passive-critdmg-g6', enabled: true, sourceRole: 'teammate1' },
        { id: 'soul-10237', enabled: true, sourceRole: 'mainDps' },
      ],
      tuning: { marks: { 水: 5, 光: 5 }, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    const progressUpdates: number[] = [];
    const res = solveGearOptimization(
      {
        teamConfig: team,
        enemyConfig: makeEnemy(true),
        lockedSlots: { 1: true, soul: true },
        quality: 5,
        enhanceLevel: 15,
        useMaxStar: true,
        soulLevel: 100,
        soulStage: 5,
        rarityFilter: '5star',
        targetMode: 'combo',
        comboEntries: [
          {
            id: 'na',
            actor: 'hero',
            skillId: '10900201',
            skillLevel: 11,
            groupIndices: [25, 26, 27],
            count: 1,
            override: { xiaerHeavy2Tier: 'ge2Marks_with8sTag' },
          },
          { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
          { id: 'q', actor: 'hero', skillId: '10900213', skillLevel: 11, count: 1 },
        ],
        sortMetric: 'expected',
        topN: 10,
      },
      {
        onProgress: (evaluated) => progressUpdates.push(evaluated),
      },
    );

    console.log(
      `[M3 Benchmark] 4-armor-slot full 5★ catalog: ${res.stats.evaluatedCount} combos evaluated in ${res.stats.elapsedMs.toFixed(2)} ms; pruned=${JSON.stringify(res.stats.prunedCandidatesPerSlot)}; winner=${res.recommendation.summaryText}`,
    );

    expect(res.stats.truncated).toBe(false);
    expect(res.stats.evaluatedCount).toBeGreaterThan(20000);
    expect(progressUpdates.length).toBeGreaterThan(5);
    expect(res.overall).toHaveLength(10);
    expect(res.best4pc).toHaveLength(10);
    expect(res.best2plus2).toHaveLength(10);
    expect(res.bestRainbow).toHaveLength(10);
    expect(res.stats.elapsedMs).toBeLessThan(500);
  });

  it('maintains brute-force parity for mainDps enemyPool debuffs (111001 C6 + pet aura) and mainDps hero allAllies->petPool buffs', () => {
    const assertTopParity = (
      optList: ReturnType<typeof solveGearOptimization>['overall'],
      bruteList: ReturnType<typeof bruteForceEvaluateSubset>['overall'],
      label: string,
    ) => {
      const n = Math.min(5, bruteList.length);
      expect(optList.length, `${label} count`).toBe(n);
      for (let i = 0; i < n; i++) {
        expect(optList[i].score, `${label}[${i}].score`).toBe(bruteList[i].score);
        expect(optList[i].nonCrit, `${label}[${i}].nonCrit`).toBe(bruteList[i].nonCrit);
        expect(optList[i].crit, `${label}[${i}].crit`).toBe(bruteList[i].crit);
        expect(optList[i].expected, `${label}[${i}].expected`).toBe(bruteList[i].expected);
        expect(optList[i].effectiveCritRate, `${label}[${i}].cr`).toBeCloseTo(bruteList[i].effectiveCritRate, 6);
        if (i > 0) {
          expect(optList[i - 1].score).toBeGreaterThanOrEqual(optList[i].score);
        }
      }
    };

    const makeMaxCfg = (id: string): EquipSlotConfig => ({
      equipId: id,
      quality: 5,
      enhanceLevel: 15,
      star: 6,
    });

    // Part A: Franta 111001 C6 with enemy-scoped hero debuffs + pet enemy aura (500750)
    const frantaTeam: TeamConfig = {
      mainDps: {
        ...makeHero('111001', 6, '500750'),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1468511') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [
        { id: 'hb-111001-e', enabled: true, sourceRole: 'mainDps', level: 11 },
        { id: 'hb-111001-q-234', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-111001-t1', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-111001-c4', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-111001-c6', enabled: true, sourceRole: 'mainDps' },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const slot2 = ['1461711', '1462511', '1464111'];
    const slot3 = ['1461811', '1462611', '1464211'];
    const slot4 = ['1462011', '1462911', '1464411'];
    const slot5 = ['1462311', '1463211', '1464711'];
    const frantaConfig: OptimizerConfig = {
      teamConfig: frantaTeam,
      enemyConfig: makeEnemy(true),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'q', actor: 'hero', skillId: '11100113', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1468511', ...slot2, ...slot3, ...slot4, ...slot5],
    };
    const frantaOpt = solveGearOptimization(frantaConfig);
    const frantaBrute = bruteForceEvaluateSubset(
      frantaConfig,
      {
        1: [frantaTeam.mainDps.equips[1]!],
        2: slot2.map(makeMaxCfg),
        3: slot3.map(makeMaxCfg),
        4: slot4.map(makeMaxCfg),
        5: slot5.map(makeMaxCfg),
      },
      [frantaTeam.mainDps.soul],
    );
    assertTopParity(frantaOpt.overall, frantaBrute.overall, 'franta-overall');
    assertTopParity(frantaOpt.best4pc, frantaBrute.best4pc, 'franta-4pc');

    // Part B: mainDps hero catalog allAllies buff (hb-101007-t1 -> petPool) on pure pet skill
    const petBuffTeam: TeamConfig = {
      mainDps: {
        ...makeHero('101007', 6, '500001'),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1468211') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [
        { id: 'hb-101007-t1', enabled: true, sourceRole: 'mainDps' },
        { id: 'hb-101007-e', enabled: true, sourceRole: 'mainDps', level: 11 },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const petBuffConfig: OptimizerConfig = {
      teamConfig: petBuffTeam,
      enemyConfig: makeEnemy(true),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'pet', actor: 'pet', skillId: '50000102', skillLevel: 5, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1468211', ...slot2, ...slot3, ...slot4, ...slot5],
    };
    const petBuffOpt = solveGearOptimization(petBuffConfig);
    const petBuffBrute = bruteForceEvaluateSubset(
      petBuffConfig,
      {
        1: [petBuffTeam.mainDps.equips[1]!],
        2: slot2.map(makeMaxCfg),
        3: slot3.map(makeMaxCfg),
        4: slot4.map(makeMaxCfg),
        5: slot5.map(makeMaxCfg),
      },
      [petBuffTeam.mainDps.soul],
    );
    assertTopParity(petBuffOpt.overall, petBuffBrute.overall, 'main-pet-catalog-overall');
  });

  it('keeps mainDps.pet alive during 4pc set probing so allAllies 4pc bonuses apply to pure pet skills (Set 11 vs Set 13)', () => {
    const makeMaxCfg = (id: string): EquipSlotConfig => ({
      equipId: id,
      quality: 5,
      enhanceLevel: 15,
      star: 6,
    });
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('109002', 0, '500001'),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1467911') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const s2 = ['1461711', '1462511', '1467311', '1463311'];
    const s3 = ['1461811', '1462611', '1467411', '1463411'];
    const s4 = ['1461911', '1462911', '1467511', '1463511'];
    const s5 = ['1462211', '1463211', '1467711', '1463811'];
    const optConfig: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: makeEnemy(true),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'pet', actor: 'pet', skillId: '50000102', skillLevel: 5, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1467911', ...s2, ...s3, ...s4, ...s5],
    };
    const optRes = solveGearOptimization(optConfig);
    const brute = bruteForceEvaluateSubset(
      optConfig,
      {
        1: [team.mainDps.equips[1]!],
        2: s2.map(makeMaxCfg),
        3: s3.map(makeMaxCfg),
        4: s4.map(makeMaxCfg),
        5: s5.map(makeMaxCfg),
      },
      [team.mainDps.soul],
    );
    expect(optRes.overall[0].score).toBe(brute.overall[0].score);
    expect(optRes.overall[0].activeSetCounts['11']).toBe(4);
    expect(optRes.overall).toHaveLength(Math.min(5, brute.overall.length));
    for (let i = 0; i < optRes.overall.length; i++) {
      expect(optRes.overall[i].score).toBe(brute.overall[i].score);
    }
    expect(optRes.best4pc).toHaveLength(Math.min(5, brute.best4pc.length));
    for (let i = 0; i < optRes.best4pc.length; i++) {
      expect(optRes.best4pc[i].score).toBe(brute.best4pc[i].score);
    }
  });

  it('matches brute-force for live Bug #3 when 500137 (磐甲兽) is equipped directly on mainDps.pet', () => {
    const makeMaxCfg = (id: string): EquipSlotConfig => ({
      equipId: id,
      quality: 5,
      enhanceLevel: 15,
      star: 6,
    });
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('101007', 0, '500137'),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1468211') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [
        { id: 'conv-pet-500135-5101309-1', enabled: true, sourceRole: 'mainDps' },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const s2 = ['1461711', '1464111', '1467311'];
    const s3 = ['1461811', '1464211', '1467411'];
    const s4 = ['1462711', '1467611'];
    const s5 = ['1463011', '1467811'];
    const optConfig: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: makeEnemy(false),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'combo',
      comboEntries: [
        { id: 'e', actor: 'hero', skillId: '10100712', skillLevel: 11, count: 1 },
        { id: 'pet', actor: 'pet', skillId: '50013701', skillLevel: 5, count: 1 },
      ],
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1468211', ...s2, ...s3, ...s4, ...s5],
    };
    const optRes = solveGearOptimization(optConfig);
    const brute = bruteForceEvaluateSubset(
      optConfig,
      {
        1: [team.mainDps.equips[1]!],
        2: s2.map(makeMaxCfg),
        3: s3.map(makeMaxCfg),
        4: s4.map(makeMaxCfg),
        5: s5.map(makeMaxCfg),
      },
      [team.mainDps.soul],
    );
    expect(optRes.overall).toHaveLength(Math.min(5, brute.overall.length));
    for (let i = 0; i < optRes.overall.length; i++) {
      expect(optRes.overall[i].score).toBe(brute.overall[i].score);
      if (i > 0) expect(optRes.overall[i - 1].score).toBeGreaterThanOrEqual(optRes.overall[i].score);
    }
  });

  it('matches brute-force for coop2p with teammate enemy 221/234 debuffs, custom actionTagsOverride (1014), single-mode effectiveCritRate, and COUNTER_DMG_MULT (232)', () => {
    const makeMaxCfg = (id: string): EquipSlotConfig => ({
      equipId: id,
      quality: 5,
      enhanceLevel: 15,
      star: 6,
    });
    const coopTeam: TeamConfig = {
      mainDps: {
        ...makeHero('109002', 0),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1468711') },
      },
      teammate1: makeHero('107003', 6),
      teammate2: null,
      checkedBuffs: [
        { id: 'hb-107003-q-break234', enabled: true, sourceRole: 'teammate1', level: 11 },
        { id: 'hb-107003-q-vuln', enabled: true, sourceRole: 'teammate1', level: 11 },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const s2 = ['1460111', '1461711', '1462511'];
    const s3 = ['1460211', '1461811', '1462611'];
    const s4 = ['1460511', '1462111', '1462811']; // 1460511 & 1462811 carry affix 1014 ('普攻')
    const s5 = ['1460711', '1462411', '1463111'];
    const coopConfig: OptimizerConfig = {
      teamConfig: coopTeam,
      enemyConfig: makeEnemy(true),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: {
        id: 'coop',
        actor: 'hero',
        skillId: 'coop2p',
        skillLevel: 1,
        count: 1,
        specialAction: 'coop2p',
        customMult: 150000,
        actionTagsOverride: ['普攻', '火'],
      },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1468711', ...s2, ...s3, ...s4, ...s5],
    };
    const coopOpt = solveGearOptimization(coopConfig);
    const coopBrute = bruteForceEvaluateSubset(
      coopConfig,
      {
        1: [coopTeam.mainDps.equips[1]!],
        2: s2.map(makeMaxCfg),
        3: s3.map(makeMaxCfg),
        4: s4.map(makeMaxCfg),
        5: s5.map(makeMaxCfg),
      },
      [coopTeam.mainDps.soul],
    );
    expect(coopOpt.overall).toHaveLength(Math.min(5, coopBrute.overall.length));
    for (let i = 0; i < coopOpt.overall.length; i++) {
      expect(coopOpt.overall[i].score).toBe(coopBrute.overall[i].score);
      expect(coopOpt.overall[i].effectiveCritRate).toBeCloseTo(coopBrute.overall[i].effectiveCritRate, 6);
      if (i > 0) expect(coopOpt.overall[i - 1].score).toBeGreaterThanOrEqual(coopOpt.overall[i].score);
    }

    // COUNTER_DMG_MULT (232) on Water skill vs Fire enemy
    const counterTeam: TeamConfig = {
      mainDps: {
        ...makeHero('109002', 0),
        soul: { soulId: '10074', level: 100, stage: 5 },
        equips: { 1: makeMaxCfg('1467911') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [
        {
          id: 'counter-232',
          name: '克制增伤 +35%',
          target: 'mainDps',
          attrId: ATTR_ID.COUNTER_DMG_MULT,
          injectMode: 'fixedAdd',
          value: 0.35,
        },
      ],
      bugMode: 'live',
    };
    const counterConfig: OptimizerConfig = {
      teamConfig: counterTeam,
      enemyConfig: { ...makeEnemy(false), elementsOverride: ['火'] },
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'single',
      singleEntry: { id: 'e', actor: 'hero', skillId: '10900212', skillLevel: 11, count: 1 },
      sortMetric: 'expected',
      topN: 5,
      candidateEquipIds: ['1467911', '1461711', '1467311', '1461811', '1467411', '1461911', '1467511', '1462211', '1467711'],
    };
    const counterOpt = solveGearOptimization(counterConfig);
    const counterBrute = bruteForceEvaluateSubset(
      counterConfig,
      {
        1: [counterTeam.mainDps.equips[1]!],
        2: ['1461711', '1467311'].map(makeMaxCfg),
        3: ['1461811', '1467411'].map(makeMaxCfg),
        4: ['1461911', '1467511'].map(makeMaxCfg),
        5: ['1462211', '1467711'].map(makeMaxCfg),
      },
      [counterTeam.mainDps.soul],
    );
    expect(counterOpt.overall).toHaveLength(Math.min(5, counterBrute.overall.length));
    for (let i = 0; i < counterOpt.overall.length; i++) {
      expect(counterOpt.overall[i].score).toBe(counterBrute.overall[i].score);
      expect(counterOpt.overall[i].nonCrit).toBe(counterBrute.overall[i].nonCrit);
      expect(counterOpt.overall[i].crit).toBe(counterBrute.overall[i].crit);
      expect(counterOpt.overall[i].expected).toBe(counterBrute.overall[i].expected);
    }
  });

  it('maintains 100% float32 brute-force parity for segment-level ComboEntries, triggered overdrive, and standalone 9-element overdrive', () => {
    const segBuilt = buildSkillSegments('101010', '10101001', 5, 6);
    const segA2 = segBuilt.segments.find((s) => s.id === 'a2')!;
    const segSh = segBuilt.segments.find((s) => s.id === 'special_heavy')!;
    const skillSeg = buildSkillSegments('101010', '10101012', 5, 6).segments.find(
      (s) => s.id === 'skill',
    )!;

    const makeMaxCfg = (equipId: string): EquipSlotConfig => {
      const eq = getEquipsBySlot(1)
        .concat(getEquipsBySlot(2), getEquipsBySlot(3), getEquipsBySlot(4), getEquipsBySlot(5))
        .find((e) => e.id === equipId)!;
      return { equipId: eq.id, quality: 5, enhanceLevel: Math.min(15, eq.maxLevel), star: eq.maxStar };
    };

    const yuzTeamSoul: SoulConfig = { soulId: '10074', level: 100, stage: 5, activePassive: true };
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('101010', 6),
        soul: yuzTeamSoul,
        equips: { 1: makeMaxCfg('1467911') },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    // 1. Combo with individual segments + triggered Wind/Light overdrive + standalone multi-element overdrive
    const comboEntries: ComboEntry[] = [
      {
        id: 'tushan-a2',
        actor: 'hero',
        skillId: '10101001',
        skillLevel: 5,
        segmentId: segA2.id,
        segmentLabel: segA2.label,
        groupIndices: segA2.groupIndices,
        groupHitCounts: segA2.groupHitCounts,
        count: 1,
      },
      {
        id: 'tushan-sh-od',
        actor: 'hero',
        skillId: '10101001',
        skillLevel: 5,
        segmentId: segSh.id,
        segmentLabel: segSh.label,
        groupIndices: segSh.groupIndices,
        groupHitCounts: segSh.groupHitCounts,
        includeTriggeredOverdrive: true,
        overdriveMarkStacks: 2,
        count: 1,
      },
      {
        id: 'tushan-e-light-od',
        actor: 'hero',
        skillId: '10101012',
        skillLevel: 5,
        segmentId: skillSeg.id,
        segmentLabel: skillSeg.label,
        groupIndices: skillSeg.groupIndices,
        groupHitCounts: skillSeg.groupHitCounts,
        includeTriggeredOverdrive: true,
        count: 1,
      },
      {
        id: 'standalone-fire-od',
        actor: 'hero',
        skillId: '__special_overdriveBurst',
        skillLevel: 1,
        count: 1,
        specialAction: 'overdriveBurst',
        specialElement: '火',
        specialStacks: 4,
      },
      {
        id: 'standalone-fire-burn',
        actor: 'hero',
        skillId: '__special_fireOverdriveBurn',
        skillLevel: 1,
        count: 1,
        specialAction: 'fireOverdriveBurn',
        specialElement: '火',
        specialStacks: 4,
      },
      {
        id: 'standalone-dark-od',
        actor: 'hero',
        skillId: '__special_overdriveBurst',
        skillLevel: 1,
        count: 1,
        specialAction: 'overdriveBurst',
        specialElement: '暗',
        specialStacks: 3,
      },
    ];

    const s2 = ['1461711', '1467311'];
    const s3 = ['1461811', '1467411'];
    const s4 = ['1461911', '1467511'];
    const s5 = ['1462211', '1467711'];

    const comboOptCfg: OptimizerConfig = {
      teamConfig: team,
      enemyConfig: makeEnemy(true),
      lockedSlots: { 1: true, soul: true },
      quality: 5,
      enhanceLevel: 15,
      useMaxStar: true,
      soulLevel: 100,
      soulStage: 5,
      rarityFilter: '5star',
      targetMode: 'combo',
      comboEntries,
      sortMetric: 'expected',
      topN: 6,
      minCritRate: 0.25,
      candidateEquipIds: ['1467911', ...s2, ...s3, ...s4, ...s5],
    };

    const optCombo = solveGearOptimization(comboOptCfg);
    const bruteCombo = bruteForceEvaluateSubset(
      comboOptCfg,
      {
        1: [team.mainDps.equips[1]!],
        2: s2.map(makeMaxCfg),
        3: s3.map(makeMaxCfg),
        4: s4.map(makeMaxCfg),
        5: s5.map(makeMaxCfg),
      },
      [yuzTeamSoul],
    );
    expect(optCombo.overall).toHaveLength(Math.min(6, bruteCombo.overall.length));
    for (let i = 0; i < optCombo.overall.length; i++) {
      expect(optCombo.overall[i].score).toBe(bruteCombo.overall[i].score);
      expect(optCombo.overall[i].nonCrit).toBe(bruteCombo.overall[i].nonCrit);
      expect(optCombo.overall[i].crit).toBe(bruteCombo.overall[i].crit);
      expect(optCombo.overall[i].expected).toBe(bruteCombo.overall[i].expected);
      expect(optCombo.overall[i].effectiveCritRate).toBeCloseTo(bruteCombo.overall[i].effectiveCritRate, 6);
    }

    // 2. Single-segment objective with triggered overdrive and minCritRate
    const singleSegCfg: OptimizerConfig = {
      ...comboOptCfg,
      targetMode: 'single',
      comboEntries: undefined,
      singleEntry: comboEntries[1],
    };
    const optSingle = solveGearOptimization(singleSegCfg);
    const bruteSingle = bruteForceEvaluateSubset(
      singleSegCfg,
      {
        1: [team.mainDps.equips[1]!],
        2: s2.map(makeMaxCfg),
        3: s3.map(makeMaxCfg),
        4: s4.map(makeMaxCfg),
        5: s5.map(makeMaxCfg),
      },
      [yuzTeamSoul],
    );
    expect(optSingle.overall).toHaveLength(Math.min(6, bruteSingle.overall.length));
    for (let i = 0; i < optSingle.overall.length; i++) {
      expect(optSingle.overall[i].score).toBe(bruteSingle.overall[i].score);
      expect(optSingle.overall[i].nonCrit).toBe(bruteSingle.overall[i].nonCrit);
      expect(optSingle.overall[i].crit).toBe(bruteSingle.overall[i].crit);
      expect(optSingle.overall[i].expected).toBe(bruteSingle.overall[i].expected);
      expect(optSingle.overall[i].effectiveCritRate).toBeCloseTo(bruteSingle.overall[i].effectiveCritRate, 6);
    }
  });
});
