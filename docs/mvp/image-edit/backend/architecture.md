# image-edit 模块 · architecture

> 模块路径：`src/lib/image-edit/`
> 状态：已确认，2026-11-23（E1–E12 按推荐方案定）。前置：[goals-duty](./goals-duty.md)。
> 文档顺序：① goals-duty → ② architecture（本文）→ ③ data-model → ④ dfd-interface → ⑦ test

---

## 1. Architecture Overview（总体架构）

模块分成两层：**契约层**前后端都能用，不依赖 Node；**服务端层**做校验、编译和画图层，只在服务端运行。

| 子组件 | 负责什么 | 对应职责 |
|---|---|---|
| 契约（contract） | 标注的类型、坐标约定、数量和大小上限；标记的样式常量和数字字形 | Duty 1；Goal 2 |
| 校验（validate） | 把请求里的原始数据变成规范化的标注集合，出错时指出第几个标注 | Duty 2 |
| 编译注册（compile） | 按区域控制方式找到编译实现；每种方式提供"写标注说明"和"产出派发用的区域控制数据"两个动作 | Duty 3；Goal 1 |
| 标注说明（note） | 固定中文模板，把编号和评论写成一段文字 | Duty 4 |
| markup 图层（markup） | 先把标注拼成 SVG（纯函数），再用 sharp 转成透明 PNG | Duty 5；Goal 2 |
| 版本来源（延后） | 基于 `generation_inputs` 的只读查询（**问题 8 定下来之前不建 `versions.ts` 文件**，遵循 YAGNI） | Duty 6 |

依赖方向：

```text
web-client ──────────────► image-edit/contract（类型、上限、样式）
                                 ▲
job-engine ─► image-edit/index ──┤
  │             ├─ validate ─────┤
  │             └─ compile ──► note、markup/svg ──► markup/render ──► sharp
  │
  ├─► prompt.composeSentPrompt（把标注说明当第三段拼进去）
  ├─► media-input（主图处理后的宽高）
  └─► db/queries（写入和读取标注）

image-edit ──► providers/types（只用 regionControl 的类型）
```

- image-edit 不依赖 job-engine、prompt、media-input。job-engine 把主图宽高和标注集合作为参数传进来。
- web-client 只能引用契约层；`index.ts` 和 `markup/render.ts` 开头写 `import 'server-only'`（仓库已有这个依赖，`src/lib/runtime-paths/index.ts` 在用），误引用时构建直接报错。

### 1.1 模块外要改的地方

image-edit 本身是新目录，但要接入下面这些已有模块。具体改法在 [dfd-interface §3](./dfd-interface.md#3-interface-definition接口定义)。

| 模块 | 改什么 |
|---|---|
| job-engine | 提交时校验标注、生成标注说明、写标注；快照 v3 记下 `regionControlKind`；在 `dispatch-request.ts`（图生图 1c-2 新建的判别联合）里追加读标注、画图层与 `'annotation_invalid'` 分支，见 §4 T6；新错误码 |
| db | 新表 `generation_annotations`，迁移到版本 8；查询函数 |
| providers | `NormalizedRequest` 加可选的 `regionControlData`；OpenAI、OpenRouter adapter 读它 |
| api | 生成接口多收 `annotations`；复用统一 `FieldValidationError` 输出 `details.annotationNumber` / `details.field` |
| project-export | manifest 里每个生成加 `annotations` |
| web-client | 类型；引用契约层 |

## 2. Design Pattern & Rationale（设计模式与理由）

**用了 Strategy：编译注册表。** 每种区域控制方式（第一期只有 `markup`）是一个编译实现，注册表的类型写成"每个 `RegionControlKind` 都必须有实现"的映射，和 `remote-url.ts` 里 `Record<ProviderId, …>` 的做法一样：能力声明里出现一种新方式而没写编译实现时，类型检查不过。这直接服务 Goal 1：新服务商的区域控制方式只加一个实现。

**用了"纯函数核心、薄外壳"：** 拼 SVG 是纯函数，输入标注和宽高、输出字符串，可以不用 sharp 直接测；`render` 只做一件事，把 SVG 交给 sharp 转 PNG。校验、标注说明也都是纯函数。这样大部分测试不碰原生模块，Windows CI 和打包验证只需要覆盖 `render` 一处。

**没用的：**

- 不做动态插件注册或配置驱动的编译器：区域控制方式要和 adapter、能力声明一起改代码才能生效，动态注册没有收益。
- 不用事件或回调把 image-edit 挂进 job-engine：调用点只有两处（提交、派发），直接函数调用最清楚。
- 不为"标注"建独立的任务或状态机：标注跟着生成走，生成的状态机已经够用（Goal 3）。

## 3. Module Structure & File Layout（模块结构与文件组织）

```text
src/lib/image-edit/
├── contract.ts      契约层：标注类型、坐标约定、上限常量（前后端共用，不依赖 Node）
├── style.ts         契约层：标记大小比例、颜色、描边、数字字形路径（前后端共用）
├── validate.ts      原始数据 → 规范化的标注集合；错误带标注编号
├── note.ts          标注说明模板
├── compile.ts       编译注册表：RegionControlKind → 编译实现
├── markup/
│   ├── svg.ts       标注 + 宽高 → SVG 字符串（纯函数）
│   └── render.ts    SVG → 透明 PNG（sharp），server-only
└── index.ts         服务端入口，server-only
```

> 注：问题 8 定下来之前**不创建 `versions.ts`**（X8）；`(image_id, role)` 索引已在 Branch 1 建好，后续需要时再新增。

| 文件 | 稳定性 |
|---|---|
| `contract.ts`、`style.ts` | 对外稳定：前端和存储的数据都按它来，改动要升 `version`（data-model §3） |
| `index.ts` 导出的函数 | 对 job-engine 稳定 |
| `validate.ts`、`note.ts`、`compile.ts`、`markup/*` | 内部实现 |

测试文件按 `docs/test-blueprint.md` 和源码放在一起（`*.unit.test.ts`），集成测试放在 `tests/integration/`，见 [test](./test.md)。

## 4. Architectural Constraints & Trade-offs（约束与权衡）

| # | 选择 | 放弃的方案 | 理由 | 代价 |
|---|---|---|---|---|
| T1 | 标注存进单独的表 `generation_annotations`，快照里只记区域控制方式 | 存进任务快照 | 快照数组最多 64 项、整体 128KB（`request-snapshot.ts:4-9`），画笔的点放不下；快照在任务结束时清空，存在里面也无法追溯 | 派发时多读一行 |
| T2 | 派发时、每个任务各画一次图层 | 提交时画好存起来 | 主图的最终尺寸要等 `media-input` 按目标模型处理完才知道，不同模型的最长边限制不同，尺寸可能不同（图生图 B5） | 每次重试都重画一次（一张稀疏的透明 PNG，很快） |
| T3 | 图层上只画标记和编号，评论写进 prompt 的标注说明 | 把评论文字画进图层 | 画文字要依赖字体，打包后的 sharp（librsvg）找不到字体时会画成方块或空白；评论放在 prompt 里，模型一定读得到原文 | 模型要把图上的编号和 prompt 里的文字对上，靠真实请求验收（test LIVE-1） |
| T4 | 编号用内置的数字路径画，不用 SVG 文字 | SVG `<text>` | 同 T3，不依赖任何字体，各平台画出来一样 | 要维护 0–9 十个简单字形 |
| T5 | 用 SVG + sharp 画 | 引入 node-canvas、skia 等画图库 | sharp 已经因为图生图引入（B2），不再加原生依赖 | 画法受限于 SVG；打包后的 SVG 渲染要进 smoke（test PKG-1） |
| T6 | `job-engine/dispatch-request.ts`：从快照组装出发给 adapter 的请求（处理输入图 → 读标注 → 画图层），`lifecycle.ts` 只调它一次。该文件及判别联合接口由图生图 1c-2 先建好，本模块仅追加读标注、画图层和 `'annotation_invalid'` 分支 | 在 `lifecycle.ts` 里直接加标注逻辑 | `lifecycle.ts` 已有 2080 行；保持神文件不继续膨胀，也不回头修改 Branch 1 错误分类 | 无额外代价 |
| T7 | 画图层、处理输入图与 `provider.submit` 共用同一个进程级并发名额（`media-input` 的 `globalThis` 信号量，默认并发 4，可配置，先拿名额再占租约，持有至 `provider.submit` 返回后释放） | 画图层不限并发或在 submit 前提前释放 | 大图 RGBA 缓冲与请求体 base64/JSON 在慢上游期间都留在内存，全程持有名额才能真正封顶峰值内存并防租约过期 | 同一时间在途图生图/编辑任务最多 4 个 |
| T8 | 快照升到 v3，新增必填字段 `regionControlKind`（与能力声明 `imageInput.regionControl`、请求体 `regionControlData` 区分命名，消除一名三义） | 在 v2 里加可选字段 | 沿用 Branch 1 `parseRequestSnapshot` 的版本分派表，明确区分"无标注 v2 任务"和"带标注 v3 任务"（v3 强制要求 `regionControlKind` 与关联标注行完备，避免 v2/v3 语义混杂；注：既有白名单与 DB v8 本身已阻止旧版打开） | 快照解析表多注册一个 v3 解析器 |
| T9 | 标注说明在提交时生成，写进 `sent_prompt` | 派发时生成 | 标注说明只依赖标注和区域控制方式，提交时就能定；详情里看到的就是实际发送的内容 | 无 |

**这些约束改之前要想清楚：**

- 契约层不能引入 Node 依赖，否则前端打包会失败。
- 改 `style.ts` 的比例或颜色，前端画布和服务端图层要一起变；改坐标约定要升标注的 `version`。
