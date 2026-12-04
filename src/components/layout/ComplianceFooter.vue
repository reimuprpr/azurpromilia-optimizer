<script setup lang="ts">
import { getDatasetMeta } from '@/data/loader';

const meta = getDatasetMeta();
</script>

<template>
  <footer
    class="shrink-0 border-t border-slate-200/80 dark:border-slate-800/90 bg-white/80 dark:bg-slate-950/90 px-4 py-1.5 text-[11px] text-slate-500 dark:text-slate-400"
  >
    <div
      class="max-w-[1840px] mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1.5"
    >
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          数据来源：
          <a
            href="https://promilia.wiki"
            target="_blank"
            rel="noopener noreferrer"
            class="text-cyan-600 dark:text-cyan-400 hover:underline font-medium"
          >
            星原档案室 promilia.wiki
          </a>
        </span>
        <span class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-medium">
          {{ meta.license }} 非商用开源协议
        </span>
        <span class="tabular-nums">
          数据包版本：<strong class="text-slate-700 dark:text-slate-200">r{{ meta.sourcePackageVersion }}</strong>
        </span>
        <span class="tabular-nums">
          机制文档：<strong class="text-slate-700 dark:text-slate-200">蓝原数据机制导论 {{ meta.pdfVersion }}</strong>
        </span>
      </div>

      <div class="tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
        {{ meta.counts.heroes }} 角色 · {{ meta.counts.equips }} 装备 · {{ meta.counts.souls }} 灵子 ·
        {{ meta.counts.pets }} 奇波 · {{ meta.counts.enemies }} 敌人 · {{ meta.counts.statConversions }} 项转化
      </div>
    </div>
  </footer>
</template>
