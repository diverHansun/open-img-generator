# 图生图后端 · 讨论记录与已确认要点

> 2026-11-22 起与用户逐题讨论，只记录已确认的后端行为和字段；还没定的产品交互项列在 §8。
> 产品与交互决策见 [图生图 product-decisions](../../product-decisions.md)，本文不重复。
> 讨论节奏（用户要求）：先明确后端行为和字段，结合前端交互来讨论；前端样式和排列后续再定。

---

## 1. 背景

### 1.1 为什么改

生成链路目前只接收文字。图生图要求请求能带上若干张输入图，并且分得清哪张是待修改的主图、哪些是参考图。图片编辑工作台（[image-edit](../../../image-edit/README.md)）在此基础上再加标注。

### 1.2 现状（代码锚点，2026-11-22）

| 位置 | 现状 | 影响 |
|---|---|---|
| `src/lib/db/schema.ts` 的 `images` 表 | 每行都必须属于一个生成任务（`generation_job_id` 非空，级联删除） | 用户上传的图没有任务，放不进这张表 |
| `src/app/api/request-body.ts` | JSON 请求体上限 512KB（`DEFAULT_MAX_JSON_BODY_BYTES`） | 图片不能放进生成请求，要先单独上传换成 ID |
| `src/lib/storage/index.ts` | `storeBrowserImageStream` 按文件头识别 PNG/JPEG/WebP，单张上限 25MB（`MAX_IMAGE_BYTES`）；不读宽高 | 上传接口可以复用；宽高要另外读 |
| `src/app/api/images/[id]/pin/route.ts` | 服务端下载不到服务商 CDN 上的图时，由浏览器下载后转交给后端，再固定到本地 | 服务商链接形式保存的图用作输入时可以复用这条流程 |
| `package.json` | 没有图片处理库（没有 sharp、canvas） | 缩放、转码、画 markup 图层都没有现成工具 |
| `src/lib/providers/types.ts` | `ProviderMode` 已有 `'image-to-image'`；`ProviderCapabilities` 只有 `modes`、`maxCount` 等，没有输入图张数、大小、格式、区域控制；`NormalizedRequest.referenceImages?: string[]` 没有角色 | 能力声明和请求结构都要扩展 |
| `src/lib/providers/capabilities/doubao.ts:44` | 只有 Doubao 声明了 `image-to-image` | 其他服务商要补 |
| `src/lib/providers/adapters/doubao.ts:114` | 唯一接了参考图的 adapter：`referenceImages` 原样放进 `body.image` | 其他 adapter 要接编辑接口 |
| `src/lib/job-engine/types.ts` | `SubmitGenerationParams.referenceImages?: string[]` | 要换成带角色的输入图列表 |
| `src/lib/job-engine/validator.ts:68` | 模式为图生图时要求必须有参考图 | 校验要按新字段重写 |
| `src/lib/job-engine/request-snapshot.ts` | 快照总大小 128KB、单个字符串 32KB、数组长度 64 | 快照只能存图片 ID，不能存 base64 |
| `src/lib/storage/retention-policy.ts` | `DEFAULT_RETENTION_DAYS = 0`，大于 0 才清理，收藏的图保留 | 上传图的清理要和它对齐 |
| `src/lib/web-client/capabilities.ts:63` | 前端"每个模型张数"上限取所选模型 `maxCount` 的最小值 | 图生图的张数上限可能和文生图不同（B4） |
| `model-interface-docs/openai/images-api.md` | 写着编辑接口"本期不接" | 本议题会改变这一点 |

### 1.3 外部约束：各家接口（2026-11-22 调研）

| 服务商 | 图片输入方式 | 输入图上限 | 区域控制 | 单次输出上限 |
|---|---|---|---|---|
| OpenAI | `POST /v1/images/edits`，JSON `images[]`，支持 file_id、URL、base64 data URL | 16 | `markup`（GPT Image 2.5/2.6：透明 PNG 叠在第一张图上，尺寸须一致，不能和 mask 同时用）；`mask`（作用于第一张图） | `n` 最多 10（仓库当前设 4） |
| Google Gemini | `generateContent` + `inlineData` | 14（Flash：10 物体 + 4 人物；3 Pro：6 物体 + 5 人物 + 3 风格） | 无，靠语义理解 | 固定 1 |
| xAI | `POST /v1/images/edits`，JSON，URL / base64 / file_id | 5 | 无；输出比例跟随第一张图，可用 `aspect_ratio` 覆盖 | 待核实（仓库当前设 4） |
| OpenRouter | `/api/v1/images` + `input_references` | 按模型 | gpt-image-2.6 支持 `markup` | `n` 最多 10 |
| ZenMux | `POST /api/v1/images/edits`，OpenAI 兼容 | 16 | 有 `mask`；文档未列 `markup` | 仓库当前设 4 |
| fal | 各模型的 `/edit` endpoint，`image_urls[]` | FLUX 2 dev 4；gpt-image-2/edit 16 | gpt-image-2/edit 有 `mask_url`；`markup` 待核实 | 按 endpoint |
| 豆包 Seedream | `image`，URL 或 base64，单张 ≤ 10MB | 14（4.0 / 4.5 / 5.0 Lite；Pro、Flash 2026-12-06 核实为 10 张，见 D14） | 无 | 组图模式下"输入图数 + 输出张数 ≤ 15"（仓库当前设 1） |
| Qwen Image 2.0 | 多模态 content，单张 ≤ 10MB | 1–3 | 无 | 1–6 |
| Wan 2.7 | 多模态 content，单张 ≤ 20MB | 0–9 | `bbox_list`（每张图最多 2 个框，绝对像素坐标） | 1–4 |
| SiliconFlow | 需新增编辑模型 Qwen-Image-Edit、FLUX.1-Kontext，单张 `image` base64 | 1 | 无 | 1 |

另外两条硬约束：

- 本应用跑在本地，服务商访问不到 `localhost` 的图片 URL，图片要以 base64 data URL 发送（fal 也可以先上传到 fal 的存储）。
- 服务商自带的 prompt 改写（Qwen `prompt_extend`、FLUX 3 `enable_prompt_expansion`、GPT 2.6 `complexity`、OpenAI `revised_prompt`）都不会推断"改图上哪个位置"，位置信息必须由我们自己编码进请求。

---

## 2. 已确认：B1 输入图怎么变成图片 ID（2026-11-22）

前端交互背景：本地文件放进输入区后马上显示缩略图，后台上传，传完拿到图片 ID；已生成的图不用上传，直接用它已有的 ID；生成请求里只带 ID，不带图片内容。前端部分的结论记在 [product-decisions §5](../../product-decisions.md#5-输入图的添加与上传问题-7-的一部分)。

| 决策项 | 结论 | 理由 |
|---|---|---|
| 上传图存在哪 | 新建一张"上传图"表，字段：`id`、`project_id`、`storage_path`、`content_type`、`width`、`height`、`size_bytes`、`created_at`、`removed_at`、`removal_reason`。归属到项目，不归属会话 | 不放宽现有 `images` 表：图库、历史、收藏、保留期清理都在查它，混进上传图就得到处加过滤；SQLite 去掉非空约束要重建整张表。草稿在输入区里，用户切换会话时草稿可能还在，所以归属项目 |
| 请求里怎么引用输入图 | 统一写成 `{ source: 'generated' \| 'uploaded', id }`，后端按 `source` 去对应的表里查 | 两种来源用同一个格式 |
| 服务商链接形式保存的图 | 放进输入区时先走现有的"固定到本地"流程（服务端下载不到时由浏览器转交）；链接已经过期的返回错误"这张图已过期，不能用作输入" | 链接过期后 worker 重试会失败，"这张结果用了哪张图"也查不到 |
| 上传接口 | `POST /api/uploads?projectId=…`，请求体是 `application/octet-stream` 图片二进制；复用 `storeBrowserImageStream`；返回 `{ id, url, width, height, contentType, sizeBytes }` | JSON 请求体上限 512KB，放不下图片 |
| 格式 | PNG、JPEG、WebP（现有文件头识别支持的三种）；其他格式（如 HEIC）拒绝 | 第一期不加转码 |
| 大小 | 沿用 25MB 上限。只管"能不能存下"，各模型自己的发送限制放到 B4 | 上传和模型无关 |
| 宽高 | 上传时改用 sharp 按 EXIF 方向读取摆正后的宽高（2026-12-06 随 D5 修订，替代原"仅读文件头"方案） | 手机拍摄图片常带 EXIF 旋转标记，仅读文件头会导致"比例跟随主图"和标注坐标算反 |
| 存原图 | 上传时不压缩 | 发送前按模型限制处理，见 B2 |
| 清理 | 24 小时内没被任何生成用到的上传图删掉；被生成用过的上传图跟着那次生成走，按现有保留期规则处理（默认 0 天，即不清理） | 草稿只在页面内存里，页面刷新或关闭后，这些图再也没有地方能引用 |
| 去重 | 不做，同一张图上传多次就存多份 | 保持简单 |
| 图库 | 上传图不出现在图库，只在用到它的生成详情里作为"输入"显示 | 图库只放生成结果和收藏 |
| 生成按钮（前端） | 还有图在上传时置灰，等全部传完 | 后端不用处理"图还没传完就提交"的情况 |

---

## 3. 已确认：B2 图片处理放在哪（2026-11-22）

背景：各家对单张输入图的限制不同（Seedream、Qwen ≤ 10MB，Wan ≤ 20MB，上传上限是 25MB）；GPT 的 `markup` 要求一张和主图尺寸完全一样的透明 PNG；项目里没有图片处理库。项目已经在 Electron 里打包了原生模块 better-sqlite3（`@electron/rebuild` + `electron-builder.config.cjs`），再加一个原生图片库有现成的路径。

| 决策项 | 结论 | 理由 |
|---|---|---|
| 缩放和转码放在哪 | 服务端做，引入 sharp | 一次请求可能同时发给几个模型，只有后端在发送那一刻知道每个目标的限制；浏览器上传前统一压缩做不到按模型处理，原图也丢了 |
| 什么时候处理 | 超出目标模型限制、或带任意 EXIF 元数据（含 `orientation > 1`）时，统一经 sharp 摆正并重编码（顺带清理 EXIF/GPS 隐私元数据）；不带 EXIF 且未超限的图原样发送（2026-12-06 拍板修订） | 既尽量少动原图，又防止手机照片方向倒置和隐私元数据泄漏给第三方服务商 |
| 处理结果存不存 | 发送前临时生成，不保存；原图不动；同一次请求里每个模型各自处理 | 保持简单，不引入派生图的存储和清理 |
| markup 图层谁来画 | 服务端按标注数据画；前端只发与模型无关的标注数据（比例坐标，线宽和大小也按图片宽度的比例记录） | 前端不用知道 markup 的存在，解耦要求不受影响；前端画布和服务端用同一份数据渲染，画出来一致。具体画法在 image-edit 后端设计 |
| 浏览器上传前压缩 | 不做 | 和 B1"存原图"一致 |
| 风险验证 | sharp 在 macOS 桌面包（先验 Apple Silicon arm64，Intel x64 待具备 Rosetta/Intel 环境补验）与 Windows x64 CI 上能否正常运行，作为 Stage 1a 闸门写进 02（2026-12-06 随 D10 修订）；验证不过时需图生图与 image-edit 两分支一起回炉评估（jimp 无法支撑 SVG markup 渲染） | 原生模块是本轮最大的工程风险，且同时影响 image-edit 的图层渲染 |

---

## 4. 已确认：B3 生成请求的新字段（2026-11-22）

背景：提交接口（`src/app/api/generations/route.ts`）把请求体原样交给 job-engine 校验。现有 `referenceImages` 只是一组字符串，只有 Doubao adapter 在读，前端从没发过。[API quickstart](../../../api/quickstart.md) 里"Kling 图生图传一张 `referenceImages`"的说法已经过时（Kling adapter 已不在）。每个任务的请求快照在任务结束后会被清掉，所以"实际发送的 prompt"另外存，见 B6。

请求结构（只列新增和变化的字段）：

```json
{
  "mode": "image-to-image",
  "inputs": [
    { "source": "uploaded",  "id": "upl_…", "number": 1, "role": "reference" },
    { "source": "generated", "id": "img_…", "number": 2, "role": "main" }
  ],
  "roleNote": true,
  "prompt": "把图2的沙发换成图1的颜色"
}
```

| 决策项 | 结论 | 理由 |
|---|---|---|
| 输入图列表 | 新字段 `inputs`，每项四个字段：`source`（`generated` \| `uploaded`）、`id`、`number`、`role`（`main` \| `reference`）。`referenceImages` 从 API 删除，不保留兼容 | 只有 Doubao 在读、前端从没发过；保留兼容等于多维护一种来源。quickstart、constraints、job-engine 文档里的相关写法在 02 里列出一起改 |
| 编号 | 前端分配；所有输入图统一编号，主图也有编号，只多一个 `main` 角色；后端只校验，不改编号 | 换主图、取消主图时编号不变，prompt 里的"图N"不会失效 |
| 发送顺序 | 主图固定第一张，参考图按编号排在后面 | OpenAI 的 `markup`、`mask` 和 xAI 的输出比例都按第一张图 |
| 角色说明 | 固定中文模板，把模型看到的位置和用户写的"图N"对应起来，例如"第 1 张图是图2，是要修改的主图；第 2、3 张图是图1、图3，是参考图。"`roleNote` 默认 `true` | 主图不是图1、或删过图时，位置和编号对不上，必须由角色说明对应 |
| 关掉角色说明 | 发送顺序不变；prompt 里的"图N"可能和模型看到的位置对不上，由用户自己判断，生成详情里能看到实际发送的内容 | 保持发送顺序唯一 |
| prompt 拼接 | 角色说明 → 主 prompt（原样，不改写）→ 标注说明，三段之间空一行；第三段由 image-edit 提供，图生图只留位置 | 用户写的内容原样保留 |
| 主 prompt | 图生图模式下仍然必填，沿用现有校验 | — |
| 比例跟随主图 | 有主图、并且请求里没传宽高和比例时，后端对每个目标模型分别计算：支持任意尺寸就用主图尺寸（超过模型上限时等比缩小）；只支持固定比例就选最接近主图的那个。没有主图时沿用模型默认尺寸。计算结果写进每个任务的快照 | 各模型的尺寸能力不同，只有后端知道；写进快照保证重试时不变 |
| 提交校验 | 有一项不通过就整单拒绝（400）：图生图模式至少 1 张输入图，文生图模式不能带输入图；最多 1 张主图；编号是正整数且不重复；同一张图不能出现两次；每张图存在、属于当前项目、可用（没被删除、文件还在、已固定到本地）；每个目标模型都支持图片输入，张数不超过它的上限（B4） | 不静默丢图，也不只让部分模型生效 |
| 错误信息 | 带上出问题的那张图的编号 | 前端可以直接在对应缩略图上标出原因 |
| 快照 | 每个任务的快照只存按发送顺序排好的 `inputs` 引用和已拼好的 `prompt`（不再存 `roleNote`，2026-12-06 随 D2 修订），不存图片内容；快照版本从 1 升到 2，版本 1 不带图的旧任务照常恢复，带 `referenceImages` 的 v1 任务仅在派发阶段直接失败不计费（D3），不阻塞已付费异步结果回收 | 现有恢复逻辑遇到不认识的版本会拒绝执行（`parseRequestSnapshot`），不能让升级卡住进行中的任务，也不能让旧格式图生图静默退化成文生图计费 |
| 标注字段 | `annotations` 的结构由 image-edit 定义；图生图只留两个位置：prompt 第三段，以及"有标注时所有目标模型都必须支持区域控制"这条校验 | 解耦：图生图不依赖标注的具体格式 |

---

## 5. 已确认：B4 能力声明（2026-11-22）

背景：每个模型的声明分两部分（`src/lib/providers/model-spec.ts`）：`capabilities` 公开，进模型目录给前端；`profile` 和 `imageOutput` 只在后端内部用。约 60 个模型里只有 Seedream 声明了 `image-to-image`。尺寸只能声明成固定比例列表，没有"支持任意尺寸"的字段（GPT 其实支持 16 的倍数、1:3–3:1 的自定义尺寸，仓库只列了 8 种比例）。Seedream 现在 `maxCount` = 1。

| 决策项 | 结论 | 理由 |
|---|---|---|
| 声明分两部分 | 公开（进 `capabilities`，前端可见）：`imageInput: { maxImages, regionControl?, maxCount? }`，即能放几张图、能不能标注、图生图时最多出几张。内部（和 `imageOutput` 并列，只给 worker 用）：`imageInputLimits: { maxBytes, maxEdge?, formats, maxTotalBytes? }`，即单张大小、最长边、支持的格式，以及一次请求里所有输入图的总大小（`maxTotalBytes` 由 B5 补充） | 单张大小和格式由后端自动处理（B2），前端用不到；后端字段有限暴露 |
| 一致性 | 声明了 `image-to-image` 模式就必须有 `imageInput`，反之亦然；启动时检查，和现有"模型 ID 不能重复"的检查放在一起（`defineProviderModelSpecs`）。前端照旧按 `modes` 筛选 | 防止两处声明不一致 |
| 区域控制 | `regionControl: 'markup'`。第一期只给 OpenAI 直连 GPT 2.5/2.6（4 个模型）和 OpenRouter GPT 2.6（2 个模型）声明；ZenMux、fal 核实前不声明。前端只看有没有这个字段，不关心值 | 只声明核实过的；以后加 Wan 的 `bbox` 等方式时前端不用改 |
| 张数上限 | 不按模式分两套：图生图沿用 `maxCount`；只有某个模型图生图上限不同时，才在 `imageInput.maxCount` 单独写。前端照旧取所选模型中最小的上限 | 多数模型两种模式上限相同 |
| Seedream"输入 + 输出 ≤ 15" | 不做通用规则。现在 Seedream 最多出 1 张、输入最多 14 张，自然满足；在 Seedream 声明旁写注释并加一条测试，以后放开多张输出时再处理 | 不为当前不会发生的情况加规则 |
| 自动拆分 | 不做。张数超上限时前端直接限制（现有行为），后端校验拒绝 | 拆分会让一次生成对应多个服务商请求，计费、失败和重试都变复杂 |
| 跟随主图的尺寸 | 第一期没有模型声明"支持任意尺寸"，所以全部按最接近主图的比例出图；B3 的规则不变。以后需要和主图完全同尺寸时，再给 GPT 这类模型加自定义尺寸声明 | 先不扩展尺寸声明 |
| 接入顺序 | Stage 1：Doubao Seedream（已接，改成新字段）、OpenAI 直连 GPT（Stage 2 标注要用）、OpenRouter（一个接口覆盖 12 个模型，含 GPT 2.6 标注）、Google 直连 Gemini。后续 Stage：xAI、ZenMux、Qwen/Wan、fal（每个模型的编辑端点不同）、SiliconFlow（要新增编辑模型）。每个模型的输入图上限核实后才声明，核实不了的先不声明（不会出现在图生图里） | 先接标注要用的和接口简单的 |

---

## 6. 已确认：B5 worker 执行（2026-11-22）

背景：worker 每 5 秒扫一次，最多 16 个任务并行推进（`worker.ts`，`WORKER_BATCH_SIZE`）。派发时先占 5 分钟租约（`POLL_LEASE_MS`），从快照恢复请求，再调 `provider.submit`（`lifecycle.ts` 的 `dispatchQueuedJob`）。提交失败且确认没发出去（`not_started` / `rejected`）时回到队列重派，重派时重新从快照恢复。提交生成时已有一个 prompt 处理入口 `src/lib/prompt/process.ts`（现在原样返回），结果写进每个任务的快照。

| 决策项 | 结论 | 理由 |
|---|---|---|
| 什么时候取图 | 派发时：恢复快照之后、调服务商之前，按快照里的图片 ID 读文件并处理。每次派发都重新取，处理后的图不缓存 | 快照只存 ID（B3），处理后的图不存（B2）；重试自然重新取 |
| 交给 adapter 的形态 | `NormalizedRequest.referenceImages: string[]` 换成 `inputImages: [{ bytes, contentType, width, height }]`，已按发送顺序排好（主图第一张）。adapter 自己决定转 data URL（OpenAI、xAI、Seedream 等）还是纯 base64（Gemini `inlineData`），转换函数共用一个。不传角色 | 各家格式不同，原始字节最中立；顺序已经表达了主图 |
| 处理规则 | 读目标模型的 `imageInputLimits`。格式、大小、最长边都符合就原样发；否则按 B2 等比缩小或转 PNG，缩小后还超就继续缩，最多 3 次，仍超则失败。每张的预算 = min(`maxBytes`, `maxTotalBytes` ÷ 张数)，没声明 `maxTotalBytes` 就只看 `maxBytes`。限制按服务商文档的口径声明，base64 膨胀（约 4/3）由 worker 统一计算 | Gemini 整个请求不能超过 20MB，14 张原图很容易超；换算集中在一处，声明不用各自折算 |
| 失败怎么报 | ① 图找不到（被删、文件丢失）：直接失败，不重试，新错误码 `INPUT_IMAGE_UNAVAILABLE`。② 图损坏、处理失败、缩到最小仍超限：直接失败，不重试，新错误码 `INPUT_IMAGE_INVALID`。①② 的错误带图片编号（错误里新增一个可选字段）。③ 读文件的临时错误（磁盘忙等）：复用现有"提交前失败"的重试预算（`scheduleRetryOrFinish('submit')`）。④ 服务商拒绝某张图：走现有的 `INVALID_REQUEST`，通常拿不到是第几张，不带编号 | ①②③ 时服务商还没被调用，不计费 |
| 防止排队期间图被清理 | 提交时就把输入图记成"已使用"，和 B6 的关联记录在同一个事务里写入；24 小时清理只删没被任何生成用过的上传图。保留期清理碰巧删掉排队任务引用的已生成图（极少见）时，按 ① 报错 | 任务可能因限流排很久，不能让清理删掉要用的图 |
| 内存和并发 | 一个任务内的图逐张处理；全进程通过 `globalThis` 单例计数信号量限制同时在途的图生图派发（默认并发 4，可配置），**先拿名额再占租约**，名额一直持有到 `provider.submit` 返回并在 `finally` 释放；准备阶段设硬超时（如 120s），超时走提交重试不判结果未知；详情 `GET /api/generations/:id` 不再触发 `queued → dispatch`，派发统一由后台 worker 执行（2026-12-06 拍板修订） | 避免 16 个任务 × 14 张大图在 submit 慢请求期间撑爆内存，避免等名额耗光 5 分钟租约导致误判 `PROVIDER_OUTCOME_UNKNOWN`，也避免详情接口被图片处理卡住 |
| prompt 在哪一步拼 | 提交时：扩展现有的 `src/lib/prompt/process.ts` 入口，把角色说明、主 prompt、标注说明拼好写进每个任务的快照；worker 不再拼。实际发送的 prompt 存在哪供详情展示，在 B6 定 | 拼接结果是确定的，沿用现有入口，worker 保持简单 |
| 给 image-edit 留的调用点 | OpenAI 要求 markup 图层和第一张图尺寸一致，所以顺序是：先处理主图 → 拿到主图最终尺寸 → 调 image-edit 按这个尺寸画 markup 图层 → 一起交给 adapter。adapter 请求里多一个可选的 markup 图层字段，只有声明了 `regionControl` 的 adapter 读它。编译规则在 [image-edit 后端](../../../image-edit/README.md)定 | 主图可能被缩小，markup 必须在缩小之后画 |

---

## 7. 已确认：B6 输入来源记录（2026-11-22）

背景：`generations` 只存一列 `prompt`（提交时经过 `prompt.process`，现在等于用户原文），历史、图库、详情、导出都显示它。请求参数只在任务快照里，任务结束就清空，所以"用了哪些输入图""实际发了什么"要另外存。删除会话时，生成、任务、图片、收藏级联删除，有进行中的任务时不让删（`library/sessions.ts` 的 `deleteSession`）；删除项目要求项目已空（`library/projects.ts` 的 `deleteProject`）。B3 规定输入图必须属于当前项目。项目导出（`project-export`）按"会话 → 生成 → 图片"写 manifest。

| 决策项 | 结论 | 理由 |
|---|---|---|
| 输入关联怎么存 | 新表 `generation_inputs`，按生成存（一次提交的所有模型用同一组输入图），每张输入图一行：生成 ID（随生成级联删除）、编号（图N）、角色（主图/参考图）、来源（已生成/上传）。已生成的图和上传图各用一列外键（`image_id`、`upload_id`），图被删时置空，行保留。编号在同一个生成内唯一。提交时和生成在同一个事务里写入，B5 判断"已使用"就查这张表。发送顺序不存，按"主图第一、其余按编号"现算 | 清理要查"这张上传图有没有被用过"，版本链要反查"哪些生成拿这张图当主图"，都要能建索引；放 JSON 列做不到 |
| 实际发送的 prompt | `generation_jobs` 加一列 `sent_prompt`：图生图任务写入，文生图不写。`generations.prompt` 只存用户写的主 prompt，历史、图库、"复用 prompt"看到的都是用户原文，不带角色说明 | B5 定了按任务拼；以后不同模型的标注说明可能不同（比如 Wan 的框选）；快照结束会清空，所以单独存一列 |
| 详情接口返回什么 | `GenerationView` 加 `inputs: [{ number, role, source, id, url, width, height, removed }]`，按编号排序；`JobView` 加 `sentPrompt?`，各模型相同时前端只显示一份。是不是图生图看 `inputs` 是否为空，不另加 mode 列；角色说明开没开也不存 | 只加详情必须的字段 |
| 输入图被删了 | 不阻止删除。会话被删或保留期清理掉某张图后，关联行还在，编号和角色照常显示，缩略图显示"已删除"（`removed: true`，`url` 为空）。排队中的任务撞上这种情况按 B5 ① 报错 | 拦截删除要跨会话检查引用，代价大且少见 |
| 删除和清理 | 删会话：关联行随生成删除；只被这些生成用过的上传图变回"没用过"，由 24 小时清理删掉。删项目：从"要求项目已空"改成连同项目下的上传图（行和文件）一起删 | 否则空项目因为还有上传图删不掉 |
| 项目导出 | manifest 里每个生成加 `inputs`（编号、角色、图片在压缩包里的路径），每个任务加 `sentPrompt`。上传图复制进压缩包的 `inputs/` 目录；作为输入的已生成图本来就在这次导出里（同一项目），直接引用（源生成未入包时的复制规则以 02 Stage 1e 为准） | 导出也能追溯输入，不引用包外文件 |
| 给 image-edit 的版本链 | 不加 `parent_image_id` 之类的列。"一张图的后续版本" = 以它为主图的生成产出的图，用 `generation_inputs` 反查（给"图片 ID + 角色"建索引）。工作台缩略图显示哪些版本、怎么排，在 [image-edit 问题 8](../../../image-edit/product-decisions.md#7-待确认) 讨论；标注数据怎么存由 image-edit 后端定 | 版本关系已经包含在输入记录里，不重复存 |

---

## 8. 还没定的（产品交互）

后端决策点 B1–B6 都已确认。剩下一项在工作台产品文档里继续讨论：

- 工作台版本缩略图显示哪些版本、怎么排：[image-edit product-decisions §7](../../../image-edit/product-decisions.md#7-待确认)

---

## 9. 用户确认记录

- 讨论节奏（2026-11-22）：“我们先明确后端行为和字段，可以配合前端的交互来讨论，具体前端的样式排列/css设计可以后续再定”
- B1（2026-11-22）：“按推荐方案定”
- B2（2026-11-22）：“按推荐方案定”
- B3（2026-11-22）：“按推荐方案定”
- B4（2026-11-22）：“按推荐方案定”
- B5（2026-11-22）：“按推荐方案定”（同时给 B4 的 `imageInputLimits` 补上 `maxTotalBytes`）
- B6（2026-11-22）：“按推荐方案定”
- 文档结构（2026-11-22）：“建议你把图生图和工作台（图片编辑画布）按主题/前后端区分，建议后端方案和前端分开来撰写文档……每个模块下分backend/frontend，然后用我们的skill来撰写文档”
- 三方联合审核后老板拍板（2026-12-06）：
  1. 文档基线：补齐三方审查发现的全部缺口并经复核后，单独提交纯 `docs:` 到 `main`，随后依次切 Branch 1（图生图后端）与 Branch 2（image-edit 后端）。
  2. D2 / D3 / D5 / EXIF 隐私：同意快照 v2 不存 `roleNote`（D2）、v1 带 `referenceImages` 在派发阶段直接失败不计费（D3）、上传改用 `sharp` 摆正宽高（D5），且带任意 EXIF 元数据的图片统一经 sharp 摆正重编码以清理隐私元数据（不带 EXIF 且未超限的原样发送）。
  3. 未收藏远程图固定到本地：扩展现有 `POST /api/images/:id/pin`（优先服务端下载拉取到本地，失败再走现有 `application/octet-stream` 浏览器补传，全程不写 `favorites`）。
  4. 并发、内存与详情 GET：大图信号量挂 `globalThis` 进程级单例，默认并发 4（可配置），先拿名额再占租约，一直持有到 `provider.submit` 返回后释放；详情 `GET /api/generations/:id` 不再触发 `queued → dispatch`，派发统一由后台 worker 负责。
  5. D10 / D14 与模型上限：先推进 Apple Silicon（arm64）桌面包与 Windows x64 CI，Intel（x64）成品包待有 Rosetta 或 Intel 环境后补验；Seedream 5.0 Pro / 5.0 Flash 按方舟 Ark 官方上限 **10 张**保留（不下线），Google Nano Banana 2 Lite 在核实上限前暂缓。
