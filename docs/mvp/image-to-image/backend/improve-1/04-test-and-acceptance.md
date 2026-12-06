# 4. 测试与验收标准

> 状态：✅ 已按三方联合审核与老板拍板定稿（2026-12-06）。
> 时间口径：2026-11-22 规划、2026-12-06 定稿，代码基线 `main@d00361f`。
> 遵循项目测试规则 [`docs/test-blueprint.md`](../../../../test-blueprint.md)：分层、后缀、MSW、临时库和临时目录的规定都按它来，本文不重复。
> 对应 [02](./02-optimization-plan-and-change-scope.md) 的 Stage 1a–1e（含 1c-1/1c-2）。验收会话直接对照本文。

## 4.1 测试范围

| 类型 | 覆盖什么 | 放在哪 |
|---|---|---|
| Unit | 图片处理规则（用真实 sharp 处理测试里现生成的小图）、并发上限、prompt 拼接、提交校验和比例计算、快照 v1/v2、声明一致性检查、各家 adapter 的请求体、清理规则、新查询、导出 manifest | 和源文件放在一起：`media-input/*.unit.test.ts`、`prompt/process.unit.test.ts`、`job-engine/{inputs,request-snapshot,lifecycle}.unit.test.ts`、`providers/**`、`storage/cleanup.unit.test.ts`、`project-export/index.unit.test.ts` |
| Contract | 上传和读取接口；生成接口的新字段和错误；详情的新字段；模型目录；删除项目 | `tests/contract/uploads-api.contract.test.ts`（新）；扩展 `generations-api`、`providers-api`、`library-api`、`images-api` |
| Integration | 上传 → 提交 → 派发 → MSW 模拟的服务商 → 存图 → 详情；派发前图被删；清理与排队任务；删会话 | `tests/integration/image-to-image.integration.test.ts`（新）；按需扩展 `fanout-generation`、`lifecycle-retry`、`generation-idempotency` |
| Smoke | 库从 6 迁到 7；构建产物里有 sharp；Windows 开发启动 | 扩展 `tests/smoke/db-migrate.smoke.test.ts`、`build.smoke.test.ts` |
| 打包检查 | 两个 macOS 桌面包里 sharp 能用 | `npm run desktop:package:mac` 之后运行 `npm run desktop:smoke`（1a 扩展的检查） |
| 手工、需授权 | 真实服务商的图生图请求（会计费）；内存和耗时记录 | 用户明确同意后执行，记录 generation ID、终态和结果，不进 CI |

界面上的验收不在本文，按前端文档进行。

## 4.2 关键场景

"类型"一列：U = unit，C = contract，I = integration，S = smoke，P = 打包检查，M = 手工。

### 4.2.1 sharp 与打包（Stage 1a）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| PKG-1 | 开发环境里处理一张图 | U | 读出宽高、摆正、缩小、转 PNG 四步都成功，输出能被再次读出 |
| PKG-2 | Windows x64 CI | CI | `npm ci` 装上 win32-x64 的二进制，PKG-1 在 Windows 上通过并留存运行结果 |
| PKG-3 | 构建产物 | S | `npm run build` 之后，standalone 输出里有 `sharp` 和当前平台的 `@img` 包，能从 standalone 自身加载 sharp |
| PKG-4 | macOS 桌面运行时 smoke | P | 每个架构都用**同架构的 Electron**（`DESKTOP_ELECTRON_EXECUTABLE`）运行 smoke；先完成 Apple Silicon（arm64），Intel（x64）待具备 Rosetta 或 Intel 环境后补验（双架构发布前必过） |
| PKG-5 | 真实 `.app` 成品探针 | P | 对打包出的 `.app` 中 `Contents/Resources/app-runtime/runtime-modules/@img/*` 执行 `lipo -info` / `file` 校验目标架构；在仓库外直接调用 `.app` 自带 Electron 可执行文件（不建临时 `node_modules` symlink），确认模块解析路径落在 `.app` 内并完成一次真实缩放/转 PNG 与健康检查 |

### 4.2.2 数据库迁移（Stage 1b）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| MIG-1 | 版本 6 的库升级 | S | 已有的项目、会话、生成、任务、图片一行不少；`uploads`、`generation_inputs`、`sent_prompt` 和索引都在；版本号为 7；启动检查 ready |
| MIG-2 | 新库直接建 | S | 建出来就是版本 7，结构和升级后的库一致 |
| MIG-3 | 测试用的建表语句 | U | `tests/helpers/db-schema.ts` 建出的库通过启动检查（现有的兼容性测试会发现漂移） |
| MIG-4 | 约束 | U | `generation_inputs` 的 `role`、`source` 只接受规定的值；`source` 和两列外键不匹配时插入失败；同一生成内编号重复时插入失败 |

### 4.2.3 上传与读取（Stage 1b）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| UP-1 | 上传 PNG、JPEG、WebP | C | 201；返回 `id`、`url`、`width`、`height`、`contentType`、`sizeBytes`，数值和文件一致；数据库有一行 |
| UP-2 | 带旋转标记的 JPEG（EXIF 方向 6） | U、C | 返回的宽高是摆正后的，也就是文件头宽高互换（D5） |
| UP-3 | 被拒的上传 | C | HEIC、扩展名是 png 但内容不是图片、非 `application/octet-stream` → 415；超过 25 MiB → 413；空 body / 缺 `projectId` → 400；项目不存在 → 404；魔数合法但像素损坏或落盘后 DB/并发删项目失败 → 拒绝并补偿删除临时/目标文件，不留脏行和孤儿文件 |
| UP-4 | 读取上传图 | C | `GET /api/uploads/:id` 返回原字节和正确的 Content-Type；不存在 → 404；已删除 → 410（与图片接口一致） |
| UP-5 | 鉴权 | C、S | 未登录时经 `middleware.ts` 返回 401（在真实 HTTP 测试中验证，不仅直调 handler） |
| UP-6 | 真实 HTTP >10 MiB 上传与截断防护 | I / S | 通过真实 Next HTTP 服务（含 `middleware.ts`）上传 12 MiB 合法图片成功且回读 SHA/长度一致；上传 26 MiB（含/不含 `Content-Length`）准确返回 413；中途截断流不被当作成功落盘 |
| UP-7 | 未收藏远程图固定到本地（`POST /api/images/:id/pin`） | C、I | 未收藏远程图先走空 body/JSON 服务端下载固定，以及服务端下载失败后走 `application/octet-stream` 浏览器补传固定：两条路径均保留原图片 ID、变为 `managed`、可作为图生图输入提交，且 `favorites` 表无新增记录；重复调用幂等且不留多余文件 |

### 4.2.4 提交（Stage 1c-2）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| SUB-1 | 一张主图加两张参考图，提交成功 | I | `generation_inputs` 有三行，编号、角色、来源都对；每个任务的快照是版本 2，只有图片引用，没有图片内容；`sent_prompt` = 角色说明 + 空行 + 主 prompt；`generations.prompt` 是用户原文 |
| SUB-2 | 提交校验逐条拒绝 | C | 每条都是整单 400，和图有关的带 `details.inputNumber`，数据库里不留生成和任务。逐条：图生图没有输入图；文生图带了输入图；两张主图；编号不是正整数；编号重复；同一张图出现两次；图不存在；图属于别的项目；图已删除；已生成的图还是服务商链接、没有固定到本地；某个目标模型不支持图片输入；张数超过 `imageInput.maxImages`；`count` 超过图生图的张数上限 |
| SUB-3 | 请求里还带 `referenceImages` | C | 400，提示改用 `inputs` |
| SUB-4 | 角色说明 | U | 主图是图2；编号不连续（删过图）；没有主图；`roleNote: false` 时不加说明，发送顺序不变。每种情况的文字都和 B3 的模板一致 |
| SUB-5 | 发送顺序 | U | 主图第一张，其余按编号从小到大 |
| SUB-6 | 比例跟随主图 | U | 横图、竖图、方图三种主图，分别配"有比例列表"和"没有比例列表"的模型：有列表时选最接近的比例，没有时用默认值；请求里传了宽高或比例时不覆盖；没有主图时用默认值；主图是没有宽高记录的已生成图时，从文件读出宽高（D6） |
| SUB-7 | 同时发给两个模型 | I | 两个任务的快照各自带自己的比例；`generation_inputs` 只有一组 |
| SUB-8 | 幂等 | I | 同一个 `clientRequestId`、同样的 `inputs` 重放，返回同一个生成；`inputs` 不同时返回幂等键冲突 |
| SUB-9 | 快照解析与 v1 已付费回收 | U、I | 版本 2 字段白名单与数组长度上限生效；不认识的版本拒绝执行；版本 1 没带图的照常恢复；版本 1 带 `referenceImages` 在**派发阶段**按 D3 直接 `INVALID_REQUEST` 不调服务商；**已带 `providerHandle` 的 v1 异步/同步已付费任务在 `persistProviderImages` 回收结果时仍能正常解析快照读取 `count`，不被 D3 误杀** |
| SUB-10 | 提交事务的原子性 | U | 事务里任何一步写入失败（例如关联行违反约束），生成、任务、关联三张表都没有残留 |
| SUB-11 | 异步预读窗口内的清理竞态 | I | 构造 D6 异步预读宽高后、admit 事务写入前某张输入图被删除/过期：事务内复检或 FK 违反映射返回 400 + `details.inputNumber`，绝不返回 500 |
| SUB-12 | Branch 1 拒绝 `annotations` 与模式边界 | C | 带非空 `annotations` 的请求返回 400（`details.field = 'annotations'`、`details.reason`）；同时验证省略 `mode`、`text-to-video`（`/api/video-generations`）、非法 `roleNote`、空 `referenceImages` 数组均按 02 §2.2.3 规则处理，且 `requestId` 存在时机器可读信息通过 `details` 稳定返回 |

### 4.2.5 派发时取图和处理（Stage 1c-2）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| DIS-1 | 无 EXIF 且符合限制的图 | U | 原样发送，字节和原文件完全相同 |
| DIS-2 | 超出单张限制 | U | 超大小：缩小后精确 base64 大小（`4 * Math.ceil(n / 3)`）不超过预算；超最长边：缩到限制以内；格式不支持：转成 PNG；缩 3 次仍超：`INPUT_IMAGE_INVALID` |
| DIS-3 | 超出总量限制 | U | 多张图按 min(`maxBytes`, `maxTotalBytes` ÷ 张数) 处理后，所有图的 base64 总大小不超过 `maxTotalBytes` |
| DIS-4 | 带 EXIF（含旋转标记或 GPS 元数据）的图片 | U | 无论是否超限，不限 JPEG/WebP，均经 sharp 摆正并重编码，发送宽高与上传时一致，且输出图片不再包含 EXIF/GPS 隐私元数据 |
| DIS-5 | 派发前图不能用了 | I | 分三种：上传图的行被删、文件丢失、已生成的图被删除。任务失败，错误码 `INPUT_IMAGE_UNAVAILABLE`，`error.inputNumber` 正确，不重试，MSW 没收到任何请求 |
| DIS-6 | 文件损坏 | I | 文件头正确但内容被截断：`INPUT_IMAGE_INVALID`，不调服务商 |
| DIS-7 | 读文件的临时错误 | U | 任务回到队列，消耗提交重试次数；次数用完后失败；整个过程不调服务商 |
| DIS-8 | 并发上限 | U | 超过配置上限（默认 4，测试可配为 2）的带输入图任务同时派发：任何时刻最多 N 个进入准备与 submit 阶段，其余因 `tryAcquire` 失败被立即跳过并保持 `queued`（不占租约、不消耗重试次数），名额释放后的下一个 worker tick 才派发 |
| DIS-9 | 处理期间任务被取消 | U | 处理完后的租约检查拦住它，不调服务商，最终状态是已取消 |
| DIS-10 | 服务商返回"没发出去"的可重试错误 | I | 重新派发时重新取图、重新处理，第二次请求里的图和第一次一致 |
| DIS-11 | 像素炸弹 | U | 一个很小的 PNG 声明了超大尺寸：返回 `INPUT_IMAGE_INVALID`，不会把整张图解码进内存 |
| DIS-12 | 给 image-edit 的调用点 | U | `prepareInputImages` 返回的每张图都带处理后的宽高，主图在第一张 |
| DIS-13 | 内存和耗时 | M | 一个任务 14 张接近 25MB 的图，以及多目标慢上游并发，记录准备耗时和进程峰值 RSS；耗时远小于 120s 准备超时和 5 分钟租约 |
| DIS-14 | 准备阶段硬超时 | U、I | 准备阶段超过硬超时（默认 120s）时，不触发 `PROVIDER_OUTCOME_UNKNOWN`，不调服务商，按 `transient` 走 `scheduleRetryOrFinish('submit')` 回到提交重试队列 |
| DIS-15 | 非阻塞 `tryAcquire` 先于租约且持有至 submit 返回 | U、I | 仅作用于快照 `inputs` 非空的任务：超上限时 `tryAcquire` 立即返回 `'skipped'`（任务保持 `queued`，不占租约，名额释放后下一个 tick 派发）；拿到名额后才占租约，并一直持有到 `provider.submit` 返回（成功或失败/异常）在 `finally` 释放；文生图/视频等无输入图任务不占名额 |
| DIS-16 | 信号量进程级单例 | U | 通过独立加载/重复引用验证 `semaphore.ts` 挂在 `globalThis`，不同 route bundle 共享同一计数上限 |
| DIS-17 | 派发时模型声明消失 & 详情 GET 作用边界 | I | 排队中的 v2 任务在派发时目标模型不再声明 `imageInput`/`imageInputLimits`：直接 `INVALID_REQUEST` 失败，不调服务商。调用 `GET /api/generations/:id` 对快照 `inputs` 非空的 `queued` 任务不触发 `queued → dispatch`（仅后台 worker 派发，集成测试用 `runWorkerOnce()` 驱动）；文生图等无输入图任务保持现状仍可由详情触发派发 |

### 4.2.6 服务商（Stage 1c、1d）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| PRV-1 | Seedream 请求体 | U | `image` 是 data URL，单张和多张都对，顺序和 `inputImages` 一致 |
| PRV-2 | OpenAI 直连 | U | 有输入图时请求 `/v1/images/edits`，`images[]` 的顺序和格式正确；没有输入图时仍请求 `/v1/images/generations`，请求体和改动前一样 |
| PRV-3 | OpenRouter | U | 输入图放在 `input_references`，顺序正确 |
| PRV-4 | Google 直连 | U | 每张图是一个 `inlineData`，是不带前缀的纯 base64，`mimeType` 正确，图片放在文字前面 |
| PRV-5a | 声明一致性与 Seedream 上限（Stage 1c-1 / 1c-2） | U、C | 启动校验覆盖三者：`image-to-image` ⇔ `imageInput` ⇔ `imageInputLimits`，缺任一即报错；模型目录接口返回 `imageInput`、绝不暴露 `imageInputLimits`；Seedream 4.0/4.5/5.0 Lite 上限 14、5.0 Pro/Flash 上限 10 |
| PRV-5b | Stage 1d 模型与 `regionControl` 矩阵（Stage 1d） | U、C | `regionControl: 'markup'` 恰好只出现在 OpenAI 直连 GPT 2.5/2.6（4 个）和 OpenRouter GPT 2.6（2 个）共 6 个模型上；OpenRouter 12 款上限与发现接口一致；Google 3 款 14 张、Nano Banana 2 Lite 不声明图生图 |
| PRV-6 | 共用的声明查询口 | U | `getModelSpec` 能查到 9 家的每个模型；`media-output` 的现有测试全部通过 |
| PRV-7 | 服务商拒绝某张图 | I | MSW 返回 400：任务错误码是 `INVALID_REQUEST`，没有 `inputNumber` |
| PRV-8 | 没声明 `imageInput` 的模型 | U | 各家 adapter 的现有测试全部通过，文生图请求体没有变化 |
| PRV-9 | 真实请求 | M | 用户同意后，Seedream、OpenAI 直连、OpenRouter、Google 直连各跑一次图生图，记录 generation ID、终态和结果图 |

### 4.2.7 清理和删除（Stage 1b、1c）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| CLN-1 | 孤儿清理 | U | 用过的和没用过的上传图，过了 1 小时宽限期都不会被当成孤儿删掉；`images`、`videos` 和 `.staging` 的现有行为不变 |
| CLN-2 | 24 小时清理 | U | 没用过且超过 24 小时：行和文件都删掉；没用过但不到 24 小时：保留；用过且超过 24 小时：保留 |
| CLN-3 | 排队中的任务 | I | 提交后把时钟拨到 25 小时后，运行清理，再派发：图还在，任务成功 |
| CLN-4 | 保留期 | U | 保留期为 0（默认）时不清理；大于 0 时，用到这张图的生成全部过期才清理，清理后行还在、`removed_at` 和 `removal_reason` 有值、文件被删；还有一个生成没过期时保留 |
| CLN-5 | 删会话 | I | 关联行随生成删除；只被这个会话用过的上传图变成"没用过"，24 小时后被删；别的会话也用过的保留 |
| CLN-6 | 删项目 | C | 只有上传图、没有会话的项目可以删除，上传图的行和文件都删掉；有会话时仍然拒绝 |
| CLN-7 | 输入图被删后看详情 | I | 对应的输入项 `removed: true`、`url` 为空，编号和角色照常返回 |
| CLN-8 | 删除用作输入的已生成图 | C | 不被阻止，和现在一样 |
| CLN-9 | 清理和提交同时发生 | U | 构造"提交时校验通过、写入前图被清理"的顺序：提交失败并返回图不可用；反过来的顺序：图被保留。不会出现任务引用了已删除的图却没有报错 |

### 4.2.8 详情与导出（Stage 1c、1e）

| ID | 场景 | 类型 | 验证点 |
|---|---|---|---|
| VIEW-1 | 生成详情 | C | `inputs` 按编号排序，`url` 分别指向上传图接口和图片接口；图生图任务有 `sentPrompt`，文生图没有；文生图的 `inputs` 是空数组 |
| EXP-1 | 项目导出 | U、I | manifest 里每个生成有 `inputs`、每个任务有 `sentPrompt`；上传图复制到 `inputs/`（跨 generation 复用同一上传图按 ID 去重）；作为输入的已生成图若已在包内则直接引用，若源生成未入包但文件在磁盘现存则复制到 `inputs/`（无悬空路径）；已删除或缺失文件的输入标为不可用且 `file: null` |

## 4.3 集成边界

| 边界 | 要验证的 | 场景 |
|---|---|---|
| api ↔ job-engine | 新字段原样到达校验；错误里的编号到达响应 | SUB-2、SUB-3 |
| job-engine ↔ db | 生成、任务、关联在一个事务里写入；"已使用"只看关联表 | SUB-1、SUB-10、CLN-9 |
| job-engine ↔ media-input | 错误分成三类（不可用、无效、临时），分别映射成直接失败或提交重试 | DIS-5、DIS-6、DIS-7 |
| media-input ↔ storage | 按存储路径读文件；读不到时归为"不可用" | DIS-5 |
| media-input ↔ providers | 通过 `getModelSpec` 拿 `imageInputLimits`；交出去的 `inputImages` 顺序和格式符合约定 | DIS-1 到 DIS-4、PRV-1 到 PRV-4 |
| storage 清理 ↔ db | 被引用集合来自一个函数；24 小时规则看关联表 | CLN-1 到 CLN-3 |
| library ↔ storage | 删会话、删项目先提交事务，再删文件 | CLN-5、CLN-6 |
| 外部服务商 | 只通过 MSW；不读真实 key | 所有 I 类场景 |
| 原生模块 | sharp 在三种运行环境与真实 `.app` 成品里可用 | PKG-1 到 PKG-5 |

## 4.4 回归清单

改造不能破坏这些已有行为。对应的现有测试必须全部通过，不能为了通过而修改断言（除非断言里写的就是 `referenceImages`）：

- 文生图全链路：`sync-generation`、`async-generation`、`fanout-generation`、`generation-idempotency`、`lifecycle-retry` 集成测试
- 远程图的固定和过期：`remote-localization-retention`、`favorite-browser-relay` 集成测试，以及 `media-output/remote-url.unit.test.ts`
- 图片接口：查看、下载、固定、删除（`images-api` contract）
- 清理：`images`、`videos`、`.staging` 的孤儿规则；保留期默认 0 时不清理任何东西
- 数据库迁移的现有用例（旧版本升级、并发迁移、备份）
- Windows 开发启动（`test:smoke:windows`）
- 模型目录：没声明 `imageInput` 的模型，返回的 `capabilities` 和改动前完全一样
- 快照的大小和结构上限（128KB、单个字符串 32KB、数组长度 64）

## 4.5 验收标准

| 项 | 标准 | 怎么验证 |
|---|---|---|
| 1a 闸门 | PKG-1、PKG-2、PKG-3、PKG-5（arm64 真实 `.app`）全部通过；PKG-4（x64 成品）待有 Rosetta/Intel 环境补验；不通过时两分支一起回炉评估 | 单元测试、Windows CI、`npm run build`、`npm run desktop:package:mac:arm64` + 真实 `.app` 探针 |
| 每一步合并前 | 类型检查、unit、contract 通过 | `npm run preflight` |
| 每个 PR | 加上 integration；Windows x64 CI 通过 | `npm run test:verify`、`.github/workflows/windows-x64.yml` |
| 1b 完成 | MIG-1..4、UP-1..7（含 >10 MiB 真实 HTTP 上传与未收藏远程图 pin）、CLN-1/2/4/6/9 通过 | 对应测试文件 |
| 1c-1 完成 | `media-input` 单测（DIS-1..4/8/11/12/16）、PRV-5a（三者一致性）、PRV-6、`composeSentPrompt`/`role-note` 单测通过，对外行为零变化 | 对应单元测试 |
| 1c-2 完成 | SUB-1..12、DIS-1..12、DIS-14..17、PRV-1、PRV-5a、PRV-7/8、CLN-3/5/7/8、VIEW-1 通过；DIS-13 已记录 | 对应测试文件；DIS-13 的数字写进实施记录 |
| 1d 完成 | PRV-2、PRV-3、PRV-4、PRV-5b 通过；PRV-9 在用户同意时完成并记录，用户不同意时注明"未做真实请求" | 对应测试文件；实施记录 |
| 1e 完成 | EXP-1 通过；02 §2.5.4 的文档同步清单全部处理 | 测试文件；逐项核对文档 |
| 发布前 | 全部测试和 smoke 通过；双架构 macOS 桌面包均通过同架构 `.app` 探针与 smoke | `npm run test:release`、`npm run desktop:package:mac`、PKG-4/PKG-5 |
| 回归 | §4.4 的现有测试全部通过 | 同上 |
| 不泄漏 | 测试、日志、任务错误和诊断信息里没有图片内容（data URL 或 base64）和真实 key | 见 §4.6 第 5 条的断言 |

## 4.6 对抗性审查要点

| # | 攻击面 | 防御 | 残余风险 |
|---|---|---|---|
| 1 | 引用不属于当前项目的图：猜一个 ID，或者拿别的项目的图 | 提交时按"图 → 任务 → 生成 → 会话 → 项目"或 `uploads.project_id` 校验归属（SUB-2） | `GET /api/uploads/:id` 只做登录鉴权，不按项目区分。本应用是本机单用户，可以接受 |
| 2 | 恶意图片：像素炸弹、文件头伪造、截断的文件 | 上传按文件头识别格式，并通过 sharp（保留 `limitInputPixels`）执行完整解码校验，坏图/截断图/像素炸弹在上传阶段即被拒绝并补偿清理（UP-3、UP-6）；派发处理时同样保留 `limitInputPixels`，解码失败归为 `INPUT_IMAGE_INVALID`（DIS-6、DIS-11） | 若落盘后磁盘文件被外部破坏，仍会在派发阶段被拦截且不计费 |
| 3 | 清理和提交、派发同时发生，导致删掉正要用的图 | 删行用带条件的单条语句，加外键兜底（CLN-9）；提交事务里就写入"已使用"（CLN-3）；派发时图不在就直接失败、不调服务商（DIS-5） | 保留期清理碰巧删掉排队任务引用的已生成图时，任务会失败（B5 已接受） |
| 4 | 重复计费：取图失败后重试，导致服务商被调用两次 | 取图和处理都在调用服务商之前；临时错误回到队列时还没有发出请求；租约检查的位置不变（DIS-7、DIS-9） | 和现有的提交重试一样，服务商侧的超时仍然可能结果未知，按现有规则处理 |
| 5 | 泄漏：图片内容进入日志、错误信息、诊断信息或快照 | 错误和诊断只带编号、错误码和分类；快照只存引用（SUB-1）。测试里断言任务错误、诊断信息和捕获的日志都不含 `data:image` 和长段 base64 | 服务商原样返回的错误信息里可能带请求片段；沿用现有的诊断白名单 |
| 6 | 升级时还在排队的旧任务 | 版本 1 快照照常恢复；带 `referenceImages` 的直接失败，不会变成文生图后继续计费（SUB-9） | 这类任务需要用户重新提交 |
