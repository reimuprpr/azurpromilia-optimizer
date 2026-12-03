<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NInputNumber, NSelect, NTag } from 'naive-ui';
import {
  getAffix,
  getEquip,
  getEquipSet,
  getEquipsBySlot,
  getHero,
} from '@/data/loader';
import {
  EQUIP_QUALITY_MULTIPLIERS,
  f32Mul,
  resolveSingleEquipAffixLevels,
  truncToZero,
  type EquipSlot,
  type EquipSlotConfig,
} from '@/engine';

const props = defineProps<{
  equips: Partial<Record<EquipSlot, EquipSlotConfig>>;
  heroId: string;
  setCounts?: Record<string, number>;
  affixLevels?: Record<string, number>;
}>();

const emit = defineEmits<{
  'update:equips': [val: Partial<Record<EquipSlot, EquipSlotConfig>>];
}>();

const SLOTS: Array<{ slot: EquipSlot; label: string }> = [
  { slot: 1, label: '武器' },
  { slot: 2, label: '上装' },
  { slot: 3, label: '下装' },
  { slot: 4, label: '耳环' },
  { slot: 5, label: '戒指' },
];

const QUALITY_OPTIONS = [
  { label: '1★ 新手 (1.6×)', value: 1 },
  { label: '2★ 进阶 (1.7×)', value: 2 },
  { label: '3★ 精良 (1.8×)', value: 3 },
  { label: '4★ 史诗 (1.9×)', value: 4 },
  { label: '5★ 传奇 (2.0×)', value: 5 },
];

const hero = computed(() => getHero(props.heroId));

function getOptionsForSlot(slot: EquipSlot) {
  const items = getEquipsBySlot(slot);
  const h = hero.value;
  return [...items]
    .sort((a, b) => b.rarity - a.rarity)
    .map((e) => {
      const setLabel = e.setId ? getEquipSet(e.setId)?.name ?? '' : '强散';
      const mainLabel = e.main.map((m) => m.name).join('+');
      const profWarn =
        h && e.professionName !== '全职业通用' && e.professionName !== h.professionName
          ? ' [跨职]'
          : '';
      return {
        label: `[${e.rarity}★·${setLabel}] ${e.name} (${mainLabel})${profWarn}`,
        value: e.id,
      };
    });
}

function selectEquip(slot: EquipSlot, equipId: string | null): void {
  const next = { ...props.equips };
  if (!equipId) {
    delete next[slot];
    emit('update:equips', next);
    return;
  }
  const eq = getEquip(equipId);
  if (!eq) return;
  const prev = next[slot];
  next[slot] = {
    equipId,
    quality: prev?.quality ?? 5,
    enhanceLevel: prev ? Math.min(eq.maxLevel, prev.enhanceLevel) : eq.maxLevel,
    star: prev?.star !== undefined ? Math.min(eq.maxStar, prev.star) : eq.maxStar,
  };
  emit('update:equips', next);
}

function updateSlotField<K extends keyof EquipSlotConfig>(
  slot: EquipSlot,
  key: K,
  val: EquipSlotConfig[K],
): void {
  const cur = props.equips[slot];
  if (!cur) return;
  emit('update:equips', {
    ...props.equips,
    [slot]: {
      ...cur,
      [key]: val,
    },
  });
}

function maxAllSlots(): void {
  const next: Partial<Record<EquipSlot, EquipSlotConfig>> = {};
  for (const s of SLOTS) {
    const cur = props.equips[s.slot];
    if (!cur) continue;
    const eq = getEquip(cur.equipId);
    next[s.slot] = {
      ...cur,
      quality: 5,
      enhanceLevel: eq?.maxLevel ?? 15,
      star: eq?.maxStar ?? 6,
    };
  }
  emit('update:equips', next);
}

function clearAllSlots(): void {
  emit('update:equips', {});
}

const activeSetBadges = computed(() => {
  const counts = props.setCounts ?? computeLocalSetCounts();
  return Object.entries(counts)
    .filter(([, cnt]) => cnt >= 2)
    .map(([setId, cnt]) => ({
      setId,
      name: getEquipSet(setId)?.name ?? `套装${setId}`,
      count: cnt,
    }));
});

const activeAffixBadges = computed(() => {
  const levels = props.affixLevels ?? computeLocalAffixLevels();
  return Object.entries(levels)
    .filter(([, lv]) => lv > 0)
    .map(([id, lv]) => ({
      id,
      name: getAffix(id)?.name ?? id,
      level: lv,
    }))
    .sort((a, b) => b.level - a.level);
});

function computeLocalSetCounts(): Record<string, number> {
  const res: Record<string, number> = {};
  for (const s of SLOTS) {
    const cfg = props.equips[s.slot];
    if (!cfg) continue;
    const eq = getEquip(cfg.equipId);
    if (eq?.setId) res[eq.setId] = (res[eq.setId] ?? 0) + 1;
  }
  return res;
}

function computeLocalAffixLevels(): Record<string, number> {
  const res: Record<string, number> = {};
  for (const s of SLOTS) {
    const cfg = props.equips[s.slot];
    if (!cfg) continue;
    const eq = getEquip(cfg.equipId);
    if (!eq) continue;
    const star = Math.max(0, Math.min(eq.maxStar, Math.trunc(cfg.star ?? eq.maxStar)));
    const pieceLevels = resolveSingleEquipAffixLevels(eq.entries, star);
    for (const [id, lv] of Object.entries(pieceLevels)) {
      res[id] = (res[id] ?? 0) + lv;
    }
  }
  return res;
}

function getPieceAffixPreview(cfg: EquipSlotConfig): string {
  const eq = getEquip(cfg.equipId);
  if (!eq) return '';
  const star = Math.max(0, Math.min(eq.maxStar, Math.trunc(cfg.star ?? eq.maxStar)));
  const pieceLevels = resolveSingleEquipAffixLevels(eq.entries, star);
  return Object.entries(pieceLevels)
    .map(([id, lv]) => `${getAffix(id)?.name ?? id} Lv.${lv}`)
    .join(' · ');
}

function getMainPreview(cfg: EquipSlotConfig): string {
  const eq = getEquip(cfg.equipId);
  if (!eq) return '';
  const qMult = EQUIP_QUALITY_MULTIPLIERS[cfg.quality] ?? EQUIP_QUALITY_MULTIPLIERS[5];
  const lv = Math.max(0, Math.min(eq.maxLevel, Math.trunc(cfg.enhanceLevel)));
  return eq.main
    .map((m) => {
      const scaled = truncToZero(f32Mul(m.valuesByLevel[lv] ?? 0, qMult));
      return m.ratio ? `${m.name} +${(scaled / 100).toFixed(2)}%` : `${m.name} +${scaled}`;
    })
    .join(' · ');
}
</script>

<template>
  <div class="space-y-2">
    <!-- Top Actions & Active Set / Affix Summary -->
    <div class="flex flex-wrap items-center justify-between gap-1.5">
      <div class="flex flex-wrap items-center gap-1">
        <n-tag
          v-for="s in activeSetBadges"
          :key="s.setId"
          size="tiny"
          :type="s.count >= 4 ? 'success' : 'info'"
          :bordered="false"
        >
          {{ s.name }} {{ s.count }}件
        </n-tag>
        <n-tag v-if="activeSetBadges.length === 0" size="tiny" :bordered="false">
          无激活套装（强散）
        </n-tag>
      </div>
      <div class="flex items-center gap-1">
        <n-button size="tiny" secondary type="primary" @click="maxAllSlots">一键满强</n-button>
        <n-button size="tiny" secondary @click="clearAllSlots">清空</n-button>
      </div>
    </div>

    <!-- 5 Slots -->
    <div class="space-y-1.5">
      <div
        v-for="s in SLOTS"
        :key="s.slot"
        class="calc-inset p-2 space-y-1.5"
      >
        <div class="flex items-center gap-2">
          <span class="w-9 text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0">
            {{ s.label }}
          </span>
          <n-select
            :value="equips[s.slot]?.equipId ?? null"
            :options="getOptionsForSlot(s.slot)"
            filterable
            clearable
            size="tiny"
            :placeholder="`选择${s.label}...`"
            :aria-label="`选择${s.label}`"
            class="flex-1 min-w-0"
            @update:value="(v) => selectEquip(s.slot, v)"
          />
        </div>

        <template v-if="equips[s.slot]">
          <div class="grid grid-cols-12 gap-1.5 items-center">
            <div class="col-span-6">
              <n-select
                :value="equips[s.slot]!.quality"
                :options="QUALITY_OPTIONS"
                size="tiny"
                aria-label="品级"
                @update:value="(v) => updateSlotField(s.slot, 'quality', v)"
              />
            </div>
            <div class="col-span-3 flex items-center gap-1">
              <span class="text-[10px] text-slate-400 shrink-0">强</span>
              <n-input-number
                :value="equips[s.slot]!.enhanceLevel"
                :min="0"
                :max="getEquip(equips[s.slot]!.equipId)?.maxLevel ?? 15"
                size="tiny"
                :show-button="false"
                class="w-full tabular-nums"
                @update:value="(v) => updateSlotField(s.slot, 'enhanceLevel', v ?? 0)"
              />
            </div>
            <div class="col-span-3 flex items-center gap-1">
              <span class="text-[10px] text-slate-400 shrink-0">星</span>
              <n-input-number
                :value="equips[s.slot]!.star ?? getEquip(equips[s.slot]!.equipId)?.maxStar ?? 6"
                :min="0"
                :max="getEquip(equips[s.slot]!.equipId)?.maxStar ?? 6"
                size="tiny"
                :show-button="false"
                class="w-full tabular-nums"
                @update:value="(v) => updateSlotField(s.slot, 'star', v ?? 0)"
              />
            </div>
          </div>

          <div class="text-[10px] text-cyan-600 dark:text-cyan-400 tabular-nums">
            {{ getMainPreview(equips[s.slot]!) }}
          </div>
          <div
            v-if="getPieceAffixPreview(equips[s.slot]!)"
            class="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums"
          >
            {{ getPieceAffixPreview(equips[s.slot]!) }}
          </div>
        </template>
      </div>
    </div>

    <!-- Combined Affix Levels -->
    <div v-if="activeAffixBadges.length" class="flex flex-wrap gap-1 pt-1">
      <n-tag
        v-for="a in activeAffixBadges"
        :key="a.id"
        size="tiny"
        :bordered="false"
        class="tabular-nums"
      >
        {{ a.name }} Lv.{{ a.level }}
      </n-tag>
    </div>
  </div>
</template>
