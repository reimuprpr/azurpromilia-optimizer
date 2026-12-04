import attributesJson from './generated/attributes.json';
import enemiesJson from './generated/enemies.json';
import equipsJson from './generated/equips.json';
import foodsJson from './generated/foods.json';
import heroesJson from './generated/heroes.json';
import metaJson from './generated/meta.json';
import overridesJson from './generated/overrides.json';
import petsJson from './generated/pets.json';
import soulsJson from './generated/souls.json';
import type {
  AffixData,
  AttributeDef,
  AttributesDataset,
  DatasetMeta,
  EnemiesDataset,
  EnemyData,
  EnemyLevelStat,
  EquipData,
  EquipSetData,
  EquipsDataset,
  FoodData,
  FoodsDataset,
  HeroData,
  HeroSkillData,
  HeroTeamBuffGroup,
  OverridesDataset,
  PetData,
  PetFactorData,
  PetsDataset,
  SkillConditionalBranch,
  SkillSegmentOverrideBlock,
  SoulData,
  SoulPassiveLevel,
  SoulsDataset,
} from './types';

export * from './types';

const attributesData = attributesJson as unknown as AttributesDataset;
const heroesData = (heroesJson as unknown as { items: HeroData[] }).items;
const equipsData = equipsJson as unknown as EquipsDataset;
const soulsData = soulsJson as unknown as SoulsDataset;
const petsData = petsJson as unknown as PetsDataset;
const enemiesData = (enemiesJson as unknown as EnemiesDataset).items;
const foodsData = (foodsJson as unknown as FoodsDataset).items;
const overridesData = overridesJson as unknown as OverridesDataset;
const metaData = metaJson as unknown as DatasetMeta;

// Fast O(1) lookup indexes
const attributeById = new Map<string, AttributeDef>([
  ...attributesData.heroAttributes.map((a): [string, AttributeDef] => [a.id, a]),
  ...attributesData.petExtraAttributes.map((a): [string, AttributeDef] => [a.id, a]),
]);

const heroById = new Map<string, HeroData>(heroesData.map((h) => [h.id, h]));
const equipById = new Map<string, EquipData>(equipsData.items.map((e) => [e.id, e]));
const equipsBySlot = new Map<number, EquipData[]>();
const equipsBySetId = new Map<string, EquipData[]>();
for (const eq of equipsData.items) {
  const slotList = equipsBySlot.get(eq.slot) ?? [];
  slotList.push(eq);
  equipsBySlot.set(eq.slot, slotList);

  if (eq.setId) {
    const setList = equipsBySetId.get(eq.setId) ?? [];
    setList.push(eq);
    equipsBySetId.set(eq.setId, setList);
  }
}

const setById = new Map<string, EquipSetData>(equipsData.sets.map((s) => [s.id, s]));
const affixById = new Map<string, AffixData>(equipsData.affixes.map((a) => [a.id, a]));
const soulById = new Map<string, SoulData>(soulsData.items.map((s) => [s.id, s]));
const petById = new Map<string, PetData>(petsData.items.map((p) => [p.id, p]));
const petFactorById = new Map<string, PetFactorData>(petsData.factors.map((f) => [f.id, f]));
const enemyById = new Map<string, EnemyData>(enemiesData.map((e) => [e.id, e]));
const foodById = new Map<string, FoodData>(foodsData.map((f) => [f.id, f]));

export const dataset = {
  attributes: attributesData,
  heroes: heroesData,
  equips: equipsData.items,
  equipSets: equipsData.sets,
  equipAffixes: equipsData.affixes,
  souls: soulsData.items,
  soulPassives: soulsData.passives,
  pets: petsData.items,
  petFactors: petsData.factors,
  petFavorability: petsData.favorability,
  petCrownBands: petsData.crownBands,
  petQualification: petsData.qualification,
  petArenaMeta: petsData.arenaMeta,
  enemies: enemiesData,
  foods: foodsData,
  overrides: overridesData,
  meta: metaData,
} as const;

export function getDatasetMeta(): DatasetMeta {
  return metaData;
}

export function getOverrides(): OverridesDataset {
  return overridesData;
}

export function getSkillSegmentOverrides(): Record<string, SkillSegmentOverrideBlock> {
  return (
    (overridesData.skillOverrides.skillSegmentOverrides as
      | Record<string, SkillSegmentOverrideBlock>
      | undefined) ?? {}
  );
}

export function getSkillSegmentOverride(skillId: string): SkillSegmentOverrideBlock | undefined {
  return getSkillSegmentOverrides()[skillId];
}

export function getSkillConditionalBranches(skillId?: string): SkillConditionalBranch[] {
  const raw = overridesData.skillOverrides.skillConditionalBranches as
    | SkillConditionalBranch[]
    | Record<string, SkillConditionalBranch[]>
    | undefined;
  const all: SkillConditionalBranch[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Object.values(raw).flat()
      : [];
  if (!skillId) return all;
  return all.filter((b) => b.skillId === skillId);
}

export function getHeroTeamBuffCatalog(): HeroTeamBuffGroup[] {
  return (
    (overridesData.buffCatalog.heroTeamBuffs as HeroTeamBuffGroup[] | undefined) ?? []
  );
}

export function getAttribute(id: string): AttributeDef | undefined {
  return attributeById.get(id);
}

export function getHero(id: string): HeroData | undefined {
  return heroById.get(id);
}

export function getHeroSkill(heroId: string, skillId: string): HeroSkillData | undefined {
  return heroById.get(heroId)?.skills.find((s) => s.id === skillId);
}

export function getEquip(id: string): EquipData | undefined {
  return equipById.get(id);
}

export function getEquipsBySlot(slot: number): EquipData[] {
  return equipsBySlot.get(slot) ?? [];
}

export function getEquipsBySet(setId: string): EquipData[] {
  return equipsBySetId.get(setId) ?? [];
}

export function getEquipSet(id: string): EquipSetData | undefined {
  return setById.get(id);
}

export function getAffix(id: string): AffixData | undefined {
  return affixById.get(id);
}

export function getSoul(id: string): SoulData | undefined {
  return soulById.get(id);
}

export function getSoulPassiveLevel(entryId: string, level: number): SoulPassiveLevel | undefined {
  return soulsData.passives[entryId]?.find((l) => l.level === level);
}

export function getPet(id: string): PetData | undefined {
  return petById.get(id);
}

export function getPetFactor(id: string): PetFactorData | undefined {
  return petFactorById.get(id);
}

export function getEnemy(id: string): EnemyData | undefined {
  return enemyById.get(id);
}

export function getEnemyStatsAtLevel(enemyId: string, level: number): EnemyLevelStat | undefined {
  const enemy = enemyById.get(enemyId);
  if (!enemy || enemy.levels.length === 0) return undefined;
  const clamped = Math.max(1, Math.min(enemy.levels.length, Math.trunc(level)));
  const tuple = enemy.levels[clamped - 1];
  if (!tuple) return undefined;
  return {
    level: clamped,
    attack: tuple[0],
    defense: tuple[1],
    hp: tuple[2],
    weaknessPoint: tuple[3],
  };
}

export function getFood(id: string): FoodData | undefined {
  return foodById.get(id);
}
