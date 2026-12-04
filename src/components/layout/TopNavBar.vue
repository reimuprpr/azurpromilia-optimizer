<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  NAlert,
  NBadge,
  NButton,
  NInput,
  NModal,
  NPopconfirm,
  NSelect,
  NSpace,
  NSwitch,
  NTabPane,
  NTabs,
  NTag,
  NTooltip,
  useMessage,
} from 'naive-ui';
import { getDatasetMeta } from '@/data/loader';
import { useCalculatorStore } from '@/stores/calculatorStore';
import { usePresetStore } from '@/stores/presetStore';

const presetStore = usePresetStore();
const calcStore = useCalculatorStore();
const message = useMessage();
const meta = getDatasetMeta();

const presetOptions = computed(() =>
  presetStore.presets.map((p) => ({
    label: p.name,
    value: p.id,
  })),
);

const isFixedMode = computed({
  get: () => calcStore.teamConfig.bugMode === 'fixed',
  set: (val: boolean) => {
    calcStore.setBugMode(val ? 'fixed' : 'live');
  },
});

const renameModalOpen = ref(false);
const renameInput = ref('');

function openRenameModal(): void {
  renameInput.value = presetStore.activePreset.name;
  renameModalOpen.value = true;
}

function confirmRename(): void {
  const ok = presetStore.renamePreset(presetStore.activePreset.id, renameInput.value);
  if (ok) {
    message.success('方案已重命名');
    renameModalOpen.value = false;
  } else {
    message.warning('请输入非空方案名称');
  }
}

function handleCreatePreset(): void {
  const created = presetStore.createPreset();
  message.success(`已新建方案：${created.name}`);
}

function handleDuplicatePreset(): void {
  const dup = presetStore.duplicateActivePreset();
  message.success(`已复制方案：${dup.name}`);
}

function handleDeletePreset(): void {
  if (presetStore.presets.length <= 1) {
    message.warning('至少需保留 1 个配队方案');
    return;
  }
  const oldName = presetStore.activePreset.name;
  const ok = presetStore.deletePreset(presetStore.activePreset.id);
  if (ok) {
    message.success(`已删除方案：${oldName}`);
  }
}

// Import / Export Modal
const jsonModalOpen = ref(false);
const jsonModalTab = ref<'export' | 'import'>('export');
const exportJsonText = ref('');
const importJsonText = ref('');
const importError = ref('');

function openJsonModal(tab: 'export' | 'import' = 'export'): void {
  exportJsonText.value = presetStore.exportPresetJson();
  importError.value = '';
  jsonModalTab.value = tab;
  jsonModalOpen.value = true;
}

async function copyExportJson(): Promise<void> {
  try {
    await navigator.clipboard.writeText(exportJsonText.value);
    message.success('已复制方案 JSON 到剪贴板');
  } catch {
    message.error('复制失败，请手动全选复制');
  }
}

function downloadExportJson(): void {
  const blob = new Blob([exportJsonText.value], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeName = presetStore.activePreset.name.replace(/[\\/:*?"<>|]/g, '_');
  a.href = url;
  a.download = `${safeName}.json`;
  a.click();
  URL.revokeObjectURL(url);
  message.success('已导出 JSON 文件');
}

function handleImportJson(): void {
  importError.value = '';
  if (!importJsonText.value.trim()) {
    importError.value = '请先粘贴或选择要导入的方案 JSON';
    return;
  }
  const res = presetStore.importPresetJson(importJsonText.value);
  if (!res.ok) {
    importError.value = res.error;
    return;
  }
  message.success(`导入成功：${res.preset.name}`);
  importJsonText.value = '';
  jsonModalOpen.value = false;
}

function handleFileUpload(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    importJsonText.value = String(reader.result ?? '');
    importError.value = '';
  };
  reader.onerror = () => {
    importError.value = '读取本地文件失败';
  };
  reader.readAsText(file, 'utf-8');
  input.value = '';
}
</script>

<template>
  <header
    class="shrink-0 sticky top-0 z-30 border-b border-slate-200/80 dark:border-slate-800/90 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md"
  >
    <div class="max-w-[1840px] mx-auto px-3 sm:px-5 py-1.5 flex flex-wrap items-center justify-between gap-2">
      <!-- Brand -->
      <div class="flex items-center gap-2.5 min-w-0">
        <div
          class="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 flex items-center justify-center text-white font-bold text-sm shadow-sm shrink-0"
          aria-hidden="true"
        >
          星
        </div>
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <h1 class="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 m-0 leading-tight">
              蓝色星原：旅谣 · 伤害计算器
            </h1>
            <n-tag size="tiny" type="info" :bordered="false" class="tabular-nums">
              {{ meta.pdfVersion }} · r{{ meta.sourcePackageVersion }}
            </n-tag>
          </div>
          <p class="text-[11px] text-slate-500 dark:text-slate-400 m-0 leading-tight hidden sm:block">
            float32 三阶属性管线 · 三轨伤害引擎 · 全图鉴套装/强散优化工作台
          </p>
        </div>
      </div>

      <!-- Preset Selector & Actions -->
      <div class="flex flex-wrap items-center gap-2">
        <div class="flex items-center gap-1.5">
          <span class="text-xs text-slate-500 dark:text-slate-400 hidden md:inline">配队方案</span>
          <n-select
            :value="presetStore.activePresetId"
            :options="presetOptions"
            size="small"
            class="w-44 sm:w-52"
            aria-label="选择配队方案"
            @update:value="presetStore.switchPreset"
          />
          <n-tooltip trigger="hover">
            <template #trigger>
              <n-button size="small" secondary @click="handleCreatePreset" aria-label="新建配队方案">
                新建
              </n-button>
            </template>
            新建配队方案
          </n-tooltip>
          <n-tooltip trigger="hover">
            <template #trigger>
              <n-button size="small" secondary @click="handleDuplicatePreset" aria-label="复制当前方案">
                复制
              </n-button>
            </template>
            复制当前配队方案
          </n-tooltip>
          <n-tooltip trigger="hover">
            <template #trigger>
              <n-button size="small" secondary @click="openRenameModal" aria-label="重命名当前方案">
                改名
              </n-button>
            </template>
            重命名当前配队方案
          </n-tooltip>
          <n-popconfirm
            positive-text="确认删除"
            negative-text="取消"
            @positive-click="handleDeletePreset"
          >
            <template #trigger>
              <n-button
                size="small"
                secondary
                type="error"
                :disabled="presetStore.presets.length <= 1"
                aria-label="删除当前方案"
              >
                删除
              </n-button>
            </template>
            确定删除「{{ presetStore.activePreset.name }}」？
          </n-popconfirm>
          <n-button size="small" secondary type="info" @click="openJsonModal('export')">
            导入 / 导出
          </n-button>
        </div>

        <div class="h-5 w-px bg-slate-200 dark:bg-slate-800 hidden xl:block" />

        <!-- Bug Mode Switch -->
        <n-tooltip trigger="hover" placement="bottom">
          <template #trigger>
            <div
              class="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer select-none"
              :class="
                isFixedMode
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              "
            >
              <span class="font-medium">{{ isFixedMode ? '理论修复' : '实机 Bug' }}</span>
              <n-switch
                v-model:value="isFixedMode"
                size="small"
                aria-label="切换实机 Bug 与理论修复模式"
              />
              <n-tag
                size="tiny"
                :type="isFixedMode ? 'success' : 'warning'"
                :bordered="false"
                round
              >
                {{ isFixedMode ? '6项已修' : '6项实装' }}
              </n-tag>
            </div>
          </template>
          <div class="max-w-xs text-xs space-y-1">
            <div class="font-semibold">6 项实装配置差异开关（PDF §9.8）</div>
            <div>1. 玉鳞玄龙钳位倒置（0超限锁满 -13.5%冰抗）</div>
            <div>2. 花系 6 只奇波元素增伤封顶失效</div>
            <div>3. 普隆/磐甲兽错读受增益友方二阶防御</div>
            <div>4. 小黑小白/黑白无安暴伤走百分比放大基数</div>
            <div>5. 柯瑞夏加攻/加防图标互换</div>
            <div>6. 璐璐卡 6 阶定弦同抬基础(45%)与上限(60%)</div>
          </div>
        </n-tooltip>

        <!-- Theme Toggle -->
        <n-tooltip trigger="hover">
          <template #trigger>
            <n-button
              size="small"
              quaternary
              circle
              :aria-label="presetStore.isDark ? '切换到浅色模式' : '切换到深色模式'"
              @click="presetStore.toggleTheme()"
            >
              <span class="text-sm">{{ presetStore.isDark ? '☀' : '☾' }}</span>
            </n-button>
          </template>
          {{ presetStore.isDark ? '切换为浅色外观' : '切换为暗色工作台' }}
        </n-tooltip>

        <!-- Compare Drawer Button -->
        <n-button
          size="small"
          type="primary"
          secondary
          @click="presetStore.compareDrawerOpen = true"
        >
          <span class="flex items-center gap-1.5">
            <span>双配装对比</span>
            <n-badge
              v-if="presetStore.compareSlotA"
              value="A"
              type="info"
              :offset="[0, 0]"
            />
            <n-badge
              v-if="presetStore.compareSlotB"
              value="B"
              type="warning"
              :offset="[0, 0]"
            />
          </span>
        </n-button>
      </div>
    </div>

    <!-- Rename Modal -->
    <n-modal v-model:show="renameModalOpen" preset="card" title="重命名配队方案" class="max-w-md">
      <n-space vertical>
        <n-input
          v-model:value="renameInput"
          placeholder="输入新的配队方案名称"
          maxlength="48"
          show-count
          @keyup.enter="confirmRename"
        />
        <div class="flex justify-end gap-2">
          <n-button size="small" @click="renameModalOpen = false">取消</n-button>
          <n-button size="small" type="primary" @click="confirmRename">保存</n-button>
        </div>
      </n-space>
    </n-modal>

    <!-- JSON Import / Export Modal -->
    <n-modal v-model:show="jsonModalOpen" preset="card" title="配队方案 JSON 导入 / 导出" class="max-w-2xl">
      <n-tabs v-model:value="jsonModalTab" type="line" animated>
        <n-tab-pane name="export" tab="导出当前方案">
          <n-space vertical size="small">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs text-slate-500 dark:text-slate-400">
                方案：{{ presetStore.activePreset.name }}
              </span>
              <div class="flex items-center gap-2">
                <n-button size="small" secondary @click="copyExportJson">复制 JSON</n-button>
                <n-button size="small" type="primary" @click="downloadExportJson">下载 .json 文件</n-button>
              </div>
            </div>
            <n-input
              :value="exportJsonText"
              type="textarea"
              :autosize="{ minRows: 10, maxRows: 18 }"
              readonly
              class="font-mono text-xs"
            />
          </n-space>
        </n-tab-pane>

        <n-tab-pane name="import" tab="校验并导入方案">
          <n-space vertical size="small">
            <n-alert v-if="importError" type="error" :title="importError" closable @close="importError = ''" />
            <div class="flex items-center justify-between gap-2">
              <label class="text-xs text-slate-500 dark:text-slate-400">
                支持从文件加载或直接粘贴导出的 JSON 文本（含严格 Schema 校验）
              </label>
              <label
                class="inline-flex items-center px-2.5 py-1 text-xs rounded border border-cyan-500/40 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300 cursor-pointer hover:bg-cyan-500/20"
              >
                选择 .json 文件
                <input
                  type="file"
                  accept=".json,application/json"
                  class="sr-only"
                  @change="handleFileUpload"
                />
              </label>
            </div>
            <n-input
              v-model:value="importJsonText"
              type="textarea"
              placeholder="在此粘贴导出的方案 JSON..."
              :autosize="{ minRows: 10, maxRows: 18 }"
              class="font-mono text-xs"
            />
            <div class="flex justify-end gap-2">
              <n-button size="small" @click="jsonModalOpen = false">关闭</n-button>
              <n-button size="small" type="primary" @click="handleImportJson">校验并导入</n-button>
            </div>
          </n-space>
        </n-tab-pane>
      </n-tabs>
    </n-modal>
  </header>
</template>
