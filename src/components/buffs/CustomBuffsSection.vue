<script setup lang="ts">
import { computed, ref } from 'vue';
import { NButton, NEmpty, NInput, NInputNumber, NSelect, NTag } from 'naive-ui';
import { dataset, getAttribute } from '@/data/loader';
import { NINE_ELEMENTS, type CustomBuffInput } from '@/engine';

const props = defineProps<{
  customBuffs: CustomBuffInput[];
}>();

const emit = defineEmits<{
  'update:customBuffs': [val: CustomBuffInput[]];
}>();

const TARGET_OPTIONS = [
  { label: '主 C (mainDps)', value: 'mainDps' },
  { label: '主 C 奇波 (pet)', value: 'pet' },
  { label: '全队 (allAllies)', value: 'allAllies' },
  { label: '敌人 (enemy)', value: 'enemy' },
] as const;

const INJECT_MODE_OPTIONS = [
  { label: '战斗内固定/比例加算 (fixedAdd)', value: 'fixedAdd' },
  { label: '战斗内二阶百分比乘算 (pct)', value: 'pct' },
  { label: '二阶局外百分比 (stage2Pct)', value: 'stage2Pct' },
  { label: '二阶局外固定 (stage2Fixed)', value: 'stage2Fixed' },
] as const;

const DAMAGE_TAG_OPTIONS = [
  '普攻',
  '重击',
  '星鸣技',
  '星决技',
  '星携技',
  '下落攻击',
  '超限',
  '持续伤害',
  '真伤',
  '奇波特技',
  ...NINE_ELEMENTS,
].map((tag) => ({ label: tag, value: tag }));

const TARGET_LABELS: Record<CustomBuffInput['target'], string> = {
  mainDps: '主C',
  pet: '奇波',
  allAllies: '全队',
  enemy: '敌人',
};

const MODE_LABELS: Record<CustomBuffInput['injectMode'], string> = {
  fixedAdd: '战内加算',
  pct: '战内%',
  stage2Pct: '二阶%',
  stage2Fixed: '二阶固定',
};

const attrOptions = computed(() => {
  const seen = new Set<string>();
  const list: Array<{ label: string; value: string; ratio: boolean }> = [];
  for (const attr of [...dataset.attributes.heroAttributes, ...dataset.attributes.petExtraAttributes]) {
    if (seen.has(attr.id) || attr.name === '-') continue;
    seen.add(attr.id);
    list.push({
      label: `[${attr.id}] ${attr.name}${attr.ratio ? ' (%)' : ''}`,
      value: attr.id,
      ratio: attr.ratio,
    });
  }
  return list;
});

const draftName = ref('');
const draftTarget = ref<CustomBuffInput['target']>('mainDps');
const draftAttrId = ref<string>('1');
const draftInjectMode = ref<CustomBuffInput['injectMode']>('pct');
const draftDisplayValue = ref<number>(20);
const draftTags = ref<string[]>([]);

const isDraftPctInput = computed(() => {
  if (draftInjectMode.value === 'pct' || draftInjectMode.value === 'stage2Pct') return true;
  return Boolean(getAttribute(draftAttrId.value)?.ratio);
});

function isRowPctValue(cb: CustomBuffInput): boolean {
  if (cb.injectMode === 'pct' || cb.injectMode === 'stage2Pct') return true;
  return Boolean(getAttribute(cb.attrId)?.ratio);
}

function formatCustomBuffValue(cb: CustomBuffInput): string {
  const isPct = isRowPctValue(cb);
  const sign = cb.value > 0 ? '+' : '';
  if (isPct) {
    return `${sign}${(cb.value * 100).toFixed(2)}%`;
  }
  return `${sign}${cb.value}`;
}

function addCustomBuff() {
  const rawVal = Number(draftDisplayValue.value ?? 0);
  if (!Number.isFinite(rawVal) || rawVal === 0) return;
  const storedVal = isDraftPctInput.value ? rawVal / 100 : rawVal;
  const attrName = getAttribute(draftAttrId.value)?.name ?? draftAttrId.value;
  const item: CustomBuffInput = {
    id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: draftName.value.trim() || `自定义 · ${attrName}`,
    target: draftTarget.value,
    attrId: draftAttrId.value,
    injectMode: draftInjectMode.value,
    value: storedVal,
    requiredDamageTags: draftTags.value.length > 0 ? [...draftTags.value] : undefined,
  };
  emit('update:customBuffs', [...props.customBuffs, item]);
  draftName.value = '';
}

function removeCustomBuff(id: string) {
  emit(
    'update:customBuffs',
    props.customBuffs.filter((c) => c.id !== id),
  );
}
</script>

<template>
  <div class="space-y-3">
    <!-- Existing custom buffs -->
    <n-empty
      v-if="customBuffs.length === 0"
      size="small"
      description="暂无自定义 Buff，可在下方自由添加任意属性或标签加成"
    />

    <div v-else class="space-y-1.5">
      <div
        v-for="cb in customBuffs"
        :key="cb.id"
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/50 px-2.5 py-1.5 text-xs"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <n-tag size="tiny" type="info">{{ TARGET_LABELS[cb.target] }}</n-tag>
            <n-tag size="tiny" :bordered="false">{{ MODE_LABELS[cb.injectMode] }}</n-tag>
            <span class="font-medium text-slate-900 dark:text-slate-100">{{ cb.name }}</span>
            <span class="font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
              {{ getAttribute(cb.attrId)?.name ?? cb.attrId }} {{ formatCustomBuffValue(cb) }}
            </span>
          </div>
          <div v-if="cb.requiredDamageTags?.length" class="flex flex-wrap gap-1">
            <n-tag v-for="t in cb.requiredDamageTags" :key="t" size="tiny" type="warning">
              限定: {{ t }}
            </n-tag>
          </div>
        </div>
        <n-button size="tiny" quaternary type="error" @click="removeCustomBuff(cb.id)">
          删除
        </n-button>
      </div>
    </div>

    <!-- Add new custom buff form -->
    <div class="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 p-2.5 space-y-2">
      <div class="text-xs font-medium text-slate-700 dark:text-slate-300">添加自定义 Buff</div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <n-input
          v-model:value="draftName"
          size="small"
          placeholder="名称（可选，如 测试全伤拐）"
        />
        <n-select
          v-model:value="draftTarget"
          size="small"
          :options="[...TARGET_OPTIONS]"
          aria-label="Buff 作用目标"
        />
        <n-select
          v-model:value="draftAttrId"
          size="small"
          filterable
          :options="attrOptions"
          placeholder="选择属性 ID"
          aria-label="选择属性"
        />
        <n-select
          v-model:value="draftInjectMode"
          size="small"
          :options="[...INJECT_MODE_OPTIONS]"
          aria-label="注入模式"
        />
        <div class="flex items-center gap-1.5">
          <n-input-number
            v-model:value="draftDisplayValue"
            size="small"
            class="flex-1"
            :step="isDraftPctInput ? 5 : 50"
            aria-label="Buff 数值"
          >
            <template #suffix>
              <span class="text-[11px] text-slate-500">{{ isDraftPctInput ? '%' : '点' }}</span>
            </template>
          </n-input-number>
        </div>
        <n-select
          v-model:value="draftTags"
          size="small"
          multiple
          clearable
          filterable
          placeholder="限定招式标签（留空=全局）"
          :options="DAMAGE_TAG_OPTIONS"
          aria-label="限定招式标签"
        />
      </div>
      <div class="flex items-center justify-between gap-2 pt-0.5">
        <span class="text-[11px] text-slate-500 dark:text-slate-400">
          {{ isDraftPctInput ? '当前按百分比录入（例如输入 20 表示 +20%，敌抗减益可填负数如 -15）' : '当前按固定点数录入（例如输入 300 表示 +300 点）' }}
        </span>
        <n-button size="small" type="primary" @click="addCustomBuff">
          添加 Buff
        </n-button>
      </div>
    </div>
  </div>
</template>
