<script setup lang="ts">
import { computed } from 'vue';
import {
  NButton,
  NCollapse,
  NCollapseItem,
  NInputNumber,
  NSelect,
  NSlider,
  NTag,
} from 'naive-ui';
import { dataset, getPet, getPetFactor } from '@/data/loader';
import {
  ATTR_ID,
  STANDARD_PET_CRIT_RATE_ADD,
  STANDARD_PET_POTENTIAL_MULT,
  type PetPotentials,
  type PotentialRank,
} from '@/engine';
import { useCalculatorStore } from '@/stores/calculatorStore';

const calcStore = useCalculatorStore();

const member = computed(() => calcStore.activeMember);
const petCfg = computed(() => member.value?.pet ?? null);
const petData = computed(() => (petCfg.value ? getPet(petCfg.value.petId) : undefined));
const petSnapshot = computed(() => calcStore.teamResolution.pets[calcStore.activeRole]);

const petOptions = computed(() =>
  dataset.pets.map((p) => ({
    label: `[${p.primaryElementName}] ${p.name}`,
    value: p.id,
  })),
);

const factorOptions = computed(() =>
  [...dataset.petFactors]
    .sort((a, b) => b.rarity - a.rarity)
    .map((f) => ({
      label: `[${f.rarity}★${f.static ? '·常驻' : '·战斗'}] ${f.name} — ${f.description}`,
      value: f.id,
    })),
);

const RANK_LABELS = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS'] as const;

const potentialDimRows: Array<{
  key: keyof PetPotentials;
  label: string;
  isCrit?: boolean;
}> = [
  { key: 'atk', label: '攻击潜能' },
  { key: 'def', label: '防御潜能' },
  { key: 'hp', label: '生命潜能' },
  { key: 'breakValue', label: '破韧潜能' },
  { key: 'overdrive', label: '超限潜能' },
  { key: 'critRate', label: '暴击潜能', isCrit: true },
];

function getRankOptions(isCrit?: boolean) {
  return RANK_LABELS.map((letter, idx) => {
    const rank = (idx + 1) as PotentialRank;
    const suffix = isCrit
      ? `+${(STANDARD_PET_CRIT_RATE_ADD[idx] * 100).toFixed(2)}%`
      : `${STANDARD_PET_POTENTIAL_MULT[idx].toFixed(2)}×`;
    return {
      label: `${rank} (${letter} · ${suffix})`,
      value: rank,
    };
  });
}

function setAllPotentials(rank: PotentialRank): void {
  if (!petCfg.value) return;
  petCfg.value.potentials = {
    hp: rank,
    atk: rank,
    def: rank,
    breakValue: rank,
    critRate: rank,
    overdrive: rank,
  };
}

const pulseSkillBonus = computed(() => {
  if (!petCfg.value || !petData.value) return 0;
  const nodes = petData.value.pulseStages.flatMap((s) => s.nodes);
  const count = Math.max(0, Math.min(nodes.length, Math.trunc(petCfg.value.pulseNodes)));
  return count > 0 ? (nodes[count - 1]?.cumulativeSkillLevels ?? 0) : 0;
});

const bondFeedbackText = computed(() => {
  const lv = petCfg.value?.bondLevel ?? 0;
  return `+${lv * 10} 攻 / +${lv * 2} 防 / +${lv * 40} 血 / +${lv * 5} 超限`;
});

const bondInheritPct = computed(() => {
  const lv = petCfg.value?.bondLevel ?? 0;
  return lv > 0 ? 8 + lv : 0;
});

function handleFactorsUpdate(vals: string[]): void {
  if (!petCfg.value) return;
  petCfg.value.factors = vals.slice(0, 8);
}

const personalityAttrs: Array<{ attrId: string; label: string }> = [
  { attrId: ATTR_ID.ATK, label: '攻击性格倍率' },
  { attrId: ATTR_ID.DEF, label: '防御性格倍率' },
  { attrId: ATTR_ID.HP, label: '生命性格倍率' },
  { attrId: ATTR_ID.OVERDRIVE, label: '超限性格倍率' },
  { attrId: ATTR_ID.BREAK_VALUE, label: '破韧性格倍率' },
];

function getPersonalityVal(attrId: string): number {
  return petCfg.value?.personalityMultiplier?.[attrId] ?? 1.0;
}

function setPersonalityVal(attrId: string, val: number | null): void {
  if (!petCfg.value) return;
  if (!petCfg.value.personalityMultiplier) {
    petCfg.value.personalityMultiplier = {};
  }
  petCfg.value.personalityMultiplier[attrId] = val ?? 1.0;
}

function fmtFloat(val: number | undefined, isPct = false): string {
  const v = val ?? 0;
  if (isPct) return `${(v * 100).toFixed(2)}%`;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

const previewRows = computed(() => {
  if (!petSnapshot.value) return [];
  const p = petSnapshot.value;
  return [
    { label: '攻击力', s1: p.stage1[ATTR_ID.ATK], s2: p.stage2[ATTR_ID.ATK], s3: p.stage3Preview[ATTR_ID.ATK], isPct: false },
    { label: '防御力', s1: p.stage1[ATTR_ID.DEF], s2: p.stage2[ATTR_ID.DEF], s3: p.stage3Preview[ATTR_ID.DEF], isPct: false },
    { label: '生命上限', s1: p.stage1[ATTR_ID.HP], s2: p.stage2[ATTR_ID.HP], s3: p.stage3Preview[ATTR_ID.HP], isPct: false },
    { label: '超限强度', s1: p.stage1[ATTR_ID.OVERDRIVE], s2: p.stage2[ATTR_ID.OVERDRIVE], s3: p.stage3Preview[ATTR_ID.OVERDRIVE], isPct: false },
    { label: '破韧值', s1: p.stage1[ATTR_ID.BREAK_VALUE], s2: p.stage2[ATTR_ID.BREAK_VALUE], s3: p.stage3Preview[ATTR_ID.BREAK_VALUE], isPct: false },
    { label: '暴击率', s1: p.stage1[ATTR_ID.CRIT_RATE], s2: p.stage2[ATTR_ID.CRIT_RATE], s3: p.stage3Preview[ATTR_ID.CRIT_RATE], isPct: true },
    { label: '暴击伤害', s1: p.stage1[ATTR_ID.CRIT_DMG], s2: p.stage2[ATTR_ID.CRIT_DMG], s3: p.stage3Preview[ATTR_ID.CRIT_DMG], isPct: true },
  ];
});

const quickPets = [
  { id: '500755', name: '丝绒' },
  { id: '500558', name: '黑白无安' },
  { id: '500364', name: '阿玛尔蒂亚' },
  { id: '500537', name: '柯瑞夏' },
  { id: '500871', name: '玉鳞玄龙' },
];
</script>

<template>
  <section v-if="member" class="calc-card p-3 space-y-3" aria-label="伴战奇波配置">
    <div class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <h2 class="text-xs font-bold text-slate-800 dark:text-slate-100 m-0">伴战奇波配置</h2>
        <n-tag v-if="petData" size="tiny" type="warning" :bordered="false">
          {{ petData.primaryElementName }}
        </n-tag>
        <n-tag v-else size="tiny" :bordered="false">未携带</n-tag>
      </div>
      <n-button
        v-if="petCfg"
        size="tiny"
        quaternary
        type="error"
        @click="calcStore.setPetId(calcStore.activeRole, null)"
      >
        卸下奇波
      </n-button>
    </div>

    <!-- Pet Selector -->
    <div class="space-y-1.5">
      <div class="flex flex-wrap gap-1">
        <n-button
          v-for="qp in quickPets"
          :key="qp.id"
          size="tiny"
          :type="petCfg?.petId === qp.id ? 'primary' : 'default'"
          secondary
          @click="calcStore.setPetId(calcStore.activeRole, qp.id)"
        >
          {{ qp.name }}
        </n-button>
      </div>
      <n-select
        :value="petCfg?.petId ?? null"
        :options="petOptions"
        filterable
        clearable
        size="small"
        placeholder="搜索全部 215 只奇波..."
        aria-label="选择伴战奇波"
        @update:value="(id) => calcStore.setPetId(calcStore.activeRole, id)"
      />
    </div>

    <!-- Pet Detailed Controls -->
    <template v-if="petCfg && petData">
      <!-- Level & Bond -->
      <div class="grid grid-cols-2 gap-2">
        <div class="calc-inset p-2 space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>奇波等级</span>
            <button
              type="button"
              class="text-cyan-600 dark:text-cyan-400 hover:underline text-[10px]"
              @click="petCfg.level = 100"
            >
              Lv.100
            </button>
          </div>
          <n-input-number
            v-model:value="petCfg.level"
            :min="1"
            :max="100"
            size="tiny"
            class="w-full tabular-nums"
          />
        </div>

        <div class="calc-inset p-2 space-y-1">
          <div class="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>牵绊等级 (0~10)</span>
            <span class="text-[10px] text-amber-600 dark:text-amber-400 tabular-nums">
              继承 {{ bondInheritPct }}%
            </span>
          </div>
          <n-input-number
            v-model:value="petCfg.bondLevel"
            :min="0"
            :max="10"
            size="tiny"
            class="w-full tabular-nums"
          />
        </div>
      </div>

      <!-- Bond Feedback Live Indicator -->
      <div class="text-[11px] px-2 py-1 rounded bg-amber-500/10 border border-amber-500/25 text-amber-700 dark:text-amber-300 tabular-nums">
        牵绊反哺主人二阶：{{ bondFeedbackText }}（严格剥离反哺后再计算 {{ bondInheritPct }}% 继承）
      </div>

      <!-- 20 Pulse Nodes -->
      <div class="calc-inset p-2 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-700 dark:text-slate-200">源脉激活（0~20 节点）</span>
          <div class="flex items-center gap-1.5">
            <n-tag size="tiny" type="info" :bordered="false" class="tabular-nums">
              技能 +{{ pulseSkillBonus }} 级 (Lv.{{ 1 + pulseSkillBonus }})
            </n-tag>
            <button
              type="button"
              class="text-[10px] text-cyan-600 dark:text-cyan-400 hover:underline"
              @click="petCfg.pulseNodes = 20"
            >
              满脉
            </button>
          </div>
        </div>
        <div class="flex items-center gap-2.5">
          <n-slider v-model:value="petCfg.pulseNodes" :min="0" :max="20" :step="1" class="flex-1" />
          <n-input-number v-model:value="petCfg.pulseNodes" :min="0" :max="20" size="tiny" class="w-[84px] tabular-nums" />
        </div>
        <div class="text-[10px] text-slate-500 dark:text-slate-400">
          常规伴战模式已按 PDF 规则将源脉攻/防/血归入一阶，完整享受百分比因子放大。
        </div>
      </div>

      <!-- 6-Dim Potentials -->
      <div class="calc-inset p-2 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-700 dark:text-slate-200">六维潜能（1~9 档）</span>
          <div class="flex items-center gap-1">
            <n-button size="tiny" secondary @click="setAllPotentials(8)">全 SS (8)</n-button>
            <n-button size="tiny" secondary type="primary" @click="setAllPotentials(9)">全 SSS (9)</n-button>
          </div>
        </div>
        <div class="grid grid-cols-2 gap-1.5">
          <div v-for="dim in potentialDimRows" :key="dim.key" class="space-y-0.5">
            <div class="text-[10px] text-slate-500 dark:text-slate-400">{{ dim.label }}</div>
            <n-select
              v-model:value="petCfg.potentials[dim.key]"
              :options="getRankOptions(dim.isCrit)"
              size="tiny"
              :aria-label="dim.label"
            />
          </div>
        </div>
      </div>

      <!-- Factors (up to 8) -->
      <div class="calc-inset p-2 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-slate-700 dark:text-slate-200">
            奇波因子（最多 8 个）
          </span>
          <span class="text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {{ petCfg.factors.length }} / 8
          </span>
        </div>
        <n-select
          :value="petCfg.factors"
          :options="factorOptions"
          multiple
          filterable
          clearable
          size="small"
          :max-tag-count="4"
          placeholder="搜索全部 234 项因子..."
          aria-label="选择奇波因子"
          @update:value="handleFactorsUpdate"
        />
        <div v-if="petCfg.factors.length" class="flex flex-wrap gap-1 pt-0.5">
          <n-tag
            v-for="fid in petCfg.factors"
            :key="fid"
            size="tiny"
            :type="getPetFactor(fid)?.static ? 'info' : 'warning'"
            :bordered="false"
          >
            {{ getPetFactor(fid)?.name ?? fid }}
          </n-tag>
        </div>
      </div>

      <!-- Personality Micro-adjust & Pet Panel Preview -->
      <n-collapse display-directive="show">
        <n-collapse-item name="personality" title="性格倍率微调（默认 1.00）">
          <div class="grid grid-cols-2 gap-1.5">
            <div v-for="pa in personalityAttrs" :key="pa.attrId" class="calc-inset p-1.5 space-y-1">
              <div class="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400">
                <span>{{ pa.label }}</span>
                <button
                  type="button"
                  class="text-cyan-600 dark:text-cyan-400 hover:underline"
                  @click="setPersonalityVal(pa.attrId, 1.0)"
                >
                  重置
                </button>
              </div>
              <n-input-number
                :value="getPersonalityVal(pa.attrId)"
                :min="0.5"
                :max="1.5"
                :step="0.01"
                size="tiny"
                class="w-full tabular-nums"
                @update:value="(v) => setPersonalityVal(pa.attrId, v)"
              />
            </div>
          </div>
          <div class="mt-1.5 flex items-center justify-between">
            <span class="text-[10px] text-slate-400">连接紊乱衰减 (0~100%)</span>
            <n-input-number
              :value="(petCfg.connectionDecayRatio ?? 0) * 100"
              :min="0"
              :max="100"
              :step="5"
              size="tiny"
              class="w-24 tabular-nums"
              @update:value="(v) => (petCfg!.connectionDecayRatio = (v ?? 0) / 100)"
            />
          </div>
        </n-collapse-item>

        <n-collapse-item name="petPanel" title="奇波三阶面板实时预览">
          <div v-if="petSnapshot" class="space-y-1.5">
            <div class="grid grid-cols-3 gap-1.5">
              <div class="calc-inset p-1.5">
                <div class="text-[10px] text-slate-400">UI 攻击 (白+绿)</div>
                <div class="text-xs font-bold tabular-nums">{{ petSnapshot.uiDisplay['1'].total.toLocaleString('en-US') }}</div>
                <div class="text-[10px] tabular-nums text-emerald-500">
                  {{ petSnapshot.uiDisplay['1'].white }} + {{ petSnapshot.uiDisplay['1'].green }}
                </div>
              </div>
              <div class="calc-inset p-1.5">
                <div class="text-[10px] text-slate-400">UI 防御 (白+绿)</div>
                <div class="text-xs font-bold tabular-nums">{{ petSnapshot.uiDisplay['3'].total.toLocaleString('en-US') }}</div>
                <div class="text-[10px] tabular-nums text-emerald-500">
                  {{ petSnapshot.uiDisplay['3'].white }} + {{ petSnapshot.uiDisplay['3'].green }}
                </div>
              </div>
              <div class="calc-inset p-1.5">
                <div class="text-[10px] text-slate-400">UI 生命 (白+绿)</div>
                <div class="text-xs font-bold tabular-nums">{{ petSnapshot.uiDisplay['5'].total.toLocaleString('en-US') }}</div>
                <div class="text-[10px] tabular-nums text-emerald-500">
                  {{ petSnapshot.uiDisplay['5'].white }} + {{ petSnapshot.uiDisplay['5'].green }}
                </div>
              </div>
            </div>

            <div class="overflow-x-auto calc-inset p-1.5">
              <table class="w-full text-[11px] tabular-nums border-collapse">
                <thead>
                  <tr class="text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-700/70">
                    <th scope="col" class="text-left py-1 px-1 font-medium">奇波属性</th>
                    <th scope="col" class="text-right py-1 px-1 font-medium">一阶</th>
                    <th scope="col" class="text-right py-1 px-1 font-medium">二阶</th>
                    <th scope="col" class="text-right py-1 px-1 font-medium text-cyan-600 dark:text-cyan-400">三阶</th>
                  </tr>
                </thead>
                <tbody>
                  <tr
                    v-for="row in previewRows"
                    :key="row.label"
                    class="border-b border-slate-100 dark:border-slate-800/60 last:border-b-0"
                  >
                    <td class="py-1 px-1 text-slate-600 dark:text-slate-300">{{ row.label }}</td>
                    <td class="py-1 px-1 text-right text-slate-500 dark:text-slate-400">{{ fmtFloat(row.s1, row.isPct) }}</td>
                    <td class="py-1 px-1 text-right text-slate-700 dark:text-slate-200">{{ fmtFloat(row.s2, row.isPct) }}</td>
                    <td class="py-1 px-1 text-right font-semibold text-cyan-600 dark:text-cyan-400">{{ fmtFloat(row.s3, row.isPct) }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </n-collapse-item>
      </n-collapse>
    </template>
  </section>
</template>
