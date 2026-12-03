import { describe, expect, it } from 'vitest';
import { getEquip, getEquipsBySlot } from '@/data/loader';
import { buildEquipCandidate } from '@/optimizer/pruner';
import {
  ATTR_ID,
  buildFrozenTeamEnv,
  computeHeroEquipAndSetStage2,
  computeHeroStage2PreFeedback,
  computeMarginalGains,
  computePetStagePanel,
  evaluateCombo,
  evaluateHeroConversionMath,
  evaluateMainDpsWithFrozenEnv,
  evaluatePetConversionMath,
  evaluateSingleSkill,
  getAllHeroConversions,
  getAllPetConversions,
  resolveSingleEquipAffixLevels,
  resolveStage3Attribute,
  resolveTeamEnvironment,
  type EnemyConfig,
  type HeroBuildConfig,
  type PetPotentials,
  type TeamConfig,
} from '../index';

const DEFAULT_POT: PetPotentials = {
  hp: 3,
  atk: 3,
  def: 3,
  breakValue: 3,
  critRate: 3,
  overdrive: 3,
};

function makeHero(heroId: string, constellation = 6, petId?: string): HeroBuildConfig {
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
    enemyId: null,
    level: 100,
    isBroken,
    levelSuppressionEnabled: false,
    partMultiplier: 1.0,
    worldConflictModifier: 1.0,
    shield: 0,
    defOverride: 1000,
  };
}

describe('88-Conversion Catalog, 6 Live-Game Bugs, Circularity & Optimizer Env', () => {
  it('executes ALL 88 conversions (14 hero + 74 pet) cleanly in both live and fixed modes', () => {
    const heroConvs = getAllHeroConversions();
    const petConvs = getAllPetConversions();
    expect(heroConvs).toHaveLength(14);
    expect(petConvs).toHaveLength(74);

    for (const mode of ['live', 'fixed'] as const) {
      for (const hc of heroConvs) {
        const res = evaluateHeroConversionMath(hc, 15000, hc.maxStacks, { mode });
        expect(Number.isFinite(res.perStackValue)).toBe(true);
        expect(Number.isFinite(res.totalValue)).toBe(true);
        expect(hc.targetAttrIds.length).toBeGreaterThan(0);
      }
      for (const pc of petConvs) {
        for (const lvDef of pc.levels) {
          const res = evaluatePetConversionMath(pc, lvDef.level, 1500, pc.maxStacks, { mode });
          expect(Number.isFinite(res.perStackValue)).toBe(true);
          expect(Number.isFinite(res.totalValue)).toBe(true);
        }
      }
    }
  });

  it('Bug 1 (500871 玉鳞玄龙): live locks to -2.7%/stack even at 0 OD; fixed scales from -0.5% to -2.7%/stack at 1500 OD', () => {
    const conv = getAllPetConversions().find((c) => c.id === 'conv-pet-500871-5101643-66-冰')!;

    const liveAt0 = evaluatePetConversionMath(conv, 1, 0, 5, { mode: 'live' });
    expect(liveAt0.bugActive).toBe(true);
    expect(liveAt0.perStackValue).toBeCloseTo(-0.027, 6);
    expect(liveAt0.totalValue).toBeCloseTo(-0.135, 6);

    const fixedAt0 = evaluatePetConversionMath(conv, 1, 0, 5, { mode: 'fixed' });
    expect(fixedAt0.bugActive).toBe(false);
    expect(fixedAt0.perStackValue).toBeCloseTo(-0.005, 6);
    expect(fixedAt0.totalValue).toBeCloseTo(-0.025, 6);

    const fixedAt1500 = evaluatePetConversionMath(conv, 1, 1500, 5, { mode: 'fixed' });
    expect(fixedAt1500.perStackValue).toBeCloseTo(-0.027, 6);
    expect(fixedAt1500.totalValue).toBeCloseTo(-0.135, 6);
  });

  it('Bug 2 (Flower 6 pets 500123/124/125/164/165/166): live is uncapped; fixed caps at 15% (or 5%/stack)', () => {
    const flowerIds = [
      'conv-pet-500123-50012302-53-风',
      'conv-pet-500124-50012402-53-风',
      'conv-pet-500125-50012502-53-风',
      'conv-pet-500164-50016402-58-雷',
      'conv-pet-500165-50016502-58-雷',
      'conv-pet-500166-50016602-58-雷',
    ];
    for (const id of flowerIds) {
      const conv = getAllPetConversions().find((c) => c.id === id)!;
      const lv5Cap = conv.levels[4].cap!;

      const liveHighOd = evaluatePetConversionMath(conv, 5, 3000, 1, { mode: 'live' });
      expect(liveHighOd.bugActive).toBe(true);
      expect(liveHighOd.perStackValue).toBeGreaterThan(lv5Cap);

      const fixedHighOd = evaluatePetConversionMath(conv, 5, 3000, 1, { mode: 'fixed' });
      expect(fixedHighOd.bugActive).toBe(false);
      expect(fixedHighOd.perStackValue).toBeCloseTo(lv5Cap, 6);
    }
  });

  it('Bug 3 (500135 普隆 / 500137 磐甲兽): live reads target Earth ally DEF*30%; fixed reads pet DEF*30%', () => {
    // 101007 芃芃 is 火/地 (Earth element); 500137 磐甲兽
    const earthHero = makeHero('101007', 0, '500137');
    const baseTeam = (mode: 'live' | 'fixed'): TeamConfig => ({
      mainDps: earthHero,
      teammate1: null,
      teammate2: null,
      checkedBuffs: [{ id: 'conv-pet-500135-5101309-1', enabled: true }],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: mode,
    });

    const liveRes = resolveTeamEnvironment(baseTeam('live'));
    const fixedRes = resolveTeamEnvironment(baseTeam('fixed'));
    const heroDef2 = liveRes.heroes.mainDps!.stage2[ATTR_ID.DEF];
    const petDef2 = fixedRes.pets.mainDps!.stage2[ATTR_ID.DEF];
    expect(heroDef2).not.toBeCloseTo(petDef2, 1);

    const liveConv = liveRes.conversions.find((c) => c.id.startsWith('conv-pet-500135-5101309-1'))!;
    const fixedConv = fixedRes.conversions.find((c) => c.id === 'conv-pet-500135-5101309-1')!;
    expect(liveConv.sourceValue).toBeCloseTo(heroDef2, 4);
    expect(liveConv.totalValue).toBeCloseTo(heroDef2 * 0.3, 2);
    expect(fixedConv.sourceValue).toBeCloseTo(petDef2, 4);
    expect(fixedConv.totalValue).toBeCloseTo(petDef2 * 0.3, 2);
  });

  it('Bug 4 (500557 小黑小白 / 500558 黑白无安): live multiplies 150% CD via pct; fixed adds directly', () => {
    for (const petId of ['500557', '500558']) {
      const convId = `conv-pet-${petId}-${petId}01-8`;
      const team = (mode: 'live' | 'fixed'): TeamConfig => ({
        mainDps: makeHero('101003', 0, petId),
        teammate1: null,
        teammate2: null,
        checkedBuffs: [{ id: convId, enabled: true }],
        tuning: { marks: {}, overdriveActive: {} },
        customBuffs: [],
        bugMode: mode,
      });

      const liveRes = resolveTeamEnvironment(team('live'));
      const fixedRes = resolveTeamEnvironment(team('fixed'));
      const liveCd = liveRes.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_DMG];
      const fixedCd = fixedRes.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_DMG];
      const convAmt = liveRes.conversions.find((c) => c.id === convId)!.totalValue;

      // In live mode, pct scales base 1.5 -> 1.5 * (1 + convAmt), which is 50% larger gain than fixedAdd
      expect(liveCd).toBeCloseTo(1.5 * (1 + convAmt), 5);
      expect(fixedCd).toBeCloseTo(1.5 + convAmt, 5);
      expect(liveCd).toBeGreaterThan(fixedCd);
    }
  });

  it('Bug 5 (500537 柯瑞夏): live flags isUiIconSwapped while preserving accurate ATK/DEF math', () => {
    const team = (mode: 'live' | 'fixed'): TeamConfig => ({
      mainDps: makeHero('101003', 0, '500537'),
      teammate1: null,
      teammate2: null,
      checkedBuffs: [
        { id: 'conv-pet-500537-50053701-3', enabled: true },
        { id: 'conv-pet-500537-50053701-1', enabled: true },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: mode,
    });
    const liveRes = resolveTeamEnvironment(team('live'));
    const fixedRes = resolveTeamEnvironment(team('fixed'));

    const liveDefConv = liveRes.conversions.find((c) => c.id === 'conv-pet-500537-50053701-3')!;
    const fixedDefConv = fixedRes.conversions.find((c) => c.id === 'conv-pet-500537-50053701-3')!;
    expect(liveDefConv.isUiIconSwapped).toBe(true);
    expect(fixedDefConv.isUiIconSwapped).toBe(false);
    expect(liveDefConv.totalValue).toBeCloseTo(fixedDefConv.totalValue, 6);
  });

  it('Bug 6 (108002 璐璐卡 C6): live raises base 0.15->0.45 and cap 0.30->0.60; fixed keeps base 0.15', () => {
    const conv = getAllHeroConversions().find((c) => c.id === 'conv-hero-luluka-passive-critdmg-g6')!;

    const liveAt15k = evaluateHeroConversionMath(conv, 15000, 1, { mode: 'live' });
    expect(liveAt15k.bugActive).toBe(true);
    expect(liveAt15k.totalValue).toBeCloseTo(0.6, 6);

    const fixedAt15k = evaluateHeroConversionMath(conv, 15000, 1, { mode: 'fixed' });
    expect(fixedAt15k.bugActive).toBe(false);
    expect(fixedAt15k.totalValue).toBeCloseTo(0.3, 6);

    const fixedAt45k = evaluateHeroConversionMath(conv, 45000, 1, { mode: 'fixed' });
    expect(fixedAt45k.totalValue).toBeCloseTo(0.6, 6);
  });

  it('enforces zero circularity between pet bond feedback (+100/+20/+400/+50) and pet bond inheritance (8%+1%*Lv)', () => {
    const heroWithBond0 = makeHero('101003', 0, undefined);
    const pre = computeHeroStage2PreFeedback(heroWithBond0);
    const petBond10 = computePetStagePanel(
      {
        petId: '500001',
        level: 100,
        pulseNodes: 20,
        potentials: DEFAULT_POT,
        bondLevel: 10,
        factors: [],
        mode: 'standard',
      },
      pre.stage2PreFeedback,
    );

    const team: TeamConfig = {
      mainDps: {
        ...heroWithBond0,
        pet: {
          petId: '500001',
          level: 100,
          pulseNodes: 20,
          potentials: DEFAULT_POT,
          bondLevel: 10,
          factors: [],
          mode: 'standard',
        },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };

    const resolved = resolveTeamEnvironment(team);
    const heroSnap = resolved.heroes.mainDps!;
    const petSnap = resolved.pets.mainDps!;

    // Hero Stage 2 received exactly +100 ATK / +20 DEF / +400 HP / +50 OD
    expect(heroSnap.stage2[ATTR_ID.ATK] - heroSnap.stage2PreFeedback[ATTR_ID.ATK]).toBe(100);
    expect(heroSnap.stage2[ATTR_ID.DEF] - heroSnap.stage2PreFeedback[ATTR_ID.DEF]).toBe(20);
    expect(heroSnap.stage2[ATTR_ID.HP] - heroSnap.stage2PreFeedback[ATTR_ID.HP]).toBe(400);
    expect(heroSnap.stage2[ATTR_ID.OVERDRIVE] - heroSnap.stage2PreFeedback[ATTR_ID.OVERDRIVE]).toBe(50);

    // Pet inheritance was computed strictly from stage2PreFeedback (NOT post-feedback!)
    expect(petSnap.bondInheritanceExact[ATTR_ID.ATK]).toBe(petBond10.bondInheritanceExact[ATTR_ID.ATK]);
    expect(petSnap.bondInheritanceExact[ATTR_ID.ATK]).not.toBeCloseTo(
      heroSnap.stage2[ATTR_ID.ATK] * 0.18,
      2,
    );
  });

  it('FrozenTeamEnv + evaluateMainDpsWithFrozenEnv matches full resolveTeamEnvironment identically', () => {
    const mainDps: HeroBuildConfig = {
      ...makeHero('101003', 6, '500001'),
      soul: { soulId: '10241', level: 100, stage: 5 },
      equips: {
        1: { equipId: '1468111', quality: 5, enhanceLevel: 15 },
        2: { equipId: '1460111', quality: 5, enhanceLevel: 15 },
        3: { equipId: '1460211', quality: 5, enhanceLevel: 15 },
      },
    };
    const teammate1 = makeHero('108002', 6, '500044');
    const team: TeamConfig = {
      mainDps,
      teammate1,
      teammate2: null,
      checkedBuffs: [
        { id: 'conv-hero-luluka-skill-critrate', enabled: true },
        { id: 'conv-hero-luluka-passive-critdmg-g6', enabled: true },
        { id: 'hb-101003-zhuozhuo', enabled: true, stacks: 2 },
        { id: 'affix-1001', enabled: true, stacks: 10 },
      ],
      tuning: { marks: { 火: 5, 雷: 3 }, overdriveActive: { 暗: { active: true, stacks: 5 } } },
      customBuffs: [],
      bugMode: 'live',
    };
    const enemy = makeEnemy(true);

    const full = resolveTeamEnvironment(team, enemy);
    const frozenEnv = buildFrozenTeamEnv(team, enemy);
    const fast = evaluateMainDpsWithFrozenEnv(frozenEnv, mainDps.equips, mainDps.soul);

    expect(fast.mainHeroSnapshot.stage2[ATTR_ID.ATK]).toBe(full.heroes.mainDps!.stage2[ATTR_ID.ATK]);
    expect(fast.mainHeroSnapshot.stage3Preview[ATTR_ID.ATK]).toBe(full.heroes.mainDps!.stage3Preview[ATTR_ID.ATK]);
    expect(fast.mainHeroSnapshot.stage3Preview[ATTR_ID.CRIT_RATE]).toBe(
      full.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_RATE],
    );
    expect(fast.mainHeroSnapshot.stage3Preview[ATTR_ID.CRIT_DMG]).toBe(
      full.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_DMG],
    );
  });

  it('computes combo aggregation & marginal stat gains cleanly', () => {
    const team: TeamConfig = {
      mainDps: {
        ...makeHero('101003', 0, '500001'),
        equips: {
          1: { equipId: '1468111', quality: 5, enhanceLevel: 15 },
        },
      },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: { 火: 5 }, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const enemy = makeEnemy(false);
    const entries = [
      { id: 'skill-e', actor: 'hero' as const, skillId: '10100312', skillLevel: 11, count: 2 },
      { id: 'od', actor: 'hero' as const, skillId: '10100312', skillLevel: 11, count: 1, specialAction: 'overdriveBurst' as const, specialElement: '火' as const, specialStacks: 5 },
    ];
    const combo = evaluateCombo(entries, team, enemy);
    expect(combo.entries).toHaveLength(2);
    expect(combo.totalExpected).toBe(combo.entries[0].totalExpected + combo.entries[1].totalExpected);
    expect(combo.entries[0].sharePct + combo.entries[1].sharePct).toBeCloseTo(100, 6);

    const marginals = computeMarginalGains(entries, team, enemy, '火');
    expect(marginals).toHaveLength(8);
    expect(marginals.find((m) => m.key === 'atkPct10')!.relativeGainPct).toBeGreaterThan(0);
    expect(marginals.find((m) => m.key === 'elemDmg10')!.relativeGainPct).toBeGreaterThan(0);
  });

  it('activates universal souls (professionId "0") and parses multi-stat / heal+buff souls accurately', () => {
    // 1) Universal always-on soul 10014 (怀疑: +6% dmg at stage 5) on 101003 (prof=4)
    const team10014: TeamConfig = {
      mainDps: { ...makeHero('101003', 0), soul: { soulId: '10014', level: 100, stage: 5 } },
      teammate1: null,
      teammate2: null,
      checkedBuffs: [],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const res10014 = resolveTeamEnvironment(team10014);
    expect(res10014.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_BONUS]).toBeCloseTo(0.06, 5);

    // 2) Universal team soul 10252 (今日风平浪静: allAllies +4.5% ATK & +4.5% dmg at stage 1)
    const team10252: TeamConfig = {
      mainDps: makeHero('101003', 0),
      teammate1: { ...makeHero('109002', 0), soul: { soulId: '10252', level: 100, stage: 1 } },
      teammate2: null,
      checkedBuffs: [{ id: 'soul-10252', enabled: true, sourceRole: 'teammate1' }],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const res10252 = resolveTeamEnvironment(team10252);
    expect(
      res10252.heroPools.mainDps.modifiers.some((m) => m.attrId === ATTR_ID.ATK && m.injectMode === 'pct' && Math.abs(m.value - 0.045) < 1e-5),
    ).toBe(true);
    expect(
      res10252.heroPools.mainDps.modifiers.some((m) => m.attrId === ATTR_ID.GEN_DMG_BONUS && Math.abs(m.value - 0.045) < 1e-5),
    ).toBe(true);

    // 3) Heal + buff souls 10032 (唤灵: heal + allAllies +13% ATK) & 10107 (药草大丰收: heal + allAllies +12% CD)
    const teamHealBuffs: TeamConfig = {
      mainDps: makeHero('101003', 0),
      teammate1: { ...makeHero('108002', 0), soul: { soulId: '10032', level: 100, stage: 1 } }, // prof=5 match
      teammate2: { ...makeHero('107002', 0), soul: { soulId: '10107', level: 100, stage: 1 } }, // prof=5 match
      checkedBuffs: [
        { id: 'soul-10032', enabled: true, sourceRole: 'teammate1' },
        { id: 'soul-10107', enabled: true, sourceRole: 'teammate2' },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const resHeal = resolveTeamEnvironment(teamHealBuffs);
    expect(
      resHeal.heroPools.mainDps.modifiers.some((m) => m.attrId === ATTR_ID.ATK && m.injectMode === 'pct' && Math.abs(m.value - 0.13) < 1e-5),
    ).toBe(true);
    expect(resHeal.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_DMG]).toBeCloseTo(1.62, 5);

    // 4) Multi-stat 10071 (羽夜的思念: heavy CR +10% & heavy dmg +20%) on Xiaer (prof=1)
    //    & 10240 (林间舞会: allAllies dmg red +10% & dmg +10%) on Luluka (prof=5)
    const teamMulti: TeamConfig = {
      mainDps: { ...makeHero('109002', 0), soul: { soulId: '10071', level: 100, stage: 1 } },
      teammate1: { ...makeHero('108002', 0), soul: { soulId: '10240', level: 100, stage: 1 } },
      teammate2: null,
      checkedBuffs: [
        { id: 'soul-10071', enabled: true, sourceRole: 'mainDps' },
        { id: 'soul-10240', enabled: true, sourceRole: 'teammate1' },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const resMulti = resolveTeamEnvironment(teamMulti);
    const heavyCR = resolveStage3Attribute(
      ATTR_ID.CRIT_RATE,
      resMulti.heroes.mainDps!.stage2[ATTR_ID.CRIT_RATE],
      resMulti.heroPools.mainDps,
      ['重击'],
    );
    const heavyDmg = resolveStage3Attribute(
      ATTR_ID.GEN_DMG_BONUS,
      resMulti.heroes.mainDps!.stage2[ATTR_ID.GEN_DMG_BONUS] ?? 0,
      resMulti.heroPools.mainDps,
      ['重击'],
    );
    const dmgRed = resMulti.heroes.mainDps!.stage3Preview[ATTR_ID.GEN_DMG_RED];
    expect(heavyCR).toBeCloseTo(0.15, 5); // 5% base + 10% heavy CR
    expect(heavyDmg).toBeCloseTo(0.3, 5); // 20% heavy dmg + 10% team dmg
    expect(dmgRed).toBeCloseTo(0.1, 5);
  });

  it('FrozenTeamEnv handles teammate elementAllies pet conversion & allAllies Stage 2 custom buff identically', () => {
    const mainDps = makeHero('101003', 0, '500001'); // 火/木
    const teammate1 = makeHero('108002', 0, '500140'); // 炎晶甲 (elementAllies 火 -> OD)
    const team: TeamConfig = {
      mainDps,
      teammate1,
      teammate2: null,
      checkedBuffs: [
        { id: 'conv-pet-500140-50014001-229-火', enabled: true, sourceRole: 'teammate1' },
        { id: 'conv-hero-luluka-skill-critrate', enabled: true, sourceRole: 'teammate1' },
      ],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [
        {
          id: 'all-hp-pct',
          name: 'allAllies Stage 2 HP +20%',
          target: 'allAllies',
          attrId: ATTR_ID.HP,
          injectMode: 'stage2Pct',
          value: 0.2,
        },
      ],
      bugMode: 'live',
    };
    const enemy = makeEnemy(false);

    const full = resolveTeamEnvironment(team, enemy);
    const frozen = buildFrozenTeamEnv(team, enemy);
    const fast = evaluateMainDpsWithFrozenEnv(frozen, mainDps.equips, mainDps.soul);

    expect(fast.mainHeroSnapshot.stage3Preview[ATTR_ID.OVERDRIVE]).toBe(
      full.heroes.mainDps!.stage3Preview[ATTR_ID.OVERDRIVE],
    );
    expect(fast.mainHeroSnapshot.stage3Preview[ATTR_ID.CRIT_RATE]).toBe(
      full.heroes.mainDps!.stage3Preview[ATTR_ID.CRIT_RATE],
    );
  });

  it('restricts Xiaer C2 x1.15 strictly to Heavy2 (groups 25..27) and dispatches coop2p/coop3p cleanly', () => {
    const team: TeamConfig = {
      mainDps: makeHero('109002', 2),
      teammate1: null,
      teammate2: null,
      checkedBuffs: [{ id: 'hb-109002-c2', enabled: true }],
      tuning: { marks: {}, overdriveActive: {} },
      customBuffs: [],
      bugMode: 'live',
    };
    const enemy = makeEnemy(true);
    const resEnv = resolveTeamEnvironment(team, enemy);

    // Group 24 (Heavy Type 1: 105% at Lv12) must NOT be multiplied by C2 1.15x
    const g24 = evaluateSingleSkill(
      { id: 'h1', actor: 'hero', skillId: '10900201', skillLevel: 12, groupIndices: [24], count: 1 },
      team,
      enemy,
      resEnv,
    );
    expect(g24.single.breakdown.skillMult).toBeCloseTo(1.05, 5);

    // Group 25 (Heavy Type 2 hit1: 147% at Lv12) MUST be multiplied by C2 1.15x
    const g25 = evaluateSingleSkill(
      { id: 'h2-1', actor: 'hero', skillId: '10900201', skillLevel: 12, groupIndices: [25], count: 1 },
      team,
      enemy,
      resEnv,
    );
    expect(g25.single.breakdown.skillMult).toBeCloseTo(1.47 * 1.15, 5);

    // coop2p & coop3p dispatch to ComputeCoopStarResonance (Track 1, non-zero Fire damage)
    const coop2 = evaluateSingleSkill(
      { id: 'c2p', actor: 'hero', skillId: '10900201', skillLevel: 12, count: 1, specialAction: 'coop2p', customMult: 100000 },
      team,
      enemy,
      resEnv,
    );
    const coop3 = evaluateSingleSkill(
      { id: 'c3p', actor: 'hero', skillId: '10900201', skillLevel: 12, count: 1, specialAction: 'coop3p', customMult: 100000 },
      team,
      enemy,
      resEnv,
    );
    expect(coop2.single.track).toBe('normal');
    expect(coop3.single.track).toBe('normal');
    expect(coop3.single.crit).toBeGreaterThan(coop2.single.crit);
  });

  it('replaces single-piece affix levels by star instead of accumulating within the same equip (e.g. 琉璃卷云 1460811)', () => {
    const ring = getEquip('1460811')!;
    expect(ring.name).toBe('琉璃卷云');

    // Star 0: 生息 (1005) Lv.2
    expect(resolveSingleEquipAffixLevels(ring.entries, 0)).toEqual({ '1005': 2 });
    // Star 1: 1005 Lv.2, 1007 Lv.1
    expect(resolveSingleEquipAffixLevels(ring.entries, 1)).toEqual({ '1005': 2, '1007': 1 });
    // Star 2: 1005 upgrades to Lv.3 (MUST NOT accumulate to 2+3=5!)
    expect(resolveSingleEquipAffixLevels(ring.entries, 2)).toEqual({ '1005': 3, '1007': 1 });
    // Star 6: 1005 Lv.3, 1007 Lv.3, 1024 Lv.2
    expect(resolveSingleEquipAffixLevels(ring.entries, 6)).toEqual({
      '1005': 3,
      '1007': 3,
      '1024': 2,
    });

    // Engine Stage 2 equip resolution at star 2
    const heroStar2: HeroBuildConfig = {
      ...makeHero('101010', 0),
      equips: {
        5: { equipId: '1460811', quality: 5, enhanceLevel: 15, star: 2 },
      },
    };
    expect(computeHeroEquipAndSetStage2(heroStar2).affixLevels).toEqual({
      '1005': 3,
      '1007': 1,
    });

    // Optimizer pruner matches single-piece resolution at star 2 & star 6
    const candStar2 = buildEquipCandidate(5, { equipId: '1460811', quality: 5, enhanceLevel: 15, star: 2 });
    expect(candStar2?.affixContrib).toEqual({ '1005': 3, '1007': 1 });
    const candStar6 = buildEquipCandidate(5, { equipId: '1460811', quality: 5, enhanceLevel: 15, star: 6 });
    expect(candStar6?.affixContrib).toEqual({ '1005': 3, '1007': 3, '1024': 2 });

    // Separate slots wearing pieces with the same affix (1005) still sum their resolved per-piece levels
    const secondEquip = getEquipsBySlot(2).find((e) =>
      e.entries.some((x) => x.id === '1005'),
    );
    expect(secondEquip).toBeTruthy();
    const expectedSecond1005 = resolveSingleEquipAffixLevels(
      secondEquip!.entries,
      secondEquip!.maxStar,
    )['1005']!;
    expect(expectedSecond1005).toBeGreaterThan(0);
    const heroTwoPieces: HeroBuildConfig = {
      ...makeHero('101010', 0),
      equips: {
        [secondEquip!.slot]: {
          equipId: secondEquip!.id,
          quality: 5,
          enhanceLevel: 15,
          star: secondEquip!.maxStar,
        },
        5: { equipId: '1460811', quality: 5, enhanceLevel: 15, star: 2 },
      },
    };
    expect(computeHeroEquipAndSetStage2(heroTwoPieces).affixLevels['1005']).toBe(
      3 + expectedSecond1005,
    );
  });
});
