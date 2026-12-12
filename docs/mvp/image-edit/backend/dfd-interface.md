# image-edit 模块 · dfd-interface

> 模块路径：`src/lib/image-edit/`
> 状态：已确认，2026-11-23（E1–E12 按推荐方案定）。前置：[goals-duty](./goals-duty.md)、[architecture](./architecture.md)、[data-model](./data-model.md)。
> 图生图那部分的提交和派发流程见[图生图后端 02 §2.1](../../image-to-image/backend/improve-1/02-optimization-plan-and-change-scope.md#21-方案总览)，本文只写标注在其中多出来的步骤。

---

## 1. Context & Scope（上下文与范围）

### 交互模块

| 模块 | 关系 |
|---|---|
| web-client / api | 生成请求里带 `annotations`；详情里读回标注 |
| job-engine | 唯一的调用方：提交时调校验和标注说明，派发时调编译 |
| prompt | 接收标注说明，作为发送 prompt 的第三段（图生图 B3） |
| media-input | 提供主图处理后的宽高（图生图 B5） |
| providers | 提供能力声明里的 `regionControl`；OpenAI 直连、OpenRouter 的 adapter 接收区域控制数据 |
| db | 存标注集合；`generation_inputs` 供版本来源查询 |
| project-export | 把标注写进 manifest |

### 本文档范围

- 标注在提交、派发、读取三条链路里多出来的步骤，以及版本来源查询（待问题 8）
- 不重复图生图的输入图校验、取图、缩放和 adapter 的图片格式转换

## 2. Data Flow Description（数据流描述）

### 2.1 提交：带标注的生成请求

1. **前端**（模块外）在图生图请求上多带一个 `annotations`，内容是标注集合（data-model §3）。
2. **api**（模块外）照旧读 JSON，请求体上限 512KB；超过返回现有的 413。
3. **job-engine 校验**（模块外）先做图生图的校验，再调用本模块：
   1. `validateAnnotations`（**本模块**）：没有 `annotations`、或 `items` 为空，都按"没有标注"处理，后面的步骤全部跳过。否则检查结构、范围和上限，坐标保留 4 位小数，返回规范化的标注集合；不通过时抛出带标记编号的校验错误。
   2. job-engine 再查两条组合规则：必须是图生图模式并且有一张主图；每个目标模型都声明了 `imageInput.regionControl`。任一不满足整单 400。
4. **生成标注说明**：job-engine 对每个目标模型调用 `composeAnnotationNote(标注集合, 区域控制方式)`（**本模块**），把结果交给 `prompt.composeSentPrompt({ main, roleNote, annotationNote })` 作为第三段，拼好的就是这个任务的发送 prompt。
5. **建快照**（模块外）：仅带标注的任务快照升到 v3，多一个**必填字段 `regionControlKind`**（消除与能力声明、请求数据的命名歧义，X1）。不带标注的图生图任务仍写 v2。标注本身不进快照（architecture T1）。
6. **写库**（模块外）：`admitGenerationWithJobs` 仅在 `created` 路径的同一个事务里写生成、任务（快照和 `sent_prompt`）、输入关联，以及一行 `generation_annotations`（规范化后的标注集合）。
7. 返回 202，和图生图相同。

幂等：现有的幂等哈希覆盖除 `clientRequestId` 以外的全部原始请求字段（`idempotency.ts:96-120`），`annotations` 自动包含在内，不用改；不可先规范化再替代原始哈希。

### 2.2 派发：画 markup 图层并交给 adapter

1. **后台 worker**（模块外；快照 `inputs` 非空的任务仅由后台 worker 派发，详情 `GET /api/generations/:id` 不触发此类任务的 `queued → dispatch`）先用纯函数 `parseRequestSnapshot`（版本分派表，认 v1、v2、v3；v3 缺 `regionControlKind` 或取值非法在解析阶段即拒绝并由 `lifecycle.ts` 记为 `INTERNAL_ERROR`）判定任务含输入图，随后非阻塞 `tryAcquire` `globalThis` 进程级信号量（默认并发 4，可配置，拿不到立刻返回 `'skipped'` 保持 `queued`），再占 5 分钟派发租约。
2. **组装请求**：`lifecycle.ts` 调用 `job-engine/dispatch-request.ts`（architecture T6，在 `provider.submit` 的 outcome-unknown try 块之外，整段准备受 120s 硬超时保护），它按顺序做：
   1. `prepareInputImages`（模块外）：取图、摆正/去 EXIF/缩放处理，主图在第一张，带处理后的最终宽高。
   2. 若为 **v2 快照**：直接返回 `NormalizedRequest`（不读标注表）。
   3. 若为 **v3 快照**：`regionControlKind` 已在解析器校验合法；此处**强制校验**存在主图、按生成 ID 读出的 `generation_annotations` 行存在且 `format_version === 1`；**任一缺失或损坏一律直接返回 `{ ok: false, kind: 'annotation_invalid' }` 终止，绝不静默降级为无标注图生图**。同时校验目标模型现在仍声明同一种 `imageInput.regionControl`（`getModelSpec`），不再声明则返回 `{ ok: false, kind: 'unsupported' }`（`INVALID_REQUEST`）。
   4. `compileRegionControl(标注集合, regionControlKind, 主图最终宽高)`（**本模块**）：`markup` 方式下先拼 SVG，再用 sharp 转成透明 PNG，宽高严格等于主图处理后的宽高，返回 `regionControlData: { kind: 'markup', layer }`。
   5. 返回 `{ ok: true, request: NormalizedRequest }`（带 `inputImages` 和 `regionControlData`）。
3. **调用服务商与释放名额**（模块外）：执行最后一次租约检查（`isCurrentDispatchLease`）后调用 `provider.submit`。OpenAI 直连和 OpenRouter 的 adapter 读取 `req.regionControlData`，按各自协议放进 `markup` 字段；其他 adapter 永远收不到该字段。**并发信号量一直持有到 `provider.submit` 返回，在 `finally` 中释放**（X5）。
4. **失败怎么报**：

| 情况 | 结果 | 是否调了服务商 |
|---|---|---|
| 标注读不到、存储的格式版本不认识、画图层失败 | 任务直接失败，不重试，新错误码 `ANNOTATION_INVALID` | 否 |
| 目标模型不再声明这种区域控制方式 | 任务直接失败，`INVALID_REQUEST` | 否 |
| 读库的临时错误（数据库忙） | 复用"提交前失败"的重试预算（`scheduleRetryOrFinish('submit')`），和图生图 B5 ③ 相同 | 否 |
| 服务商拒绝 markup 图层 | 走现有的 `INVALID_REQUEST` | 是 |

5. **重试**：回到队列后再次派发，从第 1 步重新来，图层重新画。

```mermaid
sequenceDiagram
  participant W as worker / lifecycle
  participant D as dispatch-request
  participant M as media-input
  participant E as image-edit
  participant DB as db
  participant A as adapter (OpenAI / OpenRouter)
  W->>D: 快照 v3（regionControlKind = markup）
  D->>M: prepareInputImages（已持 globalThis 信号量）
  M-->>D: inputImages（主图第一张，带最终宽高）
  D->>DB: 按生成 ID 读标注集合
  D->>E: compileRegionControl(标注, markup, 主图宽高)
  E-->>D: regionControlData { kind: markup, layer: 透明 PNG }
  D-->>W: NormalizedRequest
  W->>A: submit（租约检查之后；finally 释放信号量）
```

### 2.3 读取：详情和导出

1. `GET /api/generations/:id`：`GenerationView` 多一个可选字段 `annotations`，就是存下来的规范化标注集合；没有标注时没有这个字段。只放在单条详情里，列表类接口不带（单份最大 256KB）。
2. 项目导出：manifest 里每个生成多一个 `annotations`，内容同上。markup 图层不导出（没有存）。
3. 前端拿到标注后怎么展示（比如在详情里把标注叠在输入图上），在前端文档里定。

### 2.4 版本来源（待问题 8）

数据都已经在图生图的 `generation_inputs` 里，本模块只读：

- **一张图的后续版本**：在 `generation_inputs` 里找"这张图是主图"的行，取这些生成产出的图。用 B6 已经规划的"图片 ID + 角色"索引。主图是上传图时按上传图 ID 查。
- **一张图从哪来**：这张图所属的生成里，角色是主图的那张输入图。

工作台需要哪种（只看当前这次打开期间生成的版本、往前追溯、还是整棵树）、怎么排序，等[问题 8](../product-decisions.md#7-待确认)。在那之前不加 HTTP 接口；工作台里新生成的版本，前端从自己提交的生成详情里就能拿到。

## 3. Interface Definition（接口定义）

### 3.1 HTTP：生成请求里的 `annotations`

```json
{
  "clientRequestId": "550e8400-e29b-41d4-a716-446655440000",
  "sessionId": "ses_…",
  "mode": "image-to-image",
  "inputs": [
    { "source": "generated", "id": "img_…", "number": 1, "role": "main" },
    { "source": "uploaded", "id": "upl_…", "number": 2, "role": "reference" }
  ],
  "roleNote": true,
  "prompt": "整体保持原样",
  "annotations": {
    "version": 1,
    "items": [
      { "kind": "point", "x": 0.42, "y": 0.31, "comment": "把杯子换成红色" },
      { "kind": "box", "x": 0.1, "y": 0.62, "width": 0.35, "height": 0.12, "comment": "去掉这行文字" },
      { "kind": "brush", "strokeWidth": 0.01, "strokes": [{ "points": [0.6, 0.2, 0.62, 0.21, 0.65, 0.24] }] }
    ]
  },
  "targets": [{ "provider": "openai", "model": "gpt-image-2.6-sunburst" }]
}
```

- `strokes[].points` 是扁平数组 `[x0, y0, x1, y1, …]`，长度为偶数且至少为 2。用扁平数组是为了让 10,000 个点的 JSON 尽量小。
- 标注项及嵌套对象（含 `strokes[]`）里出现契约以外的字段直接拒绝。前端画布自己用的 ID 之类的字段，发送前去掉。
- 文生图模式或视频模式带 `annotations`（`items` 不为空）：400。

**提交时的错误**（都是 400，整单拒绝；复用图生图统一的 `FieldValidationError`，在 `requestId` 脱敏下通过 `details` 返回结构化信息，X4）：

| 情况 | 错误 |
|---|---|
| 结构不对、超出范围或上限 | `VALIDATION_ERROR`；和某一条标注有关时带 `details.annotationNumber`（整单/总量错误不伪造编号） |
| 没有主图，或不是图生图模式 | `VALIDATION_ERROR`，`details: { field: 'annotations', reason: 'requires_main_image' \| 'mode_not_supported' }` |
| 某个目标模型没有声明 `regionControl` | `VALIDATION_ERROR`，`details: { field: 'annotations', reason: 'target_model_unsupported' }` |

### 3.2 HTTP：详情

`GenerationView.annotations?: AnnotationSet`。字段和请求里的结构相同，坐标是规范化后的值。无标注行时省略该字段。若存量标注的 JSON、版本或结构损坏，返回 500 `INTERNAL_ERROR`。

### 3.3 image-edit 对 job-engine 的接口（`index.ts`）

| 接口 | 输入 | 输出 | 同步 / 异步 |
|---|---|---|---|
| `validateAnnotations` | 请求里的原始值 | 规范化的标注集合；没有标注时为空 | 同步；不通过抛校验错误 |
| `composeAnnotationNote` | 标注集合、区域控制方式 | 标注说明文字 | 同步 |
| `compileRegionControl` | 标注集合、区域控制方式、主图处理后的宽高 | 区域控制数据（`markup` 方式下是 `{ kind: 'markup', layer }`） | 异步（sharp） |
| 版本来源查询 | 图片 ID（或上传图 ID） | 待问题 8 | 同步（SQLite） |

契约层（`contract.ts`、`style.ts`）另外导出类型、上限常量和样式常量，给前端和服务端共用。

### 3.4 job-engine 内部

| 位置 | 改动 |
|---|---|
| `types.ts` | `SubmitGenerationParams.annotations?`；`GenerationView.annotations?` |
| `validator.ts` 或 `inputs.ts` | 调用 `validateAnnotations`，加 §2.1 第 3 步的两条组合规则 |
| `orchestrator.ts` | 每个目标模型生成标注说明并交给 `prompt.composeSentPrompt`；带标注任务建 v3 快照（不带标注保持 v2）；把标注集合交给写库函数 |
| `request-snapshot.ts` | v3 解析器追加进版本分派表：在 v2 基础上增加**必填**字段 `regionControlKind`（取值只能是已知方式，v3 缺该字段直接判损坏） |
| `dispatch-request.ts`（图生图 1c-2 新建） | 追加 §2.2 第 2 步的 v3 强校验、画图层步骤及 `'annotation_invalid'` 判别联合分支，不改 Branch 1 已有分支语义 |
| `job-error.ts` | 登记 `ANNOTATION_INVALID`，message 为固定文案，不带标注内容 |

### 3.5 providers

- `types.ts`：`NormalizedRequest` 加 `regionControlData?: { kind: 'markup'; layer: InputImage }`（X1：与能力声明 `imageInput.regionControl`、快照 `regionControlKind` 区分命名）。`InputImage` 沿用图生图定义的 `{ bytes, contentType, width, height }`。
- `adapters/openai.ts`：有 `regionControlData`（`kind === 'markup'`）时，在 `POST /v1/images/edits` JSON 请求体传 `markup: { image_url: dataUrl }`（与 `mask` 互斥，透明 PNG 且尺寸与 `images[0]` 一致）。
- `adapters/openrouter.ts`：有 `regionControlData`（`kind === 'markup'`）时，在 `POST /api/v1/images` JSON 请求体传顶层 `markup: { type: 'image_url', image_url: { url: dataUrl } }`（不能复用 OpenAI 外层对象）。
- 以上两家确切线协议已于 2026-12-06 对照官方文档核实并写入 [`model-interface-docs/openai/images-api.md`](../../../../model-interface-docs/openai/images-api.md) 和 [`model-interface-docs/openrouter/images-api.md`](../../../../model-interface-docs/openrouter/images-api.md)。

### 3.6 db

新表 `generation_annotations`，每个生成最多一行：

| 列 | 含义 |
|---|---|
| `generation_id` | 主键，外键指向 `generations`，随生成级联删除 |
| `format_version` | 标注集合的 `version` |
| `annotations_json` | 规范化后的标注集合 |
| `created_at` | 文本时间戳，和其他表一致 |

- 迁移：版本 7 → 8（E9）。`schema.ts`、`schema-manifest.json`、`scripts/migrate-db.mjs`、`tests/helpers/db-schema.ts` 一起改。
- 查询：`admitGenerationWithJobs` 多收一个可选的标注集合，在同一事务里写入；新增按生成 ID 读取的函数，给派发和详情用。
- 不建别的索引：只按主键读。

### 3.7 project-export

导出服务按已完成生成的 ID 批量读取标注。ZIP 的 `history.json` 中每条生成可含 `annotations`，结构及缺省行为同 §3.2。存量标注损坏时，在发送 ZIP 前返回 500 `INTERNAL_ERROR`。

## 4. Data Ownership & Responsibility（数据归属与责任）

| 数据 | 谁创建 | 谁更新或删除 | 本模块是否负责其状态 |
|---|---|---|---|
| 请求里的原始标注 | 前端 | — | 否，只负责校验 |
| 规范化的标注集合 | 本模块 `validateAnnotations` | 不更新；db 随生成级联删除 | 负责结构和含义；不负责存储 |
| `generation_annotations` 行 | job-engine 在提交事务里写入 | 随生成删除 | 否 |
| 标注说明 | 本模块 | 写进快照和 `sent_prompt` 后由 job-engine 管理 | 只负责内容 |
| markup 图层 | 本模块，每次派发现画 | 用完即丢 | 负责内容和尺寸 |
| 快照里的 `regionControlKind` | job-engine | 随快照在终态清空 | 否 |
| 能力声明 `regionControl` | providers | providers | 否，只读 |
| `generation_inputs` | job-engine（图生图） | 随生成删除；输入图被删时 ID 置空 | 否，只读 |
| 标记样式常量 | 本模块契约层 | 本模块 | 是；前端只读 |
