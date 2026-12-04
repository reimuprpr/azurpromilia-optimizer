<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NButton,
  NCollapse,
  NCollapseItem,
  NInputNumber,
  NSelect,
  NSlider,
  NTag,
  NTooltip,
} from 'naive-ui';
import { dataset, getAttribute, getHero } from '@/data/loader';
import { useCalculatorStore } from '@/stores/calculatorStore';
import EquipSlotEditor from './EquipSlotEditor.vue';
import PanelPreviewCard from './PanelPreviewCard.vue';
import SoulEditor from './SoulEditor.vue';
import TeamMemberTabs from './TeamMemberTabs.vue';

const calcStore = useCalculatorStore();

const member = computed(() => calcStore.activeMember);
const heroData = computed(() => (member.value ? getHero(member.value.heroId) : undefined));
const heroSnapshot = computed(() => calcStore.teamResolution.heroes[calcStore.activeRole]);

const heroOptions = computed(() =>
  dataset.heroes.map((h) => ({
    label: `[${h.rarity}★·${h.professionName}·${h.elementNames.join('/') || '无'}] ${h.name}`,
    value: h.id,
  })),
);

const starGiftExpanded = ref(false);

const allRunesList = computed(() => {
  if (!heroData.value) return [];
  return heroData.value.ranks.flatMap((r) =>
    r.runes.map((rune) => ({
      rank: r.rank,
      key: `${r.rank}-${rune.slot}`,
      rune,
    })),
  );
});

const unlockedRuneKeySet = computed<Set<string>>(() => {
  const m = member.value;
  const h = heroData.value;
  if (!m || !h) return new Set();
  if (typeof m.starGiftNodes === 'number') {
    const count = Math.max(0, Math.min(allRunesList.value.length, Math.trunc(m.starGiftNodes)));
    return new Set(allRunesList.value.slice(0, count).map((item) => item.key));
  }
  const rawSet = new Set(m.starGiftNodes);
  const res = new Set<string>();
  for (const item of allRunesList.value) {
    if (rawSet.has(item.key) || rawSet.has(item.rune.id)) {
      res.add(item.key);
    }
  }
  return res;
});

const starGiftCount = computed({
  get: () => unlockedRuneKeySet.value.size,
  set: (val: number | null) => {
    if (!member.value) return;
    member.value.starGiftNodes = Math.max(0, Math.min(60, Math.trunc(val ?? 0)));
  },
});

function toggleRune(key: string): void {
  if (!member.value) return;
  const next = new Set(unlockedRuneKeySet.value);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  if (next.size === 60) {
    member.value.starGiftNodes = 60;
  } else if (next.size === 0) {
    member.value.starGiftNodes = 0;
  } else {
    member.value.starGiftNodes = [...next];
  }
}

function toggleRankRunes(rank: number): void {
  if (!member.value || !heroData.value) return;
  const rankObj = heroData.value.ranks.find((r) => r.rank === rank);
  if (!rankObj) return;
  const keys = rankObj.runes.map((rune) => `${rank}-${rune.slot}`);
  const next = new Set(unlockedRuneKeySet.value);
  const allOn = keys.every((k) => next.has(k));
  for (const k of keys) {
    if (allOn) next.delete(k);
    else next.add(k);
  }
  if (next.size === 60) member.value.starGiftNodes = 60;
  else if (next.size === 0) member.value.starGiftNodes = 0;
  else member.value.starGiftNodes = [...next];
}

function formatRuneAttrs(attrs: Record<string, number>): string {
  return Object.entries(attrs)
    .map(([id, v]) => {
      const def = getAttribute(id);
      const name = def?.name ?? `属性${id}`;
      return def?.ratio ? `${name}+${(v / 100).toFixed(2)}%` : `${name}+${v}`;
    })
    .join(' · ');
}

const quickTeammateHeroes = [
  { id: '108002', name: '璐璐卡' },
  { id: '101014', name: '兰香子' },
  { id: '107002', name: '米砂' },
  { id: '101003', name: '寒悠悠' },
  { id: '101007', name: '芃芃' },
  { id: '108005', name: '卡塔露' },
];
</script>

<template>
  <section class="calc-card p-3 space-y-3" aria-label="角色与装备配置">
    <TeamMemberTabs />

    <!-- Empty Teammate Slot State -->
    <div
      v-if="!member"
      class="calc-inset p-4 text-center space-y-3"
    >
      <div class="text-sm font-medium text-slate-700 dark:text-slate-200">
        当前 {{ calcStore.activeRole === 'teammate1' ? '队友 1' : '队友 2' }} 槽位为空
      </div>
      <p class="text-xs text-slate-500 dark:text-slate-400 m-0">
        添加队友后，引擎将自动结算其二阶面板、装备套装/灵子光环及 88 项属性转化拐。
      </p>
      <div class="flex flex-wrap justify-center gap-1.5">
        <n-button
          v-for="qh in quickTeammateHeroes"
          :key="qh.id"
          size="small"
          secondary
          type="primary"
          @click="calcStore.enableTeammate(calcStore.activeRole as 'teammate1' | 'teammate2', qh.id)"
        >
          + {{ qh.name }}
        </n-button>
      </div>
      <div class="max-w-xs mx-auto">
        <n-select
          :options="heroOptions"
          filterable
          placeholder="或搜索全部 23 位角色添加..."
          size="small"
          @update:value="(id) => calcStore.enableTeammate(calcStore.activeRole as 'teammate1' | 'teammate2', id)"
        />
      </div>
    </div>

    <!-- Active Member Configuration -->
    <template v-else>
      <!-- Hero Picker & Core Tags -->
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
              {{
                calcStore.activeRole === 'mainDps'
                  ? '主控输出角色'
                  : calcStore.activeRole === 'teammate1'
                    ? '队友 1 角色'
                    : '队友 2 角色'
              }}
            </span>
            <n-tag v-if="heroData" size="tiny" type="info" :bordered="false">
              {{ heroData.professionName }}
            </n-tag>
            <n-tag
              v-for="el in heroData?.elementNames ?? []"
              :key="el"
              size="tiny"
              type="warning"
              :bordered="false"
            >
              {{ el }}
            </n-tag>
          </div>
          <span v-if="heroData" class="text-[11px] text-slate-400">
            {{ heroData.subtitle || `${heroData.rarity}★ 角色` }}
          </span>
        </div>

        <n-select
          :value="member.heroId"
          :options="heroOptions"
          filterable
          size="small"
          aria-label="选择角色"
          @update:value="(id) => calcStore.setHeroId(calcStore.activeRole, id)"
        />
      </div>

      <!-- Level / Rank / Affinity -->
      <div class="grid grid-cols-3 gap-2">
        <div class="calc-inset p-2 space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>等级</span>
            <button
              type="button"
              class="text-cyan-600 dark:text-cyan-400 hover:underline text-[10px]"
              @click="member.level = 100"
            >
              满级
            </button>
          </div>
          <n-input-number
            v-model:value="member.level"
            :min="1"
            :max="100"
            size="tiny"
            class="w-full tabular-nums"
          />
        </div>

        <div class="calc-inset p-2 space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>临阶</span>
            <button
              type="button"
              class="text-cyan-600 dark:text-cyan-400 hover:underline text-[10px]"
              @click="member.rank = 12"
            >
              12阶
            </button>
          </div>
          <n-input-number
            v-model:value="member.rank"
            :min="0"
            :max="12"
            size="tiny"
            class="w-full tabular-nums"
          />
        </div>

        <div class="calc-inset p-2 space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>好感度</span>
            <button
              type="button"
              class="text-cyan-600 dark:text-cyan-400 hover:underline text-[10px]"
              @click="member.affinityLevel = 10"
            >
              Lv.10
            </button>
          </div>
          <n-input-number
            v-model:value="member.affinityLevel"
            :min="1"
            :max="10"
            size="tiny"
            class="w-full tabular-nums"
          />
        </div>
      </div>

      <!-- Constellation 0..6 -->
      <div class="calc-inset p-2 space-y-1.5">
        <div class="flex items-center justify-between text-xs">
          <span class="font-medium text-slate-700 dark:text-slate-200">定弦共鸣（0~6 阶）</span>
          <span class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            3/5 阶固定基础计入一阶（UI 绿字）
          </span>
        </div>
        <div class="grid grid-cols-7 gap-1">
          <button
            v-for="c in [0, 1, 2, 3, 4, 5, 6]"
            :key="c"
            type="button"
            class="py-1 rounded text-xs font-medium tabular-nums border transition-colors"
            :class="
              member.constellation === c
                ? 'border-amber-500 bg-amber-500/20 text-amber-600 dark:text-amber-300 font-bold'
                : 'border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-400 hover:border-slate-400'
            "
            @click="calcStore.updateMemberConstellation(calcStore.activeRole, c)"
          >
            {{ c }}弦
          </button>
        </div>
      </div>

      <!-- 60 Star Gift Nodes -->
      <div class="calc-inset p-2 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <span class="text-xs font-medium text-slate-700 dark:text-slate-200">星赐节点</span>
            <n-tag size="tiny" type="info" :bordered="false" class="tabular-nums">
              {{ starGiftCount }} / 60
            </n-tag>
          </div>
          <div class="flex items-center gap-1">
            <n-button size="tiny" secondary @click="starGiftCount = 0">清零</n-button>
            <n-button size="tiny" secondary type="primary" @click="starGiftCount = 60">一键满赐</n-button>
            <n-button size="tiny" quaternary @click="starGiftExpanded = !starGiftExpanded">
              {{ starGiftExpanded ? '收起矩阵' : '按阶勾选' }}
            </n-button>
          </div>
        </div>
        <div class="flex items-center gap-2.5">
          <n-slider v-model:value="starGiftCount" :min="0" :max="60" :step="1" class="flex-1" />
          <n-input-number v-model:value="starGiftCount" :min="0" :max="60" size="tiny" class="w-[84px] tabular-nums" />
        </div>

        <div v-if="starGiftExpanded && heroData" class="pt-1.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1 max-h-56 overflow-y-auto pr-1">
          <div
            v-for="r in heroData.ranks"
            :key="r.rank"
            class="flex items-center gap-1.5"
          >
            <button
              type="button"
              class="w-10 text-left text-[10px] font-medium tabular-nums text-slate-500 dark:text-slate-400 hover:text-cyan-400 shrink-0"
              @click="toggleRankRunes(r.rank)"
            >
              R{{ r.rank }}
            </button>
            <div class="grid grid-cols-5 gap-1 flex-1">
              <n-tooltip v-for="rune in r.runes" :key="`${r.rank}-${rune.slot}`" trigger="hover">
                <template #trigger>
                  <button
                    type="button"
                    class="py-0.5 px-1 rounded text-[10px] tabular-nums border truncate transition-colors"
                    :class="
                      unlockedRuneKeySet.has(`${r.rank}-${rune.slot}`)
                        ? 'border-cyan-500/60 bg-cyan-500/20 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-700 text-slate-400'
                    "
                    @click="toggleRune(`${r.rank}-${rune.slot}`)"
                  >
                    {{ rune.slot }}
                  </button>
                </template>
                <div class="text-xs">
                  <div class="font-semibold">R{{ r.rank }}-{{ rune.slot }} · {{ rune.name }}</div>
                  <div class="text-slate-300">{{ formatRuneAttrs(rune.attributes) }}</div>
                </div>
              </n-tooltip>
            </div>
          </div>
        </div>
      </div>

      <!-- Soul, Equip & Panel Preview Collapsible / Clean Sections -->
      <n-collapse :default-expanded-names="['soul', 'equips', 'panel']" display-directive="show">
        <n-collapse-item name="soul" title="灵子配置（Soul Essence）">
          <SoulEditor
            :soul="member.soul"
            :hero-id="member.heroId"
            @update:soul="(val) => calcStore.setMemberSoul(calcStore.activeRole, val)"
          />
        </n-collapse-item>

        <n-collapse-item name="equips" title="5 槽装备配置（武器 / 防具 / 饰品）">
          <EquipSlotEditor
            :equips="member.equips"
            :hero-id="member.heroId"
            :set-counts="
              calcStore.activeRole === 'mainDps'
                ? calcStore.teamResolution.mainDpsSetCounts
                : undefined
            "
            :affix-levels="
              calcStore.activeRole === 'mainDps'
                ? calcStore.teamResolution.mainDpsAffixLevels
                : undefined
            "
            @update:equips="(val) => calcStore.setMemberEquips(calcStore.activeRole, val)"
          />
        </n-collapse-item>

        <n-collapse-item name="panel" title="角色面板预览（UI 白绿字 / 三阶浮点）">
          <PanelPreviewCard
            :snapshot="heroSnapshot"
            :hero-name="heroData?.name ?? ''"
            :hero-elements="heroData?.elementNames ?? []"
          />
        </n-collapse-item>
      </n-collapse>
    </template>
  </section>
</template>
