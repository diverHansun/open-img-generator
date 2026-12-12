# image-edit 后端 · 新模块 `src/lib/image-edit/`

> 开启日期：2026-11-23。按 plan-module-design 撰写。主题入口：[image-edit README](../README.md)；产品决策：[product-decisions](../product-decisions.md)。
> 依赖图生图后端：输入图契约（B3）、派发时的调用点（B5）、输入来源记录（B6），见[图生图后端 00-discussion](../../image-to-image/backend/improve-1/00-discussion.md)。

---

## 1. 范围

把工作台画布上的标注存成和模型无关的数据，按目标模型的区域控制方式编译成接口参数。第一期只有 GPT Image 2.5/2.6 的 `markup`：一张透明的 markup 图层，加上 prompt 第三段的标注说明。

**不在本模块**：输入图的上传和处理、角色说明（图生图）；任务编排（job-engine）；服务商请求格式（providers）；画布交互（前端）。详见 [goals-duty §3](./goals-duty.md#3-non-duties非职责)。

## 2. 文档地图

| 文件 | 内容 | 状态 |
|---|---|---|
| [goals-duty.md](./goals-duty.md) | 设计目标、职责、非职责 | ✅ 已确认 |
| [architecture.md](./architecture.md) | 契约层和服务端层、编译注册表、文件布局、取舍 T1–T9 | ✅ 已确认 |
| [data-model.md](./data-model.md) | 标注集合、坐标约定、上限、标注说明模板、标记样式 | ✅ 已确认 |
| [dfd-interface.md](./dfd-interface.md) | 提交、派发、读取三条数据流；HTTP 字段、模块接口、快照 v3、新表 | ✅ 已确认 |
| use-case.md | 省略：多步编排都在 job-engine（已有 [job-engine use-case](../../job-engine/use-case.md)），本模块只提供函数 | — |
| non-functional.md | 省略：内存和并发、大小上限、不依赖字体、日志不带评论，已分别写在 architecture §4、data-model §3.4 和 test §5 | — |
| [test.md](./test.md) | 关键场景 VAL、NOTE、REN、CMP、SUB、DIS、PRV、VIEW、EXP、MIG、PKG、LIVE | ✅ 已确认 |

阅读顺序：goals-duty → architecture → data-model → dfd-interface → test。

## 3. 设计决策

2026-11-23 用户确认全部按推荐方案定（“都按推荐定”）。以后要改其中某条，先回到对应文档说明原因和影响面。

| # | 决策 | 结论 | 写在 |
|---|---|---|---|
| E1 | 标注存在哪 | 单独的表 `generation_annotations`，一个生成一行；快照里只记区域控制方式。快照放不下画笔的点，任务结束还会清空 | architecture T1；dfd §3.6 |
| E2 | 坐标约定 | 比例坐标，相对主图摆正后的宽高；线宽相对宽度；服务端统一保留 4 位小数 | data-model §3.3 |
| E3 | 上限 | 20 条标注；单条评论 500 字、合计 4,000 字；点数合计 10,000；一条画笔最多 50 笔；线宽不超过 0.1；规范化后 256KB | data-model §3.4 |
| E4 | 图层上画什么 | 只画标记和编号，评论写进标注说明；编号用内置路径画，不依赖字体。用 LIVE-1 的真实请求验证 | architecture T3、T4；test LIVE-1 |
| E5 | 标注说明模板 | 固定中文模板，按可见编号写“标记 N（种类）：评论”，另列无编号涂鸦的颜色和含义 | data-model §3.5 |
| E6 | 标记样式 | 评论点、框和编号徽标为蓝色加白描边，框内填浅蓝，编号为白色，画笔支持六种预设色及自定义颜色，浅色笔迹用深灰描边，其余用白描边；大小按短边比例并设像素下限；前端画布用同一份常量 | data-model §3.6 |
| E7 | 评论和编号 | 点位、框选的评论必填，画笔可选；一条画笔可以有多笔，可带预设色名或六位十六进制颜色 `color`；编号按顺序现算、只数带编号的标注（没有评论的画笔涂鸦不编号），不由前端分配 | data-model §2、§3.2 |
| E8 | 失败与兼容 | 新错误码 `ANNOTATION_INVALID`（不重试、不调服务商）；目标模型不再声明区域控制时 `INVALID_REQUEST`；带标注的任务快照升到 v3（字段名 `regionControlKind`，强制非空），v3 任一必备要素缺失/损坏直接终止，绝不静默降级为无标注图生图 | architecture T8；dfd §2.2 |
| E9 | 数据库版本 | 单独升到版本 8，不并进图生图的版本 7，**前提是 Branch 1（含 v7 与 1e 导出契约）已完整合入 `main`** | dfd §3.6 |
| E10 | 派发时在哪组装请求 | `job-engine/dispatch-request.ts`（图生图 1c-2 先建好判别联合接口），`lifecycle.ts` 只调它一次；画图层、处理输入图与 `provider.submit` 共用同一个 `globalThis` 信号量名额（默认并发 4，持有至 submit 返回，Branch 2 仅追加 `'annotation_invalid'` 失败分支） | architecture T6、T7 |
| E11 | 标注能不能读回来 | 详情 `GenerationView.annotations` 和导出 manifest 都带；列表类接口（含 `GenerationSummary`）绝不带 | dfd §2.3 |
| E12 | 版本来源 | 查询归属本模块；**问题 8 定之前不建 `versions.ts` 也不加 HTTP 接口**（Branch 1 已建 `(image_id, role)` 索引），工作台新生成的版本前端从提交的生成详情里拿 | goals-duty Duty 6；dfd §2.4 |

## 4. 实施

前提：**Branch 1（图生图后端 Stage 1a–1e，含 DB v7、sharp 可用、`inputs` 与快照 v2、`dispatch-request.ts`、OpenAI/OpenRouter 编辑接口与 `regionControl` 声明、1e 导出契约）已完整合入 `main`**。

产品分期里（[product-decisions §7](../product-decisions.md#7-待确认)），工作台 Stage 1 只写主 prompt，用的就是图生图请求，本模块不用改代码；本模块的代码在 Stage 2（Branch 2）落地。**可用性开放红线**：2b 与 2c 过渡期间绝不允许出现"接口已接收 `annotations` 但未渲染/未发给 adapter"的半成品状态——仅当读写、渲染与目标 adapter 全部就绪后，才在提交入口开放接受非空 `annotations`（此前沿用 Branch 1 的 400 拒绝）。建议顺序：

| 步骤 | 内容 | 完成标准（test） |
|---|---|---|
| 2a | 契约层（含定死 `style.ts` 常量）、校验、标注说明、SVG 和 PNG 渲染；打包 smoke 加一次图层渲染 | VAL、NOTE、REN、CMP、PKG |
| 2b | 数据库版本 8；提交链路内部实现（组合规则、v3 快照、事务写入，**在 2c 就绪前保持入口关闭或同 PR 合并 2b+2c**） | SUB、MIG |
| 2c | `dispatch-request.ts`（追加 `'annotation_invalid'` 与 v3 强校验）；OpenAI、OpenRouter adapter 带 `regionControlData` 图层；开放提交入口接收 `annotations`；经授权跑 LIVE-1 | DIS、PRV、LIVE-1 |
| 2d | 详情和导出（基于 Branch 1 1e 导出契约）；模块文档收尾（见下表） | VIEW、EXP |

Branch 2 的后端与自动化测试覆盖 2a–2d。桌面打包验收待前端完成，LIVE-1 待单独授权。各模块的接口说明如下。

| 文档 | 接口与数据约定 |
|---|---|
| [`job-engine/goals-duty.md`](../../job-engine/goals-duty.md)、[`dfd-interface.md`](../../job-engine/dfd-interface.md)、[`test.md`](../../job-engine/test.md) | `annotations` 字段和组合规则；快照 v3（`regionControlKind`）；`dispatch-request.ts` 里的标注步骤；`ANNOTATION_INVALID` |
| [`db/data-model.md`](../../db/data-model.md) | `generation_annotations`；版本 8 |
| [`providers/dfd-interface.md`](../../providers/dfd-interface.md)、[`data-model.md`](../../providers/data-model.md) | `NormalizedRequest.regionControlData` |
| [`api/constraints.md`](../../api/constraints.md) | 生成请求的 `annotations`；`details.annotationNumber` |
| [`settings/dfd-interface.md`](../../settings/dfd-interface.md) | 项目 ZIP 的 `history.json` 包含可选标注，读取损坏数据时返回 500 |
| [`model-interface-docs/openai/images-api.md`](../../../../model-interface-docs/openai/images-api.md)、[`openrouter/images-api.md`](../../../../model-interface-docs/openrouter/images-api.md) | 已于 2026-12-06 按官方文档补齐 `markup` 线协议，2c 仅更新接入状态与 LIVE-1 记录 |
