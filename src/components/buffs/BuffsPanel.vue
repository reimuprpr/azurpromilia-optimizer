<script setup lang="ts">
import { computed } from 'vue';
import { NCollapse, NCollapseItem, NTag } from 'naive-ui';
import type {
  CheckedBuffConfig,
  CustomBuffInput,
  KnownBugId,
  TeamConfig,
  TeamMemberRole,
  TeamResolutionResult,
  TuningConfig,
} from '@/engine';
import ConversionBuffsSection from './ConversionBuffsSection.vue';
import CatalogBuffsSection from './CatalogBuffsSection.vue';
import TuningMatrixSection from './TuningMatrixSection.vue';
import CustomBuffsSection from './CustomBuffsSection.vue';

const props = defineProps<{
  teamConfig: TeamConfig;
  teamResolution: TeamResolutionResult;
}>();

const emit = defineEmits<{
  'update:teamConfig': [val: TeamConfig];
}>();

const activeConversionsCount = computed(() => props.teamResolution.conversions.length);

const activeTuningCount = computed(() => {
  let count = 0;
  for (const v of Object.values(props.teamConfig.tuning.marks)) {
    if (v && v > 0) count++;
  }
  for (const v of Object.values(props.teamConfig.tuning.overdriveActive)) {
    if (v?.active) count++;
  }
  return count;
});

const activeCatalogCount = computed(() =>
  props.teamConfig.checkedBuffs.filter((b) => b.enabled && !b.id.startsWith('conv-')).length,
);

function handleToggleBuff(payload: {
  id: string;
  enabled: boolean;
  sourceRole?: TeamMemberRole;
  stacks?: number;
  level?: number;
  targetRole?: TeamMemberRole;
  alsoDisableIds?: string[];
  enableSiblingIds?: string[];
  clearConditionalKey?: string;
}) {
  const nextChecked = props.teamConfig.checkedBuffs.map((b) => ({ ...b }));
  const disableSet = new Set(payload.alsoDisableIds ?? []);

  // Disable superseded/alias entries first when requested (excluding payload.id when enabling)
  if (disableSet.size > 0) {
    for (let i = 0; i < nextChecked.length; i++) {
      const b = nextChecked[i];
      const shouldDisable =
        disableSet.has(b.id) &&
        !(payload.enabled && b.id === payload.id) &&
        (!payload.sourceRole || !b.sourceRole || b.sourceRole === payload.sourceRole);
      if (shouldDisable) {
        nextChecked[i] = { ...b, enabled: false };
      }
    }
  }

  const matchFn = (b: CheckedBuffConfig) =>
    b.id === payload.id &&
    (payload.sourceRole ? b.sourceRole === payload.sourceRole : !b.sourceRole);

  let idx = nextChecked.findIndex(matchFn);
  if (idx === -1 && payload.sourceRole) {
    idx = nextChecked.findIndex((b) => b.id === payload.id && !b.sourceRole);
  }

  if (payload.enabled) {
    const entry: CheckedBuffConfig = {
      ...(idx >= 0 ? nextChecked[idx] : {}),
      id: payload.id,
      enabled: true,
      ...(payload.sourceRole ? { sourceRole: payload.sourceRole } : {}),
      ...(payload.stacks !== undefined ? { stacks: payload.stacks } : {}),
      ...(payload.level !== undefined ? { level: payload.level } : {}),
      ...(payload.targetRole !== undefined ? { targetRole: payload.targetRole } : {}),
    };
    if (idx >= 0) {
      nextChecked[idx] = entry;
    } else {
      nextChecked.push(entry);
    }
  } else {
    for (let i = 0; i < nextChecked.length; i++) {
      const b = nextChecked[i];
      const matchesTarget =
        (b.id === payload.id || disableSet.has(b.id)) &&
        (!payload.sourceRole || !b.sourceRole || b.sourceRole === payload.sourceRole);
      if (matchesTarget) {
        nextChecked[i] = { ...b, enabled: false };
      }
    }
    // Preserve sibling conversions if unchecking one sub-conversion from a shared wrapper
    for (const sibId of payload.enableSiblingIds ?? []) {
      const sibIdx = nextChecked.findIndex(
        (b) => b.id === sibId && (payload.sourceRole ? b.sourceRole === payload.sourceRole : !b.sourceRole),
      );
      const sibEntry: CheckedBuffConfig = {
        ...(sibIdx >= 0 ? nextChecked[sibIdx] : {}),
        id: sibId,
        enabled: true,
        ...(payload.sourceRole ? { sourceRole: payload.sourceRole } : {}),
        ...(payload.stacks !== undefined ? { stacks: payload.stacks } : {}),
      };
      if (sibIdx >= 0) {
        nextChecked[sibIdx] = sibEntry;
      } else {
        nextChecked.push(sibEntry);
      }
    }
  }

  let nextCondStacks = props.teamConfig.conditionalStacks
    ? { ...props.teamConfig.conditionalStacks }
    : undefined;
  if (payload.clearConditionalKey && nextCondStacks) {
    delete nextCondStacks[payload.clearConditionalKey];
  }

  emit('update:teamConfig', {
    ...props.teamConfig,
    checkedBuffs: nextChecked,
    conditionalStacks: nextCondStacks,
  });
}

function handleUpdateBugOverride(payload: { bugId: KnownBugId; value: boolean | undefined }) {
  const nextOverrides = { ...(props.teamConfig.bugOverrides ?? {}) };
  if (payload.value === undefined) {
    delete nextOverrides[payload.bugId];
  } else {
    nextOverrides[payload.bugId] = payload.value;
  }
  emit('update:teamConfig', {
    ...props.teamConfig,
    bugOverrides: nextOverrides,
  });
}

function handleUpdateTeamFlags(payload: { hasShield?: boolean; hasRecentHeal?: boolean }) {
  emit('update:teamConfig', {
    ...props.teamConfig,
    ...payload,
  });
}

function handleUpdateTuning(tuning: TuningConfig) {
  emit('update:teamConfig', {
    ...props.teamConfig,
    tuning,
  });
}

function handleUpdateCustomBuffs(customBuffs: CustomBuffInput[]) {
  emit('update:teamConfig', {
    ...props.teamConfig,
    customBuffs,
  });
}
</script>

<template>
  <section
    aria-label="团队与自身 Buff 配置"
    class="rounded-xl border border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 p-3 shadow-sm"
  >
    <div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
      <h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
        团队增益与调谐 Buff
      </h2>
      <div class="flex items-center gap-1.5 text-xs">
        <n-tag size="tiny" :type="teamConfig.bugMode === 'live' ? 'warning' : 'success'">
          {{ teamConfig.bugMode === 'live' ? '全局：实机现状(含Bug)' : '全局：理论修复' }}
        </n-tag>
      </div>
    </div>

    <n-collapse :default-expanded-names="['conversions', 'catalog', 'tuning']">
      <n-collapse-item name="conversions">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
              ① 自动属性转化拐（88 项）
            </span>
            <n-tag size="tiny" type="info" round class="tabular-nums">
              生效 {{ activeConversionsCount }}
            </n-tag>
          </div>
        </template>
        <ConversionBuffsSection
          :team-config="teamConfig"
          :team-resolution="teamResolution"
          @toggle-buff="handleToggleBuff"
          @update-bug-override="handleUpdateBugOverride"
        />
      </n-collapse-item>

      <n-collapse-item name="catalog">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
              ② 角色技能/定弦、灵子、装备套装/词条、奇波与料理
            </span>
            <n-tag size="tiny" type="success" round class="tabular-nums">
              已勾选 {{ activeCatalogCount }}
            </n-tag>
          </div>
        </template>
        <CatalogBuffsSection
          :team-config="teamConfig"
          :team-resolution="teamResolution"
          @toggle-buff="handleToggleBuff"
          @update-team-flags="handleUpdateTeamFlags"
        />
      </n-collapse-item>

      <n-collapse-item name="tuning">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
              ③ 9 系调谐印记（0~5 层）与超限 15s 效果
            </span>
            <n-tag size="tiny" type="warning" round class="tabular-nums">
              激活 {{ activeTuningCount }}
            </n-tag>
          </div>
        </template>
        <TuningMatrixSection
          :tuning="teamConfig.tuning"
          @update:tuning="handleUpdateTuning"
        />
      </n-collapse-item>

      <n-collapse-item name="custom">
        <template #header>
          <div class="flex items-center gap-2">
            <span class="text-xs font-semibold text-slate-800 dark:text-slate-200">
              ④ 自由自定义 Buff 列表
            </span>
            <n-tag size="tiny" round class="tabular-nums">
              {{ teamConfig.customBuffs.length }}
            </n-tag>
          </div>
        </template>
        <CustomBuffsSection
          :custom-buffs="teamConfig.customBuffs"
          @update:custom-buffs="handleUpdateCustomBuffs"
        />
      </n-collapse-item>
    </n-collapse>
  </section>
</template>
