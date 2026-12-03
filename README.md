# 《蓝色星原：旅谣》伤害计算器与配装工作台

基于 Vue 3 + TypeScript + Vite + Pinia + Tailwind CSS + Naive UI 构建的纯前端离线伤害计算器与毕业配装工具，严格对齐《蓝原数据机制导论》（`v2.11`）三阶 `float32` 属性管线与 [星原档案室 promilia.wiki](https://promilia.wiki/)（`r3217420`）离线静态数据包。

## 核心特性

- **高精度 `float32` 三阶属性与三轨伤害引擎**（`src/engine/`）：
  - 底层统一使用 `Math.fround`、IEEE 754 银行家舍入及向零截断，涵盖 21 组 PDF 金标准算例零误差校验。
  - 支持主 C + 2 队友 + 3 伴战奇波的完整 8 步团队结算、**88 项属性转化拐**及**6 项实装配置 Bug / 理论修复**双模式切换。
  - 覆盖常规直伤（轨道一）、调谐超限爆发 / 火 6 跳灼烧 / 光 5s 周期伤（轨道二）、真实伤害与护盾扣减（轨道三）及架势破坏计算，支持切换查看主 C 与伴战奇波输出。
- **高密度配装与环境工作台**（`src/components/`）：
  - 23 位角色（等级 / 临阶 / 60 槽星赐矩阵 / 好感 / 定弦 0~6）、77 个灵子、147 件装备（10 套装 / 23 词条）与 215 只奇波（源脉 20 节点、六维潜能、牵绊反哺与继承、234 项因子）。
  - 分组团队 Buff 勾选、9 系调谐印记/超限矩阵、自由自定义 Buff，以及 390 种敌人 Lv1~110 曲线与破韧/等级压制环境配置。
  - 单招（不暴/暴击/期望）与自定义连招汇总、`pending`/`partial` 技能倍率内联覆写（含夏儿重击二型三档）、12 乘区拆解瀑布条与词条边际收益排行。
- **多方案管理与双配装对比**：
  - LocalStorage 自动持久化、多配队方案增删改查、带 Schema 校验的 JSON 导入导出，以及方案 A / B 并行收益对比抽屉。
- **理论毕业装备优化器（Web Worker，Tab 2）**：
  - `src/optimizer/` 与 `src/components/optimizer/` 提供基于 Web Worker 的分桶剪枝求解器与交互工作台，支持 6 槽自由锁定、单招/连招目标函数、暴击率等保底约束，以及「全图鉴总榜 + 最优 4 件套 / 2+2 / 纯强散」四分栏排行、一键穿戴与双配装对比送入。

---

## 快速开始

环境要求：**Node.js 20+**（已在 Node v24 + npm 11 验证）。

```bash
# 1. 安装依赖
npm install

# 2. （可选）从 promilia.wiki 同步最新原始数据缓存到 data/raw-cache/
npm run sync-data

# 3. （可选）合并 data/overrides/ 补丁层并重新生成 src/data/generated/ 静态数据包
npm run build-data

# 4. 启动本地开发服务器
npm run dev

# 5. 运行全量单元测试（Vitest）
npm run test

# 6. 类型检查并构建纯静态生产包（产出至 dist/）
npm run build
```

> 构建产物 `dist/` 为纯静态前端资源，运行时**零外部 API 请求**，可离线运行或部署至任意静态托管服务。

---

## 目录结构

```text
├── data/
│   ├── raw-cache/                 # sync-wiki.ts 拉取的离线原始缓存（.gitignore）
│   └── overrides/                 # PDF v2.11 核验固化补丁层与机制说明（formulas-spec.md）
├── scripts/
│   ├── sync-wiki.ts               # 从 promilia.wiki/content/v2/ 同步离线数据
│   ├── build-dataset.ts           # 合并 raw-cache + overrides 并校验实体计数
│   └── types-raw.ts               # 原始数据源类型定义
└── src/
    ├── data/
    │   ├── generated/             # 构建生成的标准化离线 JSON（含 meta.json）
    │   └── loader.ts              # 静态数据集索引与查询接口
    ├── engine/                    # 零 UI 依赖的纯 TS 核心计算引擎（float32）
    ├── optimizer/                 # Web Worker 分桶分支定界求解器
    ├── stores/                    # Pinia 状态管理（presetStore / calculatorStore / optimizerStore）
    └── components/                # layout / character / pet / buffs / target / results / optimizer / compare
```

---

## 数据来源与开源合规声明

- **数据来源**：[星原档案室 promilia.wiki](https://promilia.wiki/)（离线静态资源包版本 **`r3217420`**；包含 23 角色、147 装备、10 套装、23 词条、77 灵子、215 奇波、390 敌人、174 料理、193 属性定义）。
- **机制基线**：《蓝原数据机制导论》**`v2.11`**（`data/overrides/formulas-spec.md` 与 `pdf-golden-cases.json`）。
- **使用协议**：本项目为**免费、非商用**开源研究与辅助工具，衍生数据与界面署名均遵循 **[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/)**（署名-非商业性使用 4.0 国际）协议。严禁将本项目或数据包用于任何商业用途。
