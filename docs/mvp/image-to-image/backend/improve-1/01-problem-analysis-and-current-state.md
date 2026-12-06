# 1. 问题基线与当前实施状态

> 状态：✅ 已按三方联合审核与老板拍板定稿（2026-12-06）。
> 时间口径：2026-11-22 规划时，代码基线 `main@d00361f`（2026-12-06 预检复核一致）。本议题还没有改代码。
> 决策来源：[00-discussion](./00-discussion.md)（B1–B6）；产品决策：[product-decisions](../../product-decisions.md)。本文只写现状和问题，方案在 02。

## 1.1 问题陈述

| # | 用户看到的 | 代码里的原因 |
|---|---|---|
| P1 | 后端看起来"支持图生图"，实际用不了 | `referenceImages` 是任意字符串数组，只有 Seedream adapter 读它，原样塞进请求体（`providers/adapters/doubao.ts:114`）。生成接口的 JSON 上限是 512KB（`app/api/request-body.ts:3`），放不下一张正常尺寸的 base64 图；本机地址服务商访问不到；前端从来不发这个字段 |
| P2 | 没有地方放"用户自己的图" | `images.generation_job_id` 非空（`db/schema.ts:118`），图片只能来自生成结果。现有的浏览器上传只服务于"固定远程图"，不读宽高（`storage/index.ts:645`）。存储清理会把没在 `images`/`videos` 表里登记的文件当孤儿删掉（`storage/cleanup.ts:112-195`） |
| P3 | 不知道哪些模型能用图、能放几张、能不能标注 | 模型声明里只有 `modes` 和 `maxCount`（`providers/types.ts:117-132`），没有图片输入的张数、大小、格式和区域控制。所有已接入的模型里只有 Seedream 声明了 `image-to-image`（`capabilities/doubao.ts:44`）；OpenAI adapter 只接文生图端点（`providers/adapters/openai.ts:19`） |
| P4 | 发给模型的图没人按模型的限制处理 | 依赖里没有图片处理库；worker 派发时直接把快照里的请求交给 adapter（`job-engine/lifecycle.ts:1348-1386`），中间没有取图和处理这一步 |
| P5 | 看不出一张结果是用哪些图、哪段 prompt 生成的 | `generations` 只有一列 `prompt`（`db/schema.ts:51`）；请求参数只在任务快照里，任务结束就清空（`lifecycle.ts:492`、`509`、`710`）；详情接口和导出都没有输入信息 |

02 按 P1–P5 逐条回应。

## 1.2 已确认的产品/技术分界

完整结论见 [00-discussion](./00-discussion.md)。B1–B6 合起来，目标链路是：

```text
浏览器 ──octet-stream──► 上传接口 ──► 上传图表 + 文件                         （B1）
生成请求 inputs[{source, id, number, role}] ──► 校验 ──► 提交事务：               （B3）
        generation（prompt 只存主 prompt） + jobs（快照只存图片 ID）
        + generation_inputs（输入关联，"已使用"的依据）                          （B6）
        + 每个任务的 prompt 在提交时拼好                                          （B5）
worker 派发 ──► 按 ID 读文件 ──► 按 imageInputLimits 缩放/转码 ──►（image-edit 画 markup）──► adapter   （B2/B5）
详情 / 导出 ◄── generation_inputs + generation_jobs.sent_prompt                   （B6）
```

不在本轮：标注数据、标注编译、markup 图层的画法、版本缩略图（属于 [image-edit](../../../image-edit/README.md)）。

---

## 1.3 job-engine

### 1.3.1 goals-duty

[`job-engine/goals-duty.md`](../../../job-engine/goals-duty.md) 第 44 行把"按 target 校验与请求裁剪"列为职责，包括图生图的 `referenceImages`。代码里的校验只有两条：每项是非空字符串；图生图至少一张（`job-engine/validator.ts:61-70`）。

**gap**：没有校验图片来源、归属、张数，也不存在"主图/参考图"的概念。文档说的"按 adapter 限制裁剪"在代码里没有对应。

### 1.3.2 architecture

- 提交（orchestrator）：`validate` → `prompt.process` → 每个目标模型建一个任务并写快照 → `admitGenerationWithJobs` 一个事务写入（`orchestrator.ts:146-167`，`db/queries/generations.ts:197`）。
- 执行（lifecycle + worker）：worker 每 5 秒扫一次，最多 16 个任务并行调用 `advance`（`worker.ts:28`、`107`）；派发、轮询、存图都在 `lifecycle.ts`。
- 依赖方向是 job-engine → providers / storage / db，没有反向依赖。

`lifecycle.ts` 有 2080 行，派发、轮询、存图、取消、重试都在这一个文件里。取图和处理如果直接写进 `dispatchQueuedJob`，这个文件会更难读。

### 1.3.3 data-model

| 对象 | 现状 | 锚点 |
|---|---|---|
| 提交参数 | `referenceImages?: string[] \| null`，没有角色、编号、来源 | `job-engine/types.ts:27` |
| 请求快照 | 版本 1，字段白名单包括 `referenceImages`；总共 128KB、单个字符串 32KB、数组长度 64；遇到未知版本直接拒绝 | `request-snapshot.ts:29`、`142-149` |
| 快照的寿命 | 任务结束时置空 | `lifecycle.ts:492`、`509`、`710` |
| 任务错误 | `{ code, message, retryable, diagnostic?, storageDiagnostic? }`，没有字段能指出是第几张图 | `job-engine/types.ts:43-49` |
| 安全错误码 | 白名单式映射，新错误码要在这里登记才能展示 | `job-engine/job-error.ts:7` |

### 1.3.4 dfd-interface

- 提交时：`prompt.process` 现在原样返回（`prompt/process.ts:1`），结果同时写进 `generations.prompt` 和每个任务快照的 `prompt`（`orchestrator.ts:149-157`）。拼接角色说明就会改变这一列的含义（P5）。
- 派发时：先占 5 分钟租约（`POLL_LEASE_MS`，`lifecycle.ts:63`）→ 恢复快照 → 在调用服务商之前再检查一次租约，拦住已经取消的任务 → `provider.submit`（`lifecycle.ts:1335-1386`）。
- 重试：确认请求没发出去（`not_started` / `rejected`）时任务回到队列，下次派发重新恢复快照（`lifecycle.ts:1445-1470`、`819-821`）。所以每次派发重新取图，天然支持重试。

| 文档说 | 代码做 | gap |
|---|---|---|
| `referenceImages` "按 adapter 限制裁剪/翻译"（[`job-engine/dfd-interface.md`](../../../job-engine/dfd-interface.md) 第 205 行） | 原样写进快照，原样交给 adapter | 没有裁剪，也没有任何人知道 adapter 的限制 |
| 快照保存"capability 裁剪后的 NormalizedRequest"（同文第 212 行） | 只按公开声明裁剪尺寸、种子等，图片不处理 | 和 B3"快照只存图片 ID"冲突，文档要改 |

### 1.3.5 use-case

"上传两张图，把其中一张设为主图，写 prompt，生成"这条路径走不通：没有上传入口，没法用 ID 引用图，也没有角色。现在能用的图生图只有一种：直接调 API，传公网可访问的图片 URL，目标选 Seedream。

### 1.3.6 non-functional

- 内存：最多 16 个任务并行，如果每个任务把 14 张大图读进内存再做 base64，峰值内存不可控（B5 已于 2026-12-06 修订为逐张处理 + `globalThis` 进程级名额 N=4，持有到 submit 返回）。
- 时间：图片处理要在 5 分钟租约内完成。正常几秒就够；排队等待的时间也算在租约里。
- 计费安全：调用服务商前最后一次检查租约的逻辑（`lifecycle.ts:1385`）要放在图片处理之后，取消才能在处理期间生效。

### 1.3.7 test

- 已有：`validator.unit.test.ts` 覆盖 `referenceImages` 的字符串规则；`request-snapshot.unit.test.ts` 覆盖版本 1 的边界；`tests/integration/` 下有同步、异步、多模型、幂等四类生成集成测试，可以直接扩展成图生图场景。
- 缺口：派发时取图、图片处理、"图在发送前被删"、快照 v1/v2 共存，这些都没有测试。

---

## 1.4 providers

### 1.4.1 goals-duty

[`providers/goals-duty.md`](../../../providers/goals-duty.md) 把"按厂商协议翻译请求"交给 adapter，这一点和 B5 一致：adapter 决定用 data URL 还是纯 base64。缺的是"告诉 job-engine 自己能收什么图"。

### 1.4.2 architecture

模型声明已经分成公开和内部两部分（`providers/model-spec.ts:15`、`25`）：`capabilities` 进模型目录给前端，`profile`、`imageOutput` 只在后端使用。B4 的 `imageInput`（公开）和 `imageInputLimits`（内部）可以直接沿用这个分法。

内部声明没有共用的查询入口：`media-output/remote-url.ts:3-11`、`22-38` 自己逐个导入 9 家的声明列表，用局部函数 `modelSpec` 查 `imageOutput`（`Record<ProviderId, …>` 类型保证不会漏掉某一家）。worker 要读 `imageInputLimits` 时，如果照这个写法再列一遍，会出现第二份要手动同步的清单。

### 1.4.3 data-model

| 字段 | 现状 | 锚点 |
|---|---|---|
| `NormalizedRequest.referenceImages` | `string[]`，含义是"URL 或 base64，交给 adapter 猜" | `providers/types.ts:36` |
| `ProviderCapabilities` | 没有图片输入的任何字段 | `providers/types.ts:117-132` |
| Seedream | 声明 `['text-to-image', 'image-to-image']`，`maxCount: 1` | `capabilities/doubao.ts:44-47` |

### 1.4.4 dfd-interface

| adapter | 现在怎么处理输入图 | Stage 1 要接（B4） |
|---|---|---|
| doubao | `body.image = req.referenceImages`，原样透传 | 是 |
| openai | 只调用 `/v1/images/generations`，忽略输入图 | 是，要接 `/v1/images/edits` |
| openrouter | 忽略 | 是 |
| google | 忽略 | 是 |
| xai、zenmux、qwen、fal、siliconflow | 忽略 | 后续 Stage |

| 文档说 | 代码做 | gap |
|---|---|---|
| "Doubao 与 Kling 另外声明了参考图图生图能力"（[`providers/data-model.md`](../../../providers/data-model.md) 第 63 行） | Kling 已经没有 adapter | 文档过时 |
| Kling 图生图、多参考图返回失败（[`providers/test.md`](../../../providers/test.md) §2.6） | 没有对应代码 | 文档过时 |
| 差异只在 adapter 内部，包括智谱（[`providers/dfd-interface.md`](../../../providers/dfd-interface.md) 第 67 行） | 智谱已下线 | 文档过时 |
| `referenceImages` 是"参考图 URL/裸 Base64 列表"（`providers/data-model.md` 第 79 行） | Seedream 收到什么就发什么 | B5 换成 `inputImages` 后整段要重写 |

### 1.4.5 use-case

本模块是单步翻译，不适用。

### 1.4.6 non-functional

- 体积：base64 会让体积变大约 4/3；Gemini 整个请求不能超过 20MB（[00 §1.3](./00-discussion.md#13-外部约束各家接口2026-11-22-调研)）。
- markup：OpenAI 要求 markup 图层和第一张图尺寸完全一致，所以主图缩放之后才能画（B5）。

### 1.4.7 test

`doubao.unit.test.ts` 只验证 `image[]` 透传。其余 adapter 没有图片输入测试，Stage 1 的四家都要补"请求体里有图、顺序对、格式对"的测试。

---

## 1.5 storage

| 维度 | 现状 | 锚点 | 问题 |
|---|---|---|---|
| 上传 | `storeBrowserImageStream` 按文件头识别 PNG/JPEG/WebP，上限 25MB；返回 `{ storagePath, contentType, sizeBytes }`，没有宽高 | `storage/index.ts:22`、`34-38`、`645-680` | B1 要求返回宽高 |
| 孤儿清理 | "被引用的文件" = `images` 和 `videos` 表里的路径，外加任务结果快照里登记的 `.staging/` 临时文件；其余超过 1 小时宽限期的文件都会被删除 | `storage/cleanup.ts:80`、`112-115`、`175-195` | **上传图的文件如果不登记到清理逻辑里，一小时后就会被当成孤儿删掉**。另外，每加一张存文件的表都要记得改这里，容易漏 |
| 保留期 | 默认 0 天（不清理）；候选只来自 `images`；收藏的图保留 | `storage/retention-policy.ts:1`、`cleanup.ts:131-170` | 上传图"用过的跟随保留期"（B1）还没有落点 |
| 图片处理 | 依赖里没有图片处理库。`sharp@0.34.5` 只是作为 Next 的可选依赖装在 `node_modules`，`allowScripts` 已允许它的安装脚本 | `package.json:86`，`npm ls sharp` | B2 要正式引入 |
| 桌面打包 | 桌面包只打 macOS，一次构建出 arm64 和 x64 两个包（`electron-builder.config.cjs:25-32`，`scripts/package-desktop.mjs`）。Next standalone 只构建一次，每个架构只为 Electron 重新编译 better-sqlite3；本机 `node_modules/@img` 只有 darwin-arm64 的二进制；`next.config.mjs:16` 的 `serverExternalPackages` 只列了 better-sqlite3 | `scripts/prepare-desktop-runtime.mjs:56-77` | sharp 用预编译二进制，不需要按 Electron 重新编译，但每个架构的包都要带上对应的 `@img/sharp-darwin-*` 和 `@img/sharp-libvips-darwin-*`。在 arm64 机器上打 x64 包时，npm 默认不会装 x64 的二进制。这是 B2 记下的头号风险 |

文档对照：[`storage/goals-duty.md`](../../../storage/goals-duty.md) 第 33 行和 [`storage/dfd-interface.md`](../../../storage/dfd-interface.md) 第 90 行说清理"未被 image/video/staging 引用的孤儿文件"，和代码一致；本议题之后要加上上传图。

## 1.6 db

| 维度 | 现状 | 锚点 |
|---|---|---|
| 图片表 | `generation_job_id` 非空并级联删除，只能存生成结果 | `db/schema.ts:114-132` |
| 生成表 | 只有 `prompt`、`status`、`media_kind` 等，不存请求参数 | `db/schema.ts:44-57` |
| 任务表 | `request_snapshot`、`request_snapshot_version`，结束时快照清空 | `db/schema.ts:73-98` |
| 结构版本 | `PRAGMA user_version` + `schema-manifest.json`（当前 6），启动时检查表、列、索引是否齐全；迁移由 `scripts/migrate-db.mjs` 执行 | `db/compatibility.ts:23`、`48`、`120-132` |

新增上传图表、`generation_inputs` 表和 `generation_jobs.sent_prompt` 列都要升级结构版本并写迁移。迁移只能往前走，属于不可逆改动。

文档对照：[`db/data-model.md`](../../../db/data-model.md) 第 180、208 行把 `referenceImages` 写成快照版本 1 的字段，B3 之后要改成"版本 2 只存图片引用"。

## 1.7 api、library、导出、web-client

| 位置 | 现状 | 锚点 | 和本议题的关系 |
|---|---|---|---|
| JSON 请求体上限 | 512KB | `app/api/request-body.ts:3` | 所以图片要走单独的上传接口（B1） |
| 生成接口 | 请求原样转给 `submitGeneration` | `app/api/generations/route.ts` | `inputs` 替换 `referenceImages`（B3） |
| 图片接口 | `images/[id]` 有 GET、DELETE、download、pin，没有上传接口 | `app/api/images/[id]/` | 新增上传接口和上传图的读取接口 |
| 删除单张图 | `DELETE /api/images/:id` 删除文件，图片行保留，标记 `user_deleted` | `library/images.ts:89`，`db/queries/images.ts:376-397` | 输入图随时可能被删，详情要能显示"已删除"（B6） |
| 删除会话 | 有进行中的任务就拒绝；生成、任务、图片、收藏级联删除，然后删文件 | `library/sessions.ts:221-293` | 关联行随生成删除（B6） |
| 删除项目 | 要求项目下没有会话 | `library/projects.ts:60-80` | 有了上传图表以后，"空项目"会因为外键删不掉（B6） |
| 详情视图 | `GenerationView` 没有输入图，`JobView` 没有实际发送的 prompt | `job-engine/types.ts:38-98`，`orchestrator.ts:180` | B6 新增 `inputs`、`sentPrompt` |
| 项目导出 | 每个生成只写 `prompt` 和 `images` | `project-export/index.ts:33-44`、`217` | B6 新增 `inputs`、`sentPrompt` 和 `inputs/` 目录 |
| web-client | 类型里有 `referenceImages`，但没有组件发送它；张数上限取所选模型 `maxCount` 的最小值 | `web-client/types.ts:86`，`web-client/capabilities.ts:63` | 前端改动见 [前端 00](../../frontend/00-goal-duty.md) |

文档对照：[`api/constraints.md`](../../../api/constraints.md) 第 160、170 行和 [`api/quickstart.md`](../../../api/quickstart.md) 第 112 行还在用 `referenceImages` 和 Kling，B3 之后要重写。

---

## 1.8 跨模块一致性

| 边界 | 现状 | 风险 |
|---|---|---|
| job-engine ↔ storage | 清理只认 `images`/`videos` 的路径和结果快照里的临时文件，不知道排队中的任务要用哪些输入图 | 任务排队期间，上传图可能被孤儿清理或 24 小时清理删掉（B5、B6 用"已使用"来防） |
| job-engine ↔ providers | job-engine 只通过 `provider.capabilities` 读公开声明（`validator.ts:88`）；内部声明只有 `media-output` 用自己维护的清单读 | worker 读 `imageInputLimits` 需要一个共用的读取口 |
| job-engine ↔ prompt | `prompt.process` 的结果同时当作"展示用的 prompt"和"发送用的 prompt" | 拼上角色说明后，历史和图库会显示角色说明（B6 把两者分开） |
| library ↔ storage | 删会话、删项目只处理 `images`/`videos` 的文件 | 上传图的文件没人删（B6） |
| 本议题 ↔ image-edit | 还没有 image-edit 模块 | 两个调用点（B3）和 markup 调用点（B5）要在 image-edit 后端文档里对上 |

## 1.9 改动影响面（现状视角）

| 模块 | 会动到的位置 | 兼容性 |
|---|---|---|
| db | `schema.ts`、`schema-manifest.json`、迁移脚本 | 结构版本 6 → 7，只能往前迁移 |
| storage | 上传（返回宽高）、孤儿清理和保留期、图片处理（新依赖 sharp）、桌面打包 | 打包要按平台验证 |
| api | 新增上传接口、上传图读取接口；生成接口改字段；详情返回新字段 | `referenceImages` 不保留兼容（B3），直接调 API 的人要改请求 |
| job-engine | 提交参数、校验、快照 v2、提交事务、派发、错误码 | 版本 1 快照的任务照常恢复 |
| prompt | `process.ts` 开始做拼接 | `generations.prompt` 的含义保持"用户写的主 prompt" |
| providers | 声明类型、Stage 1 四家的声明和 adapter | 没声明 `imageInput` 的模型行为不变 |
| library / 导出 | 删除会话、删除项目、导出 manifest | 导出格式新增字段，旧字段不变 |
| 文档 | job-engine、providers、db、storage、api 的相关段落 | 见 §1.11 |

改动面跨 6 个模块，但都是同一条链路上的改动，B1–B6 已经把每一段的契约定下来了，可以在 improve-1 内按 Stage 分批实施，不需要切出新的一轮。

## 1.10 SWE 原则审视摘要

- **偶然复杂度**：`referenceImages: string[]` 是一个泄漏的抽象，"URL、data URL、裸 base64 都行，adapter 自己猜"。B3、B5 换成带类型的引用和 `inputImages`，复杂度回到本质需求上。
- **神文件**：`lifecycle.ts` 已有 2080 行。取图和处理是一个能独立测试的步骤，不应该再堆进这个文件。
- **散弹式修改**：孤儿清理的"被引用文件"是几张表手动拼起来的集合，内部声明的查询也是手动维护的导入清单。每多一类文件或一个服务商，都要记得改这几处。
- **信息隐藏**：现有的"公开/内部"两层声明是好的结构，B4 沿用它，不把单张大小、格式这些后端细节暴露给前端。
- **YAGNI**：B4 不做 Seedream"输入 + 输出 ≤ 15"的通用规则，不做自动拆分；B6 不加版本链专用列。都是为当前需求付费，不为想象中的未来付费。
- **不可逆决策**：数据库结构和去掉 `referenceImages` 属于单向门；快照版本号升级让排队中的旧任务还能恢复，留了退路。

## 1.11 与既有文档的关系

| 文档 | 现在的说法 | 本议题之后 | 处理 |
|---|---|---|---|
| 本议题 [00-discussion](./00-discussion.md) | B1–B6 | — | 本议题的权威 |
| [`job-engine/goals-duty.md`](../../../job-engine/goals-duty.md)、[`dfd-interface.md`](../../../job-engine/dfd-interface.md)、[`test.md`](../../../job-engine/test.md) | `referenceImages`；快照存裁剪后的完整请求 | `inputs`；快照只存图片引用；派发时取图 | 02 里列入同步更新 |
| [`providers/data-model.md`](../../../providers/data-model.md)、[`dfd-interface.md`](../../../providers/dfd-interface.md)、[`test.md`](../../../providers/test.md) | `referenceImages`；Kling、智谱 | `imageInput`、`imageInputLimits`、`inputImages` | 同时删掉 Kling、智谱的过时内容 |
| [`db/data-model.md`](../../../db/data-model.md) | 快照版本 1 含 `referenceImages` | 上传图表、`generation_inputs`、`sent_prompt`、快照版本 2 | 同步更新 |
| [`storage/goals-duty.md`](../../../storage/goals-duty.md)、[`dfd-interface.md`](../../../storage/dfd-interface.md) | 清理认 image/video/staging | 加上上传图 | 同步更新 |
| [`api/constraints.md`](../../../api/constraints.md)、[`quickstart.md`](../../../api/quickstart.md) | `referenceImages`；Kling | `inputs`；上传接口 | 重写图生图段落 |
| [`model-interface-docs/openai/images-api.md`](../../../../../model-interface-docs/openai/images-api.md) | 第 15、39 行：编辑接口和 markup 本期不接 | 接 `/v1/images/edits`，第一期用 markup | 更新 |
| [`web-ui/goals-duty.md`](../../../web-ui/goals-duty.md) | 生成页只有文生图 | 新增图生图模式 | 由[前端 00](../../frontend/00-goal-duty.md) 扩展 |
