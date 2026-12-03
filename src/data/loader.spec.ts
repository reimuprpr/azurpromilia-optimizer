import { describe, expect, it } from 'vitest';
import {
  dataset,
  getAffix,
  getAttribute,
  getDatasetMeta,
  getEnemy,
  getEnemyStatsAtLevel,
  getEquip,
  getEquipSet,
  getEquipsBySet,
  getEquipsBySlot,
  getFood,
  getHero,
  getHeroSkill,
  getOverrides,
  getPet,
  getPetFactor,
  getSoul,
  getSoulPassiveLevel,
} from './loader';

describe('Static dataset loader (M0)', () => {
  it('validates complete entity counts in meta and dataset arrays', () => {
    const meta = getDatasetMeta();
    expect(meta.license).toBe('CC BY-NC 4.0');
    expect(meta.sourcePackageVersion).toBe('3217420');
    expect(meta.counts.heroes).toBe(23);
    expect(meta.counts.equips).toBe(147);
    expect(meta.counts.sets).toBe(10);
    expect(meta.counts.affixes).toBe(23);
    expect(meta.counts.souls).toBe(77);
    expect(meta.counts.pets).toBe(215);
    expect(meta.counts.enemies).toBe(390);
    expect(meta.counts.statConversions).toBe(88);
    expect(meta.counts.knownBugs).toBe(6);

    expect(dataset.heroes).toHaveLength(23);
    expect(dataset.equips).toHaveLength(147);
    expect(dataset.equipSets).toHaveLength(10);
    expect(dataset.equipAffixes).toHaveLength(23);
    expect(dataset.souls).toHaveLength(77);
    expect(dataset.pets).toHaveLength(215);
    expect(dataset.petFactors).toHaveLength(234);
    expect(dataset.enemies).toHaveLength(390);
    expect(dataset.attributes.heroAttributes).toHaveLength(193);
  });

  it('resolves hero, skills, starGift runes, and attribute indexes', () => {
    const xiaer = getHero('109002');
    expect(xiaer?.name).toBe('夏儿');
    expect(xiaer?.baseLevels).toHaveLength(100);
    expect(xiaer?.ranks).toHaveLength(12);
    expect(xiaer?.ranks.reduce((s, r) => s + r.runes.length, 0)).toBe(60);

    const skill = getHeroSkill('109002', '10900201');
    expect(skill?.title).toBe('流水贯石');
    expect(skill?.levels).toHaveLength(12);

    expect(getAttribute('229')?.name).toBe('超限强度');
  });

  it('resolves equipment, sets, affixes, souls, and foods', () => {
    const slot1 = getEquipsBySlot(1);
    expect(slot1.length).toBeGreaterThan(0);
    expect(getEquip(slot1[0].id)?.name).toBe(slot1[0].name);

    const set7 = getEquipSet('7');
    expect(set7?.name).toBe('长空协奏');
    expect(getEquipsBySet('7').length).toBeGreaterThan(0);

    expect(getAffix('1001')?.name).toBe('累势');
    expect(getSoul('10001')?.name).toBe('汁石就是力量');
    expect(getSoulPassiveLevel('1900480', 1)?.name).toBe('汁石就是力量');
    expect(getFood('9005105')?.name).toContain('珍珠薯泥');
  });

  it('routes standard pet pulse 2001/2003/2005 and 7/229/230/231 correctly and exposes traits', () => {
    const pet = getPet('500258');
    expect(pet?.name).toBe('小芽狐');
    const lastStage = pet?.pulseStages.at(-1);
    const lastNode = lastStage?.nodes.at(-1);
    expect(lastNode?.cumulativeSkillLevels).toBe(4);

    for (const id of ['2001', '2003', '2005']) {
      const b = lastNode?.cumulativeBonuses.find((x) => x.id === id);
      expect(b?.standardStage).toBe(1);
      expect(b?.arenaStage).toBe(2);
    }
    for (const id of ['7', '230']) {
      const b = lastNode?.cumulativeBonuses.find((x) => x.id === id);
      expect(b?.standardStage).toBe(1);
      expect(b?.arenaStage).toBe(1);
    }

    // Overdrive template pet (e.g., 玉鳞玄龙 500871) with 229 & 231 pulse bonuses + innate traits
    const dragon = getPet('500871');
    const dragonLast = dragon?.pulseStages.at(-1)?.nodes.at(-1);
    for (const id of ['229', '230', '231']) {
      const b = dragonLast?.cumulativeBonuses.find((x) => x.id === id);
      expect(b?.standardStage).toBe(1);
      expect(b?.arenaStage).toBe(1);
    }
    expect(dragon?.traits.some((t) => t.id === '5101643' && t.title === '极寒王威')).toBe(true);

    expect(pet?.battleSkills[0]?.maxLevel).toBe(5);
    expect(getPetFactor('531019')?.name).toBe('心理阴影');
  });

  it('resolves enemy stats at level, default 150 critDamage fallback, and overrides payload', () => {
    const boss = getEnemy('300082');
    expect(boss?.name).toBe('霜刃狼');
    const lv80 = getEnemyStatsAtLevel('300082', 80);
    expect(lv80?.level).toBe(80);
    expect(lv80?.defense).toBeGreaterThan(0);

    const noStatsEnemy = getEnemy('320001');
    expect(noStatsEnemy?.critDamage).toBe(150);

    const ov = getOverrides();
    expect(Object.keys(ov.petBondFeedback).length).toBeGreaterThan(0);
    expect(Object.keys(ov.statConversions).length).toBeGreaterThan(0);
  });

  it('populates accurate canonical elements for all 23 heroes, 215 pets, and 390 enemies', () => {
    const elemMap = dataset.attributes.elementNames;
    const validElemIds = new Set(Object.keys(elemMap));
    const validElemNames = new Set(Object.values(elemMap));
    expect([...validElemIds].sort()).toEqual(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

    const buffCatalogHeroes = (
      getOverrides().buffCatalog.heroTeamBuffs as Array<{ heroId: string; element: string }>
    ) ?? [];
    const expectedByHeroId = new Map(
      buffCatalogHeroes.map((h) => [h.heroId, h.element.split('/').map((s) => s.trim())]),
    );

    // 1. All 23 heroes
    expect(dataset.heroes).toHaveLength(23);
    for (const hero of dataset.heroes) {
      expect(hero.elementIds.length).toBeGreaterThanOrEqual(1);
      expect(hero.elementIds.length).toBeLessThanOrEqual(2);
      expect(hero.elementNames).toHaveLength(hero.elementIds.length);
      for (let i = 0; i < hero.elementIds.length; i++) {
        const eid = hero.elementIds[i];
        const ename = hero.elementNames[i];
        expect(validElemIds.has(eid)).toBe(true);
        expect(elemMap[eid]).toBe(ename);
      }
      if (hero.elementIds.length > 1) {
        expect(hero.elementIds).not.toContain('0');
        expect(hero.elementNames).not.toContain('无');
      }
      expect(hero.elementNames).toEqual(expectedByHeroId.get(hero.id));
    }

    // Representative hero checks (dual, single, neutral, primary-first order)
    expect(getHero('101003')?.elementIds).toEqual(['1', '4']);
    expect(getHero('101003')?.elementNames).toEqual(['火', '木']);
    expect(getHero('109002')?.elementIds).toEqual(['6', '8']);
    expect(getHero('109002')?.elementNames).toEqual(['水', '光']);
    expect(getHero('107003')?.elementIds).toEqual(['6', '4']);
    expect(getHero('107003')?.elementNames).toEqual(['水', '木']);
    expect(getHero('102001')?.elementIds).toEqual(['2']);
    expect(getHero('102001')?.elementNames).toEqual(['风']);
    expect(getHero('199001')?.elementIds).toEqual(['0']);
    expect(getHero('199001')?.elementNames).toEqual(['无']);

    // 2. All 215 pets
    expect(dataset.pets).toHaveLength(215);
    for (const pet of dataset.pets) {
      expect(validElemIds.has(pet.primaryElement)).toBe(true);
      expect(pet.primaryElement).not.toBe('0');
      expect(pet.primaryElementName).toBe(`${elemMap[pet.primaryElement]}属性`);
      expect(pet.elements.length).toBeGreaterThanOrEqual(1);
      expect(pet.elements[0]).toBe(elemMap[pet.primaryElement]);
      for (const elName of pet.elements) {
        expect(validElemNames.has(elName)).toBe(true);
      }
    }

    // 3. All 390 enemies
    expect(dataset.enemies).toHaveLength(390);
    for (const enemy of dataset.enemies) {
      expect(enemy.enemyTypeId.length).toBeGreaterThan(0);
      expect(enemy.elementIds.length).toBeGreaterThanOrEqual(1);
      expect(enemy.elementNames).toHaveLength(enemy.elementIds.length);
      for (let i = 0; i < enemy.elementIds.length; i++) {
        const eid = enemy.elementIds[i];
        expect(validElemIds.has(eid)).toBe(true);
        expect(elemMap[eid]).toBe(enemy.elementNames[i]);
      }
    }
    expect(getEnemy('300032')?.elementIds).toEqual(['2']);
    expect(getEnemy('300032')?.elementNames).toEqual(['风']);
  });
});
