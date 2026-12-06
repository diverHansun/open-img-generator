# 2. 优化方案与改动面

> 状态：✅ 已按三方联合审核与老板拍板定稿（2026-12-06）。
> 时间口径：2026-11-22 规划、2026-12-06 定稿，代码基线 `main@d00361f`。
> 依据：[00-discussion](./00-discussion.md)（B1–B6 及 2026-12-06 老板拍板补充）、[01 现状与问题分析](./01-problem-analysis-and-current-state.md)（P1–P5）。
> 本文是交给实施会话的契约：改什么、按什么顺序改、怎样算做完。怎么测、测到什么程度写在 [04](./04-test-and-acceptance.md)。
> 关键改动清单：用户没有要求，本文不列。改动面写到文件一级（§2.3、§2.4）。

## 2.1 方案总览

用户的图先单独上传，换成一个 ID；生成请求里只带 ID。提交时先查幂等重放，再异步预读需要补全的主图宽高，随后校验输入图、按各目标模型拼好发送 prompt 并算好跟随比例，最后在单个 SQLite 事务内复检输入可用性并写入生成、任务与输入关联。**对于快照里 `inputs` 非空的任务**，派发统一由后台 worker 负责（详情 `GET /api/generations/:id` 不再触发此类任务的 `queued → dispatch`；文生图/视频等无输入图任务保持现状）：先以非阻塞 `tryAcquire` 拿进程级并发名额，再占派发租约，按目标模型限制摆正/去 EXIF/缩放或转码，交给 adapter，名额一直持有到 `provider.submit` 返回后在 `finally` 释放。详情和导出从输入关联表里读出"用了哪些图"。

```text
浏览器
  │ ① POST /api/uploads?projectId=…（application/octet-stream，需放开 Next middleware 10 MiB 默认上限）
  ▼
api/uploads ──► storage.storeUploadedImage ──► uploads 表（id=UUID, width/height NOT NULL）+ 文件
  │
  │ ①' 未收藏远程图用作输入：POST /api/images/:id/pin（空 body 走服务端下载，失败再走 octet-stream 浏览器补传，绝不写收藏）
  │
  │ ② POST /api/generations { clientRequestId, sessionId, mode, inputs[], roleNote, prompt, targets, … }
  ▼
job-engine 提交（orchestrator）
  ├─ 幂等重放检查（原始 payload 哈希，先于查文件）
  ├─ D6 异步预读主图宽高（仅当已生成图 width/height 为 null 时，在 validate 之前执行）
  ├─ validator + inputs.ts：查图、归属、可用性、张数（min(maxCount, imageInput.maxCount)）、拒绝 referenceImages 与非空 annotations
  ├─ inputs.ts：发送顺序（主图第一张）；每个目标模型按对数比距离算最接近比例
  ├─ prompt/process.ts：composeSentPrompt({ main, roleNote?, annotationNote? })
  └─ 单个事务写入：二次复检每张输入图可用性与项目归属 → generations（主 prompt 原文）+ jobs（快照 v2 + sent_prompt）+ generation_inputs
  ▼
后台 worker → lifecycle.dispatchQueuedJob（快照 inputs 非空的任务仅由 worker 派发；文生图/视频等无输入图任务保持现状）
  ├─ 先用纯函数 parseRequestSnapshot 判定 inputs 是否非空；非空时非阻塞 tryAcquire globalThis 信号量（N=4，拿不到立刻返回 'skipped' 保持 queued）
  ├─ tryClaimQueuedJobForDispatch 占 5 分钟租约（占租约失败立刻释放名额）
  ├─ parseRequestSnapshot（纯函数 + 版本分派表，返回 QueuedRequest）
  ├─ dispatch-request.ts（硬超时 120s，绝不放进 provider.submit 的 outcome-unknown try 块）：
  │     ├─ v1 带 referenceImages → unsupported（INVALID_REQUEST，不调服务商，不阻塞已付费异步回收）
  │     ├─ 目标模型不再声明 imageInput/imageInputLimits → unsupported（INVALID_REQUEST）
  │     ├─ inputs.ts 解析 ID → 存储路径；media-input.prepareInputImages（不 import db，按 limits 摆正/清 EXIF/缩放/转 PNG）
  │     └─ （Branch 2 在此处追加读标注 + 画 markup 图层）
  ├─ 租约最后一次检查（isCurrentDispatchLease）
  ├─ provider.submit(NormalizedRequest { inputImages[] }) ──► adapter 转 data URL 或纯 base64
  └─ finally：释放进程级信号量
  ▼
详情：GenerationView.inputs（可空墓碑字段）、JobView.sentPrompt、JobView.error.inputNumber；导出：manifest 里的 inputs、sentPrompt 与 inputs/ 目录
```

## 2.2 设计决策

### 2.2.1 00 已确认的决策落在哪

| 00 | 回应 01 的问题 | 落在哪里 |
|---|---|---|
| B1 上传与引用 | P1、P2 | `uploads` 表、`storage.storeUploadedImage`、`/api/uploads`、`POST /api/images/:id/pin` 扩展 |
| B2 服务端处理，引入 sharp | P4 | 依赖与打包（Stage 1a）、`src/lib/media-input/` |
| B3 请求字段 | P1 | job-engine 的类型、校验、`inputs.ts`、快照 v2；`prompt/process.ts` |
| B4 能力声明 | P3 | providers 的类型、`model-spec.ts`、`model-spec-index.ts`、各家 `capabilities/*.ts` |
| B5 worker 执行 | P4 | `media-input`、`dispatch-request.ts`、`lifecycle.dispatchQueuedJob`、`job-error.ts` |
| B6 输入来源记录 | P5（也回应 P2 的清理） | `generation_inputs`、`sent_prompt`、详情视图、library、导出 |

### 2.2.2 实施决策 D1–D14（2026-12-06 老板拍板定稿）

00 定了高层行为，下面 D1–D14 将所有落地细节定死。其中 D2、D5、D10 已同步回填 [00-discussion](./00-discussion.md)。

| # | 决策项 | 定稿结论 | 理由与关键约束 |
|---|---|---|---|
| D1 | 输入图处理放在哪 | 新目录 `src/lib/media-input/`，与 `media-output/` 对称；`lifecycle.ts` 仅加一处调用（严控新增 ≤ 60 行） | **模块边界**：ID → 存储路径/宽高的数据库查询放进 `job-engine/inputs.ts`（提交与派发共用 `resolveInputFiles`）；`media-input/` **严禁 import db**，只接收 `{ number, storagePath }` 与 limits，`fit.ts` 保持纯函数、`index.ts` 只做文件 IO |
| D2 | 快照 v2 存什么 | 存独立类型 `QueuedRequest`：`NormalizedRequest` 去掉 `inputImages`，加上按发送顺序排好的 `inputs` 引用（`source`、`id`、`number`、`role` 均为严格枚举白名单）。`prompt` 即拼好的发送 prompt，比例跟随结果也写在里面；`roleNote` 不进快照 | B5 已在提交时拼好 prompt，`roleNote` 在派发阶段用不到。`parseRequestSnapshot` 改为**纯函数 + 版本分派表**（v1/v2，Branch 2 追加 v3），不夹带任何 IO 或业务策略 |
| D3 | 版本 1 快照里带 `referenceImages` 的任务 | 仅在 `dispatch-request.ts` 派发阶段拒绝：直接失败、不重试、不调服务商，错误码 `INVALID_REQUEST`（带安全原因说明旧参考图格式不再支持）。不带图的 v1 任务照常执行 | **绝不能把 D3 放进 `parseRequestSnapshot`**：`lifecycle.ts:1078` 的 `persistProviderImages` 在同步/异步已付费出图后仍会调 `parseRequestSnapshot` 读取 `count`，若解析层直接抛错会把已出图的付费任务误打成 `INTERNAL_ERROR` |
| D4 | 内部声明的查询口 | 把 `media-output/remote-url.ts` 里的 `MODEL_SPECS_BY_PROVIDER` 和 `modelSpec` 移到 `providers/model-spec-index.ts`，导出 `getModelSpec(provider, model)` | `defineProviderModelSpecs` 启动一致性检查覆盖**三者**：`image-to-image` ⇔ `imageInput` ⇔ `imageInputLimits`，缺一不可 |
| D5 | 宽高、方向与 EXIF/XMP/IPTC 隐私策略 | 上传时用 `sharp` 按 EXIF 方向读取摆正后的宽高并写入 `uploads.width`/`height`（`NOT NULL`）；worker 派发时，**凡带任意 EXIF/XMP/IPTC 元数据（含 `orientation > 1` 或任意 EXIF/GPS 标签，不限 JPEG/WebP 格式）或超出模型限制的图片，统一经 sharp 摆正重编码以清理隐私元数据**；不带 EXIF/XMP/IPTC 且未超限的图原样发送 | 既保证手机竖图宽高、比例跟随和 `image-edit` E2 坐标基准三方一致，又避免将用户 GPS/设备信息泄漏给第三方服务商。`sharp` 流水线固定 `sharp.cache(false)`、保留 `limitInputPixels`、`rotate()` 先于 `resize()` |
| D6 | 已生成的图没有宽高 | `images.width`/`height` 允许为空。提交时若主图宽/高为空，在 `validate` **之前**异步预读一次文件获取宽高，仅用于比例跟随计算，不回写 DB | 把异步 IO 放在 `validate` 之前，避免在 `validate` 与 `admitGenerationWithJobs` 之间引入竞态窗口（同时在 admit 事务内二次复检每张输入图可用性与项目归属） |
| D7 | "被引用的文件"集中到一处 | 孤儿清理的被引用集合收拢为 `db/queries` 里的单个函数，统一返回 `images`、`videos`、`uploads` 三张表的路径 | 消除 `storage/cleanup.ts` 漏表误删的散弹式修改 |
| D8 | 上传图的三条删除路径 | ① 没用过且超过 24h：先执行单条原子 SQL `DELETE FROM uploads WHERE id = ? AND NOT EXISTS (SELECT 1 FROM generation_inputs WHERE upload_id = ?)`，行删成功后再删文件；② 用过且过保留期：保留行、置空 `storage_path`、写 `removed_at` 与 `removal_reason = 'retention_expired'`，再删文件；③ 删项目：事务内删行，提交后删文件 | `uploads.removal_reason` 加 CHECK 约束 `IN ('retention_expired', 'storage_missing')`。未用图硬删用单条条件 DELETE，与提交事务内复检 + 外键兜底共同消除并发竞态 |
| D9 | 用过的上传图什么时候算过期 | 保留期 > 0 时，判定 SQL 为：存在关联行，且所有关联的 `generations.created_at < cutoff`，同时不包含任何进行中（`status IN ('pending', 'running')`）的生成；更新时复核没有新引用；收藏规则不适用于上传图 | 保护被多轮生成复用或仍在排队中的上传图，不被按上传时间误删 |
| D10 | sharp 打包与验证口径 | `package.json` 正式锁定 `sharp@0.34.5`；`next.config.mjs` `serverExternalPackages` 加 `'sharp'`；`prepare-desktop-runtime.mjs` 为目标架构准备同架构 `@img/sharp-darwin-*` 与 `@img/sharp-libvips-darwin-*`（在临时目录安装，严禁改写仓库 `package-lock.json`，x64 runtime 中移除宿主机 arm64 二进制）。**验证顺序**：先推进 Apple Silicon（arm64）真实 `.app` 探针与 Windows x64 CI，Intel（x64）成品包待有 Rosetta 或 Intel 环境后补验 | 仓库仅打 macOS dmg，Windows 走 `.github/workflows/windows-x64.yml`。**回退影响**：若 sharp 闸门失败需退回 `jimp`，会同时打穿 `image-edit`（SVG markup 渲染），必须两分支一起回炉重评 |
| D11 | 上传图读取与远程图固定 | 新增 `GET /api/uploads/:id`（鉴权、Content-Type 与缓存头对齐 `GET /api/images/:id`）；**扩展现有 `POST /api/images/:id/pin`**：空 body 或 JSON 时由服务端主动下载远程图并 `promoteRemoteImageToManaged`（不写 `favorites`），失败再由客户端以 `application/octet-stream` 走现有浏览器补传路径（同样不写 `favorites`） | 解决现有 `addFavorite` 强绑定写收藏、旧 `pin` 只收浏览器补传的接口缺口；保留原图片 ID 且绝不改变收藏状态 |
| D12 | 错误通道与编号透传 | 统一错误类为 `FieldValidationError(message, details: { inputNumber?, annotationNumber?, field?, reason? })`（继承 `ValidationError`，Branch 1/2 共用）；新增 `UnsupportedMediaTypeError`（HTTP 415，错误码 `UNSUPPORTED_MEDIA_TYPE`）；`error-handler.ts` 保留 `requestId` 下的 `safeMessage` 脱敏，结构化机器可读信息全部放进 `details`；`job-error.ts` 在序列化与反序列化两端显式白名单透传正整数 `inputNumber` | 对齐 `src/app/api/error-handler.ts:275` 既有脱敏设计，避免客户端依赖被脱敏掉的动态 `message`；同时补齐上传 413/415 映射，不再被 `StorageError` 误映成 422 |
| D13 | base64 膨胀与缩放预算 | 精确 base64 字节长度按 `4 * Math.ceil(bytes / 3)` 计算（data URL 额外计入前缀长度，约 23 字节），统一与 `imageInputLimits` 比较；超限时按 §2.2.3 算法最多缩放 3 次，仍超报 `INPUT_IMAGE_INVALID` | 修正粗算 `ceil(4*n/3)` 少算 1–2 字节的问题，确保严格不超各家上游上限 |
| D14 | 模型输入上限核实与准入 | **Seedream**：4.0 / 4.5 / 5.0 Lite 上限 **14 张**，**5.0 Pro / 5.0 Flash 按方舟 Ark 官方文档上限 10 张保留**（不下线）；单图按应用保守预算 10 MiB，并校验 Ark 像素/极端比例约束（比例 1/16–16、宽高 > 14px、≤ 36M 像素）。**Google**：Nano Banana 2.1 / 3.1 Flash / 3 Pro 上限 **14 张**；**Nano Banana 2 Lite** 在核实官方上限前暂缓（不声明 `image-to-image`） | 避免无故下线已有 Seedream 主力模型，同时守住 B4"未核实上限不盲目开放"的底线 |

### 2.2.3 关键算法、模板与并发规格（给 Codex 的无歧义契约）

1. **并发信号量、租约顺序与详情 GET 边界**：
   - **作用范围（F1）**：名额限制与"详情 GET 不派发"只作用于**快照里 `inputs` 非空的任务**（v2 带输入图，以及 Branch 2 的 v3）。判定方法：在 `tryAcquire` 之前，用纯函数 `parseRequestSnapshot` 读 `job.requestSnapshot`。文生图、视频和不带输入图的任务保持现状：不占名额，详情 GET 仍可触发派发（确保 `sync-generation` 等 `JOB_WORKER_ENABLED=false` 回归测试零破坏）。图生图的集成测试使用 `runWorkerOnce()` 驱动派发。
   - **非阻塞获取（F2）**：信号量挂在 `globalThis`（进程级单例，防止 Next 多 route bundle 各自计数），默认并发 `N = 4`（支持环境变量配置如 `MEDIA_INPUT_MAX_CONCURRENCY`）。acquire 一律使用**非阻塞的 `tryAcquire`**——拿不到名额就立即返回 `'skipped'`：任务保持 `queued`，不占租约，不消耗重试次数，等下一个 worker tick 再试（避免阻塞同一 tick 内其他任务的轮询、取消和清理）。
   - 顺序固定：对 `inputs` 非空的任务，**先 `tryAcquire` 信号量 → 再 `tryClaimQueuedJobForDispatch` 占 5 分钟租约**；若占租约失败立刻在 `finally` 释放名额。
   - 名额**一直持有到 `provider.submit` 返回**（无论成功、返回失败对象还是抛异常，均在 `finally` 释放）。
   - `dispatch-request.ts` 准备阶段设硬超时（默认 `120_000 ms`，远小于 5 分钟租约）；超时归为 `transient`，走 `scheduleRetryOrFinish('submit')`，**绝不触发 `PROVIDER_OUTCOME_UNKNOWN`**。
   - `dispatch-request.ts` 调用**绝不能放进 `provider.submit` 的 outcome-unknown `try` 块里**，必须在调用 `provider.submit` 之前先完成错误映射；调用 `provider.submit` 前最后一步仍是 `isCurrentDispatchLease` 检查取消。
   - `dispatch-request.ts` 返回统一判别联合（Branch 1 定死，Branch 2 仅追加 `'annotation_invalid'`）：
     ```ts
     type DispatchRequestResult =
       | { ok: true; request: NormalizedRequest }
       | { ok: false; kind: 'unavailable' | 'invalid' | 'transient' | 'unsupported'; inputNumber?: number };
     ```
   - **详情 GET 边界**：`orchestrator.ts` 中 `getGeneration` 触发的 `advance` 对快照里 `inputs` 非空的任务**不再推进 `queued → dispatch`**（派发统一由后台 worker 执行；`polling` 与 `storing` 照常可由详情推进）；无输入图任务保持现状。

2. **Next 15.5.20 中间件 10 MiB 请求体截断修复（Stage 1b 必做）**：
   - 现状：`src/middleware.ts:31` 匹配 `/api/:path*`，Next 15.5.20 在启用 middleware 时默认对请求体施加 10 MiB 缓冲上限（`middlewareClientMaxBodySize`），超限会向路由 handler 发送截断后的 EOF，导致 10–25 MiB 合法上传失败或被误判为截断但合法的小图。
   - 方案：在 `next.config.mjs` 中配置 `experimental.middlewareClientMaxBodySize: '30mb'`（大于 25 MiB 上限，留出安全余量），确保 10–25 MiB 上传完整到达 `/api/uploads`，同时超 25 MiB 由服务端流式计数器准确拦住并返回 **413**，且不把中途截断的流当成功落盘（若客户端声明了 `Content-Length` 且实际读到字节少于声明值，或 sharp 完整校验发现截断，则拒绝并清理临时文件）。

3. **角色说明模板（`src/lib/prompt/role-note.ts`）与 `composeSentPrompt` 签名**：
   - 输入为已按发送顺序排好的 `readonly { number: number; role: 'main' | 'reference' }[]`，不依赖 job-engine 内部类型。
   - 五种场景精确模板（编号按发送顺序排列，多张参考图用中文顿号 `、` 连接）：
     - 仅有主图（1 张）：`第 1 张图是图${main.number}，是要修改的主图。`
     - 主图 + 1 张参考图：`第 1 张图是图${main.number}，是要修改的主图；第 2 张图是图${ref.number}，是参考图。`
     - 主图 + 多张参考图（如共 k 张）：`第 1 张图是图${main.number}，是要修改的主图；第 2–${k} 张图依次是图${refs.map(r => r.number).join('、图')}，是参考图。`
     - 无主图、仅 1 张参考图：`第 1 张图是图${ref.number}，是参考图。`
     - 无主图、多张参考图（共 k 张）：`第 1–${k} 张图依次是图${refs.map(r => r.number).join('、图')}，是参考图。`
   - `src/lib/prompt/process.ts` 导出纯函数 `composeSentPrompt({ main, roleNote?, annotationNote? })`：按 `roleNote` → `main`（原样不改写）→ `annotationNote` 顺序，过滤空串/undefined 后用 `\n\n` 连接；保留原 `process(prompt)` 供文生图调用不变。

4. **比例跟随主图与图生图张数上限**：
   - 比例匹配：仅当有主图且请求未传 `width`/`height`/`aspectRatio`，且目标模型 `supportedAspectRatios` 非空时计算；取使 `|Math.log(w / h) - Math.log(rw / rh)|` 最小的候选项，平局按 `supportedAspectRatios` 声明顺序取前者。若模型 `supportedAspectRatios` 为空，保持 `aspectRatio` 为 `undefined`。
   - 图生图张数上限：单目标允许的 `count` 上限 = `Math.min(capabilities.maxCount, capabilities.imageInput?.maxCount ?? capabilities.maxCount)`（`validator.ts:101` 需同步修改）。

5. **`media-input/fit.ts` 缩放策略与 `errno` 分类**：
   - **是否需要处理**：满足任一条件即走 sharp 流水线——① 含任意 EXIF/XMP/IPTC 元数据（`metadata.exif`、`metadata.xmp`、`metadata.iptc` 任一存在或 `metadata.orientation > 1`）；② 格式不在 `limits.formats`；③ `max(width, height) > limits.maxEdge`；④ base64 编码后大小超单张预算 `min(maxBytes, Math.floor(maxTotalBytes / inputCount))`（`inputCount` 为输入图张数）；⑤ 像素/比例预检需要处理（注：极端比例无法靠等比缩放修复，若违反服务商硬约束直接报 `INPUT_IMAGE_INVALID`）。
   - **原样发送时的完整性校验**：不走重编码时也需校验像素可正常解码（或轻量解码校验），避免文件头合法但尾部截断的坏图漏发给服务商（对齐 04 DIS-6）。动画 WebP 仅取首帧或按格式限制转静态 PNG。
   - **最多缩 3 次**：第 1 次按 `Math.min(limits.maxEdge ? limits.maxEdge / maxDim : 1, Math.sqrt(budgetBytes / currentB64Bytes) * 0.9, 1)` 一步缩放到位（先 `rotate()` 再 `resize()`，自动清除 EXIF）；若输出 base64 仍超预算，第 2、3 次依次按 `0.75` 缩小边长（不小于最小保护边长如 `64px`；JPEG/WebP 且目标支持时可配合合理质量档），第 3 次仍超预算则报 `INPUT_IMAGE_INVALID`。
   - **`errno` 分类**：
     - `ENOENT`、`ENOTDIR` → `unavailable`（`INPUT_IMAGE_UNAVAILABLE`，不重试）
     - `EMFILE`、`ENFILE`、`EBUSY`、`EAGAIN`、`EIO` → `transient`（`scheduleRetryOrFinish('submit')`）
     - 其余文件系统错误、sharp 解码失败、像素炸弹（超过 `limitInputPixels`）、缩 3 次仍超限 → `invalid`（`INPUT_IMAGE_INVALID`，不重试）

6. **请求体边界与跨分支防护**：
   - `mode` 省略默认 `'text-to-image'`；文生图和 `text-to-video`（含 `/api/video-generations`）带非空 `inputs` 一律 400（空数组/undefined 允许）；图生图 `inputs` 缺失、null 或为空数组一律 400。
   - `roleNote` 仅接受 `boolean | undefined`，传非布尔值一律 400；前端契约要求始终显式发送 `roleNote`（因幂等哈希针对原始 payload，省略与 `true` 哈希不同）。
   - 请求中出现 `referenceImages`（即使为空数组）一律 400，`details: { field: 'referenceImages', reason: 'deprecated_use_inputs' }`。
   - **Branch 1 显式拒绝非空 `annotations`**：若请求带 `annotations` 且非空（或结构非法），一律 400，`details: { field: 'annotations', reason: 'annotations_not_supported_yet' }`，防止前端提前发送标注被静默丢弃照样计费。

## 2.3 分阶段实施

都在 improve-1 内。Stage 1 覆盖 B4 第一批四家服务商（Seedream、OpenAI 直连、OpenRouter、Google 直连），按 **1a → 1b → 1c-1 → 1c-2 → 1d → 1e** 六步按顺序推进，每步可独立审核与合并。**1a 是硬闸门**。

### Stage 1a：引入 sharp，验证打包（闸门）

- **目标**：确认 `sharp@0.34.5` 在开发环境、Windows x64 CI 和 macOS arm64 真实 `.app` 成品中均可用（x64 成品待有 Rosetta/Intel 环境补验）
- **改动**：
  - `package.json`、`package-lock.json`：`dependencies` 正式加入 `sharp@0.34.5`；确认 lockfile 包含 darwin-arm64、darwin-x64、win32-x64 的 `@img` 可选包
  - `next.config.mjs`：`serverExternalPackages` 加 `'sharp'`
  - `scripts/prepare-desktop-runtime.mjs`：按 D10 为每个目标架构放入完整同架构 `@img/sharp-darwin-*` 与 `@img/sharp-libvips-darwin-*`（临时目录拉取、不污染 lockfile、移除非目标架构二进制）
  - `scripts/smoke-desktop-runtime.mjs`：增加真实元数据读取、摆正、缩放、转 PNG 检查；同时提供针对**真实 `.app` 成品**（使用 `.app` 自带同架构 Electron 可执行文件 + `Contents/Resources/app-runtime/runtime-modules`，不创建临时 `node_modules` symlink）的探针检查（PKG-5）
  - 新增最小真实 sharp 单元测试（JPEG metadata / rotate / resize / PNG 回读），让 Windows x64 CI 实际执行到 sharp
- **完成定义**：
  - 本机（arm64）`npm run build` standalone 与 `npm run desktop:package:mac:arm64` 真实 `.app` 探针（PKG-1、PKG-3、PKG-5）全部通过
  - Windows x64 CI 通过且跑通真实 sharp 单元测试（PKG-2）
  - Intel x64 成品包（PKG-4）记录为待有 Rosetta/Intel 环境补验（不阻塞 arm64 与后续开发，但发布双架构前必过）
  - 若任一已验证平台失败：停下并报告老板，**两分支（图生图 + image-edit）一起回炉评估替代方案**

### Stage 1b：上传图存储、接口、远程图固定与 DB v7

- **目标**：图能完整上传（含 10–25 MiB）、能读取、不会被误删；未收藏远程图可独立固定到本地；删项目不再被上传图卡住
- **改动**：
  - `next.config.mjs`：配置 `experimental.middlewareClientMaxBodySize: '30mb'`（修复 Next 15.5.20 中间件 10 MiB 截断）
  - `src/lib/errors.ts`、`src/app/api/error-handler.ts`：新增 `UnsupportedMediaTypeError`（415）与 `FieldValidationError`（400 + 结构化 `details`）
  - `src/lib/db/`：`schema.ts` 新增 `uploads`（`id` UUID、`width`/`height` NOT NULL、`removal_reason` CHECK）、`generation_inputs`、`generation_jobs.sent_prompt`；`schema-manifest.json` 升到版本 7；`scripts/migrate-db.mjs` 加 6 → 7 迁移并同步新库建表（确保不重复 `ALTER`）；`tests/helpers/db-schema.ts` 与 `src/lib/db/index.ts` 同步导出；新增 `db/queries/uploads.ts`、`db/queries/generation-inputs.ts`
  - `src/lib/storage/`：`index.ts` 新增 `storeUploadedImage`（复核长度与截断、按 D5 用 sharp 读摆正宽高、显式映射 413/415、落盘后异常补偿删文件）；`cleanup.ts` 按 D7 收拢被引用集合，按 D8/D9 实现 24h 未使用清理（单条条件 DELETE）与已使用保留期清理
  - `src/app/api/`：新增 `uploads/route.ts`（POST）、`uploads/[id]/route.ts`（GET）；扩展 `images/[id]/pin/route.ts` 支持空 body/JSON 触发服务端主动下载固定（不写收藏），同时保留 `application/octet-stream` 浏览器补传
  - `src/lib/library/`：新增 `uploads.ts`；拆分 `favorites.ts` 中的服务端下载+提升逻辑供 `pin` 复用（绝不插 `favorites`）；`projects.ts` 的 `deleteProject` 事务内删上传图行、提交后删文件
  - `src/lib/web-client/api-client.ts`：补充/对齐非收藏远程图 pin 调用能力（保持现有收藏流程回归不变）
- **完成定义**：
  - 真实 Next HTTP 上传 12 MiB 图片成功、超过 25 MiB 返回 413、HEIC/伪造头/空 body/截断流正确拒绝且不留脏行或孤儿文件
  - 未收藏远程图经服务端下载与浏览器补传两条路径固定后均保留原 ID 且未新增收藏
  - 未用上传图 1h 不被孤儿清理误删、24h 后硬删；空项目含上传图可正常删除
  - 空库新建与 v6 → v7 迁移启动检查均通过

### Stage 1c-1：能力声明底层与 `media-input` 纯模块（对外行为零变化）

- **目标**：把 providers 内部声明基础设施和 `media-input` 纯处理模块先独立合入，减小 1c-2 审查面
- **改动**：
  - `src/lib/providers/`：`types.ts` 新增 `ImageInputCapability`、`ImageInputLimits`、`InputImage`；`model-spec.ts` 加 `imageInputLimits`，`defineProviderModelSpecs` 加三者一致性检查（`image-to-image ⇔ imageInput ⇔ imageInputLimits`）；新增 `model-spec-index.ts`（`getModelSpec`）；新增 `protocols/input-images.ts`（data URL 与纯 base64 转换）
  - `src/lib/media-output/remote-url.ts`：改用 `getModelSpec`，删局部清单
  - `src/lib/media-input/`（严禁 import db）：
    - `fit.ts`：纯处理规则（摆正、清 EXIF、格式转换、精确 base64 预算、最多缩 3 次、保留 `limitInputPixels`、`sharp.cache(false)`）
    - `index.ts`：`prepareInputImages`（逐张读文件 + `errno` 分类 + 调用 `fit.ts`，返回处理后字节与最终宽高）
    - `semaphore.ts`：`globalThis` 进程级单例信号量（默认并发 4，可配置）
  - `src/lib/prompt/`：新增 `role-note.ts`；`process.ts` 导出 `composeSentPrompt`（原 `process` 保持不变）
- **完成定义**：
  - 对外 API 行为零变化；`media-input`、三者一致性检查、`getModelSpec`、`composeSentPrompt` 与 `role-note` 单元测试全绿

### Stage 1c-2：提交与派发全链路打通（先接 Seedream）

- **目标**：图生图从提交到派发、存图、详情全链路走通；旧任务安全兼容
- **改动**：
  - `src/lib/job-engine/`：
    - `types.ts`：`GenerationInput`、`SubmitGenerationParams`（`inputs`/`roleNote` 替换 `referenceImages`）、`GenerationView.inputs`（含可空墓碑字段）、`JobView.sentPrompt`、`JobView.error.inputNumber`
    - `inputs.ts`（新）：输入图预读（D6）、提交校验、发送顺序、对数比比例跟随、ID → 路径解析（`resolveInputFiles`，提交与派发共用）
    - `validator.ts`：删 `referenceImages`；调用 `inputs.ts`；图生图张数取 `min(maxCount, imageInput.maxCount ?? maxCount)`；显式 400 拒绝 `referenceImages` 与非空 `annotations`
    - `orchestrator.ts`：保持幂等重放先于文件预读；按各目标模型拼 `sentPrompt` 与跟随比例；事务内复检输入可用性与项目归属（FK 违反映射 400 + `inputNumber`）；详情 `getGeneration` 对快照 `inputs` 非空的任务不再触发 `queued → dispatch`（无输入图任务保持现状）；详情视图组装 `inputs` 与 `sentPrompt`
    - `request-snapshot.ts`：改为纯函数 + 版本分派表（v1/v2），返回独立 `QueuedRequest` 类型
    - `dispatch-request.ts`（新）：返回 §2.2.3 判别联合；检查 D3（v1 带 `referenceImages` → `unsupported`）、模型声明仍存在、`resolveInputFiles` + `prepareInputImages`（硬超时 120s）
    - `lifecycle.ts`：`dispatchQueuedJob` 先用纯函数 `parseRequestSnapshot` 判定 `inputs` 是否非空；非空任务先非阻塞 `tryAcquire` 信号量（拿不到返回 `'skipped'` 保持 `queued`）→ 占租约 → 调 `dispatch-request.ts`（在 `provider.submit` try 块之外）→ 租约检查 → `provider.submit` → `finally` 释放名额；无输入图任务保持现状（严控新增 ≤ 60 行）
    - `job-error.ts`：登记 `INPUT_IMAGE_UNAVAILABLE`、`INPUT_IMAGE_INVALID`，白名单透传 `inputNumber`
  - `src/lib/db/queries/generations.ts`：`admitGenerationWithJobs` 仅在 `created` 路径写 `generation_inputs`，同步更新 `CreateGenerationJobParams` 与 `jobInsertValues` 写入 `sent_prompt`
  - `src/lib/providers/`：`capabilities/doubao.ts` 声明 4.0/4.5/5.0 Lite（14 张）与 5.0 Pro/5.0 Flash（10 张）的 `imageInput` 和 `imageInputLimits`；`adapters/doubao.ts` 改读 `inputImages`；删除 `NormalizedRequest.referenceImages`
  - `src/lib/web-client/types.ts`：删 `referenceImages`，补新字段；`GenerationSummary` 用 `Omit` 排除 `inputs`/`annotations`
- **完成定义**：
  - 上传图 + Seedream 端到端通过；带 EXIF 图自动摆正去元数据；超限图缩小后再发
  - 派发前图被删/损坏/超时/模型声明消失均不调服务商、不触发 `PROVIDER_OUTCOME_UNKNOWN`
  - v1 已付费任务回收正常、v1 带 `referenceImages` 派发拒绝不计费；文生图与视频生成全量回归绿

### Stage 1d：接入 OpenAI 直连、OpenRouter、Google 直连

- **目标**：B4 第一批另三家支持图生图；已核实的 6 个 GPT 模型挂上 `regionControl: 'markup'`
- **改动**：
  - `capabilities/openai.ts`：4 款 GPT 2.5/2.6 声明 `imageInput`（`maxImages: 16`、`regionControl: 'markup'`）与 `imageInputLimits`
  - `capabilities/openrouter.ts`：按 2026-12-06 核实的公开 endpoint discovery 为 12 款模型声明 `imageInput`（GPT 四款 16、Nano Banana 2.1 为 14、Grok 5、Qwen 两款/FLUX/Muse 各 10、MAI 两款 5）与 `imageInputLimits`（FLUX 附像素/短边约束）；`regionControl: 'markup'` 仅挂在 OpenRouter GPT 2.6 两款上
  - `capabilities/google.ts`：Nano Banana 2.1 / 3.1 Flash / 3 Pro 声明 `imageInput`（14 张）与 `imageInputLimits`（`maxTotalBytes` 在 20MB 请求上限中显式扣除编码后 prompt 与 JSON 开销，注释说明）；**Nano Banana 2 Lite 暂缓**
  - `adapters/openai.ts`：有输入图时调 `POST /v1/images/edits`，JSON 传 `images: [{ image_url: dataUrl }]`
  - `adapters/openrouter.ts`：传 `input_references: [{ type: 'image_url', image_url: { url: dataUrl } }]`
  - `adapters/google.ts`、`protocols/gemini-content.ts`：图片以 `inlineData: { mimeType, data }` 放在 text part 之前（保持 ZenMux 既有单 text part 调用兼容）
- **完成定义**：
  - 三家 adapter 单测 + MSW 集成测试验证精确请求形态、顺序与文生图回归；6 模型 `regionControl` 矩阵通过
  - 经老板单独授权后执行 PRV-9 真实请求并记录（不进 CI）

### Stage 1e：项目导出与文档收尾

- **目标**：项目导出完整追溯输入图与发送 prompt；既有模块文档与代码完全对齐
- **改动**：
  - `src/lib/project-export/index.ts`：
    - manifest 中每个生成加 `inputs`、每个任务加 `sentPrompt`
    - 上传图复制到 `inputs/` 目录，跨 generation 复用同一输入图按 ID 去重只打包一份
    - 作为输入的已生成图若已在本次导出包中，直接引用其包内路径；若原图文件在磁盘现存但所属源生成未入包（如源生成仍在运行），复制一份进 `inputs/` 并在 manifest 指向该路径，绝不产出悬空路径；若输入图已删或磁盘文件缺失，manifest 标为不可用且 `file: null`
  - 按 §2.5.4 完成所有既有文档同步检查
- **完成定义**：EXP-1 覆盖上述全部导出分支；`npm run test:release`、arm64 真实 `.app` 探针与 Windows x64 CI 全部通过

### Stage 2：其余服务商（B4 后续批次）

- xAI、ZenMux、Qwen/Wan、fal、SiliconFlow 按家独立交付，不影响 Branch 1 或 Branch 2 验收。

## 2.4 按目录的改动面

| 目录 | 新增 | 修改 | 删除 | Stage |
|---|---|---|---|---|
| 根目录与 `scripts/` | — | `package.json`、`next.config.mjs`、`prepare-desktop-runtime.mjs`、`smoke-desktop-runtime.mjs`、`migrate-db.mjs` | — | 1a、1b |
| `src/lib/errors.ts` | `UnsupportedMediaTypeError`、`FieldValidationError` | — | — | 1b |
| `src/lib/db/` | `queries/uploads.ts`、`queries/generation-inputs.ts` | `schema.ts`、`schema-manifest.json`、`index.ts`、`queries/generations.ts` | — | 1b、1c-2 |
| `src/lib/storage/` | — | `index.ts`、`cleanup.ts` | — | 1b |
| `src/app/api/` | `uploads/route.ts`、`uploads/[id]/route.ts` | `error-handler.ts`、`images/[id]/pin/route.ts` | — | 1b、1c-2 |
| `src/lib/library/` | `uploads.ts` | `favorites.ts`、`projects.ts` | — | 1b |
| `src/lib/job-engine/` | `inputs.ts`、`dispatch-request.ts` | `types.ts`、`validator.ts`、`orchestrator.ts`、`request-snapshot.ts`、`lifecycle.ts`、`job-error.ts` | `referenceImages` 相关代码 | 1c-2 |
| `src/lib/prompt/` | `role-note.ts` | `process.ts` | — | 1c-1 |
| `src/lib/media-input/` | `index.ts`、`fit.ts`、`semaphore.ts` | — | — | 1c-1 |
| `src/lib/media-output/` | — | `remote-url.ts` | 局部声明清单 | 1c-1 |
| `src/lib/providers/` | `model-spec-index.ts`、`protocols/input-images.ts` | `types.ts`、`model-spec.ts`、`capabilities/{doubao,openai,openrouter,google}.ts`、`adapters/{doubao,openai,openrouter,google}.ts`、`protocols/gemini-content.ts` | `referenceImages` | 1c-1、1c-2、1d |
| `src/lib/web-client/` | — | `types.ts`、`api-client.ts` | `referenceImages` | 1b、1c-2 |
| `src/lib/project-export/` | — | `index.ts` | — | 1e |
| `tests/` | `contract/uploads-api.contract.test.ts`、`integration/image-to-image.integration.test.ts` 等（见 04） | `helpers/db-schema.ts`、`factories.ts` | — | 1b、1c-2、1d、1e |

## 2.5 接口、协议、迁移与兼容

### 2.5.1 HTTP 接口

| 接口 | 变化 |
|---|---|
| `POST /api/uploads?projectId=…` | 新增。请求体 `application/octet-stream`（`next.config.mjs` 放开 middleware 上限至 30mb），返回 201 和 `{ id, url, width, height, contentType, sizeBytes }`（`id` 为 UUID，`width`/`height` 为摆正后尺寸）。缺 `projectId` → 400；项目不存在 → 404；超 25 MiB → 413；非 PNG/JPEG/WebP、非 `octet-stream`、空 body 或截断坏图 → 415/400 |
| `GET /api/uploads/:id` | 新增，见 D11。鉴权由 `middleware.ts` 保护；已删除返回 410（对齐 `/api/images/:id`） |
| `POST /api/images/:id/pin` | 扩展：空 body / JSON 触发服务端主动下载并固定为 `managed`（固定成功返回 **204**，已固定过幂等返回 **200**，下载失败沿用 `StorageError` 及 `details.category`，使 `web-client/api-client.ts` 现有 `BROWSER_RELAY_STORAGE_CATEGORIES` 回退逻辑可直接复用）；`application/octet-stream` 走现有浏览器补传（204）。两条路径均绝不写 `favorites` |
| `POST /api/generations` | 新增 `inputs`、`roleNote`。带 `referenceImages` 或非空 `annotations` 一律 400 并通过 `details.field` / `details.reason` 返回结构化原因；与单张输入图有关的 400 带 `details.inputNumber`（整单/总量错误不伪造编号） |
| `GET /api/generations/:id` | `inputs[]` 每项类型 `{ number, role, source, id: string \| null, url: string \| null, width: number \| null, height: number \| null, removed: boolean }`，其中 `removed` 判定：`generated` 为 `image_id IS NULL OR removed_at IS NOT NULL OR storage_path IS NULL`，`uploaded` 为 `upload_id IS NULL OR removed_at IS NOT NULL`。`jobs[].sentPrompt`；`jobs[].error.inputNumber`。本接口对快照 `inputs` 非空的任务不再触发 `queued → dispatch`（文生图/视频等无输入图任务保持现状） |
| `GET /api/providers` | 每个支持图生图的模型 `capabilities` 包含 `imageInput`，不包含内部 `imageInputLimits` |

幂等：现有原始 payload 哈希（`job-engine/idempotency.ts`）自动覆盖 `inputs`、`roleNote`，不可先规范化再替代原始哈希。

### 2.5.2 数据库：版本 6 → 7

只新增表和列，不重建已有的表：

| 对象 | 内容 |
|---|---|
| `uploads` | `id`（TEXT PK，UUID）、`project_id`（FK → `projects.id`，不级联，由 `deleteProject` 显式清理）、`storage_path`、`content_type`、`width`（INTEGER NOT NULL）、`height`（INTEGER NOT NULL）、`size_bytes`、`created_at`、`removed_at`、`removal_reason`。CHECK 约束：未删时 `storage_path IS NOT NULL AND removed_at IS NULL AND removal_reason IS NULL`；已删时 `storage_path IS NULL AND removed_at IS NOT NULL AND removal_reason IN ('retention_expired', 'storage_missing')`。索引：`project_id`、`created_at` |
| `generation_inputs` | 主键 `(generation_id, number)`。`generation_id` 随 `generations` 级联删除；`role IN ('main', 'reference')`；`source IN ('generated', 'uploaded')`；`image_id`（FK → `images.id` `ON DELETE SET NULL`）、`upload_id`（FK → `uploads.id` `ON DELETE SET NULL`）。CHECK：`source = 'generated'` 时 `upload_id IS NULL`，`source = 'uploaded'` 时 `image_id IS NULL`（**切勿禁止对应外键为 NULL，否则 `ON DELETE SET NULL` 会报错**；插入时应用层保证对应来源非空）。索引：`(image_id, role)`、`upload_id` |
| `generation_jobs.sent_prompt` | 可空文本列（迁移脚本须防重复 `ALTER`） |

### 2.5.3 快照与正在执行的任务

- 升级后新建任务一律写快照版本 2（文生图同样写 v2，无 `inputs`）
- `parseRequestSnapshot` 为纯函数 + 版本表，认 v1 和 v2；v1 带 `referenceImages` 仅在 `dispatch-request.ts` 拒绝（D3），不阻塞 `persistProviderImages` 对已付费异步任务的回收
- 已提交服务商、正在轮询的任务不受影响
- Branch 2（image-edit）将在此基础上为带标注任务追加 v3（不带标注仍写 v2）

### 2.5.4 文档同步清单

| 文档 | 要改的内容 | Stage |
|---|---|---|
| [`db/data-model.md`](../../../db/data-model.md) | `uploads`、`generation_inputs`、`sent_prompt`；快照版本 2 | 1b、1c-2 |
| [`storage/goals-duty.md`](../../../storage/goals-duty.md)、[`storage/dfd-interface.md`](../../../storage/dfd-interface.md) | 上传图存储、413/415 与清理规则 | 1b |
| [`job-engine/goals-duty.md`](../../../job-engine/goals-duty.md)、[`dfd-interface.md`](../../../job-engine/dfd-interface.md)、[`test.md`](../../../job-engine/test.md) | `inputs`、快照 v2、worker 独占派发、信号量与租约顺序、`dispatch-request.ts`、新错误码 | 1c-2 |
| [`providers/data-model.md`](../../../providers/data-model.md)、[`dfd-interface.md`](../../../providers/dfd-interface.md)、[`test.md`](../../../providers/test.md) | `imageInput`、`imageInputLimits`、`inputImages`；删 Kling、智谱过时内容 | 1c-1、1d |
| [`api/constraints.md`](../../../api/constraints.md)、[`api/quickstart.md`](../../../api/quickstart.md) | 上传接口、`pin` 扩展、图生图示例改 `inputs` | 1b、1c-2 |
| [`model-interface-docs/openai/images-api.md`](../../../../../model-interface-docs/openai/images-api.md)、[`openrouter/images-api.md`](../../../../../model-interface-docs/openrouter/images-api.md) | 已于 2026-12-06 按官方文档更新 `edits`、`input_references`、`markup` 与上限，1d 核对接入状态 | 1d |

## 2.6 风险与回滚

| 风险 | 影响 | 缓解 | 回滚 |
|---|---|---|---|
| sharp 在桌面包或 CI 跑不起来 | 上传读宽高、输入图处理及 Branch 2 markup 渲染全部受阻 | 1a 作为硬闸门先验证（真实 `.app` 探针 + Windows CI） | **两分支一起回炉评估**（`jimp` 无法支撑 SVG markup 渲染） |
| Next middleware 截断 >10 MiB 上传 | 10–25 MiB 合法图片上传失败或静默截断 | `next.config.mjs` 配 `middlewareClientMaxBodySize: '30mb'` + 真实 HTTP 12 MiB/26 MiB 测试 | 回退配置即恢复原上限 |
| 慢上游与大图并发撑爆内存或耗光租约 | 内存暴涨或误判 `PROVIDER_OUTCOME_UNKNOWN` | 先拿 `globalThis` 信号量（N=4）再占租约、持有到 submit 返回、准备硬超时 120s、详情 GET 不派发 | 调整并发上限 N 或超时阈值 |
| 上传图被清理误删或提交竞态 | 排队任务失败或提交 500 | D7 收拢被引用集合；D8 单条条件 DELETE；D6 预读在 validate 前 + admit 事务二次复检 + FK 映 400 | 清理支持 `dryRun` |
| 发送 prompt 超个别服务商长度上限 | 派发时被服务商 400 拒绝 | 记为已知风险，不额外加截断规则（X10） | 用户缩短主 prompt 或评论 |
| 数据库迁移 v6 → v7 | 旧版应用打不开新库 | 仅追加表/列；迁移前自动备份 | 恢复备份并装回旧版本 |

## 2.7 与 00 的对齐检查

| 00 原说法 | 定稿口径（已同步回填 00） | 说明 |
|---|---|---|
| B1：宽高"读文件头，不用图片库" | D5 改用 sharp 按 EXIF 摆正，且派发时带 EXIF 图统一摆正重编码清隐私元数据 | 统一画布、上传、派发坐标系并防 GPS 泄漏 |
| B2：验证"Windows 和 macOS" | D10 先验 Apple Silicon arm64 真实 `.app` + Windows x64 CI，x64 成品待环境补验；失败需两分支回炉 | 对齐仓库实际打包与 `image-edit` 依赖 |
| B3：快照存 `inputs` 和 `roleNote` | D2 不存 `roleNote`；D3 限派发阶段拒绝 v1 `referenceImages` | 保持解析纯函数并保护已付费任务回收 |
| B5：2 个准备名额、准备完释放 | `globalThis` 单例 N=4，先拿名额再占租约，持有到 `provider.submit` 返回，详情 GET 不派发 | 消除内存尖峰与租约误判 `PROVIDER_OUTCOME_UNKNOWN` |
| B4：Stage 1 四家与上限 | Seedream 5.0 Pro/Flash 按 10 张保留；Google Lite 暂缓 | 核实官方 Ark 文档后的精确口径 |

## 2.8 不在本轮

- 标注数据、标注编译、markup 图层与 `regionControlData` 字段（归 Branch 2 `image-edit`）
- 版本缩略图接口（归 `image-edit` 问题 8，Branch 2 也不提前建 `versions.ts`）
- 自定义尺寸声明、自动拆分、Seedream 多张输出、上传去重、HEIC 转码、派生图缓存、Windows 桌面打包
