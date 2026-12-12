# image-edit 模块 · test

> 模块路径：`src/lib/image-edit/`
> 状态：已确认，2026-11-23（E1–E12 按推荐方案定）。前置：[goals-duty](./goals-duty.md)、[dfd-interface](./dfd-interface.md)。
> 项目级规则：遵循 [`docs/test-blueprint.md`](../../../test-blueprint.md)（分层后缀、MSW、`createIntegrationDb()`、`createStorageDir()`、测试库结构只在 `tests/helpers/db-schema.ts`、工厂在 `tests/factories.ts`）。本文只补标注相关的场景。
> 图生图的输入图场景（上传、取图、缩放、各家 adapter 的图片格式）在[图生图后端 04](../../image-to-image/backend/improve-1/04-test-and-acceptance.md)，这里不重复。

---

## 1. Test Scope（测试范围）

### 覆盖

- 标注契约：结构、范围、上限、规范化（Duty 1、2）
- 标注说明的内容（Duty 4）
- markup 图层：尺寸、透明背景、标记位置、编号字形，不依赖字体（Duty 5、Goal 2）
- 编译注册表对每种已声明的区域控制方式都有实现（Duty 3）
- 提交：组合规则、事务写入、幂等、发送 prompt（Goal 3、4）
- 派发：按主图最终尺寸画、失败不调服务商、重试重画（Goal 3）
- OpenAI 直连、OpenRouter 的 adapter 请求体里带上图层
- 详情和导出能读回标注（Goal 4）
- 打包后的 SVG 渲染

### 不覆盖

- 输入图本身的处理（图生图 04 的 DIS 系列）
- 前端画布、撤销重做、模型置灰（前端 08）
- 模型改图的效果好不好：只在 LIVE-1 里人工看一次，不进自动化
- 版本来源查询：问题 8 定了之后补

## 2. Critical Scenarios（关键场景）

层级：U = unit，C = contract，I = integration，S = smoke，L = 真实请求（需要用户明确授权，计费）。

### 2.1 校验与规范化（VAL）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| VAL-1 | 三种标注各一条，合法 | U | 返回规范化集合，坐标保留 4 位小数，顺序不变 |
| VAL-2 | 没有 `annotations`、`items` 为空 | U | 都按"没有标注"处理 |
| VAL-3 | 坐标是 NaN、Infinity、负数、大于 1；框选右下角超出图片；宽高为 0 | U | 拒绝，`annotationNumber` 指向出错那条 |
| VAL-4 | 点位或框选没有评论、评论只有空白 | U | 拒绝；画笔没有评论可以通过 |
| VAL-5 | 21 条标注；单条评论 501 字；评论合计 4,001 字；点数合计 10,001；一条画笔 51 笔；线宽 0 或 0.11 | U | 都拒绝，前五种在分配大数组之前就被拦住 |
| VAL-6 | 标注项里有多余字段、`kind` 未知、`version` 不是 1、`points` 长度为奇数 | U | 拒绝 |
| VAL-8 | 画笔 `color`：6 个白名单颜色、未知名字、hex、`__proto__`、非字符串、点位上带 `color` | U | 预设色原样保留，合法六位 hex 转为大写；不带 `color` 的旧画笔不补字段；其余拒绝（`color / unknown_color` 或 `items.color / unknown_field`） |
| VAL-7 | 契约层不依赖 Node | U | 在不加载 sharp 的情况下能导入 `contract.ts`、`style.ts`；web-client 只引用契约层（`index.ts` 带 `server-only`，误引用时构建失败，由现有 build smoke 兜底） |

### 2.2 标注说明（NOTE）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| NOTE-1 | 三种标注各一条 | U | 输出和 data-model §3.5 的模板逐字一致 |
| NOTE-2 | 评论里有换行、首尾空白 | U | 换行变空格，首尾空白去掉，一条标记一行 |
| NOTE-3 | 画笔没有评论 | U | 不编号，按颜色归成一行"另有红色画笔涂鸦（没有编号）……"（2026-12-12） |
| NOTE-5 | 多色涂鸦，夹着点位和带评论的旧画笔 | U | 颜色按出现顺序各说一次；只给带编号的标注编号，编号和图上徽标一致 |
| NOTE-4 | 和角色说明、主 prompt 拼接 | U | 顺序是角色说明 → 主 prompt → 标注说明，段间空一行（图生图 B3）；最长情况（主 prompt 16,000 字 + 评论 4,000 字）不超过快照单个字符串的上限 |

### 2.3 markup 图层（REN）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| REN-1 | 1024×768 的主图，一条点位 | U（真实 sharp） | PNG 尺寸 1024×768，带透明通道；四角像素完全透明；点位坐标对应的像素是标记颜色 |
| REN-2 | 框选和画笔 | U（真实 sharp） | 框的四条边为蓝色，框内为 8% 不透明度的蓝色，未指定颜色的旧画笔保持原有半透明红色 |
| REN-3 | 编号 1–20 | U | SVG 里没有 `<text>`，编号是路径；取样确认编号圆底存在 |
| REN-4 | 同一份标注画两次 | U | 输出的像素一致（不比较文件字节，sharp 版本之间压缩结果可能不同） |
| REN-5 | 极端比例（3:1）、很小的图（256×256） | U | 标记大小有像素下限，不会小到看不见 |
| REN-6 | 评论内容不进 SVG | U | 评论里写 `<script>`、`</svg>` 也不会出现在 SVG 字符串里 |
| REN-7 | 蓝色、白色涂鸦加一个点位 | U（真实 sharp） | 笔迹取样是对应颜色、透明度 0.8；白色和相对亮度大于 0.82 的自定义笔迹配灰色描边；涂鸦旁没有编号圆，点位编号为 1 |

### 2.4 编译注册（CMP）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| CMP-1 | 所有声明了 `regionControl` 的模型 | U | 每种方式在注册表里都有实现；类型层面由 `Record<RegionControlKind, …>` 保证，测试再遍历一次全部模型声明 |

### 2.5 提交（SUB）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| SUB-1 | 带标注提交到 GPT 2.6（OpenAI 直连 + OpenRouter 两个目标） | I | 一个事务里写入 1 个生成、2 个任务、输入关联和 1 行 `generation_annotations`；两个任务的快照都是 v3、`regionControlKind = 'markup'`；`sent_prompt` 以标注说明结尾；`generations.prompt` 仍是用户原文 |
| SUB-2 | 目标里混了一个没声明 `regionControl` 的模型 | C | 400，整单拒绝，什么都不写 |
| SUB-3 | 有标注但没有主图；文生图模式带标注 | C | 400，`details.field = 'annotations'` |
| SUB-4 | 某条标注不合法 | C | 400，`details.annotationNumber` 正确 |
| SUB-5 | 同一个 `clientRequestId`，标注不同 | C | 409（幂等哈希包含标注） |
| SUB-6 | 写库在写标注那一步失败 | I | 整个事务回滚，没有生成和任务 |
| SUB-7 | 不带标注的图生图请求 | I | 快照仍是 v2，没有 `generation_annotations` 行，行为和图生图 04 的 SUB 系列一致 |

### 2.6 派发（DIS）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| DIS-1 | 主图 4096 宽，目标模型最长边限制要求缩小 | I | adapter 收到的图层宽高等于缩小后的主图宽高；标记位置按缩小后的尺寸换算 |
| DIS-2 | 主图是带 EXIF 旋转标记的图片（不限 JPEG/WebP，`orientation > 1`） | I | 图层宽高等于摆正后的宽高，标记方向和画布一致（X9） |
| DIS-3 | 两个目标的最长边限制不同 | I | 两个任务各画一次，图层尺寸各自等于自己的主图尺寸 |
| DIS-4a | v3 快照缺 `regionControlKind` 或取值非法 | I | `parseRequestSnapshot` 拒绝，任务失败报 `INTERNAL_ERROR`，绝不静默降级，MSW 没有收到请求 |
| DIS-4b | v3 快照缺主图 / 标注行不见了 / `format_version` 不认识 | I | `dispatch-request` 直接失败报 `ANNOTATION_INVALID`，绝不静默降级为无标注图生图，MSW 没有收到请求 |
| DIS-5 | 画图层抛错（注入） | I | 同 DIS-4b（报 `ANNOTATION_INVALID`，不调服务商） |
| DIS-6 | 升级后目标模型不再声明 `regionControl` | I | 任务失败，`INVALID_REQUEST`，没有调用服务商 |
| DIS-7 | 第一次派发在调用服务商之前失败并重试（`not_started`） | I | 第二次派发重新画了图层，结果和第一次一致 |
| DIS-8 | 画图层期间用户取消 | I | 现有的租约检查拦住，不调服务商 |
| DIS-9 | 多个带标注的任务同时派发 | I | 与图生图共用 `globalThis` 进程级信号量（默认并发 4，可配置）：超上限时非阻塞 `tryAcquire` 返回 `'skipped'` 保持 `queued`（不占租约、不消耗重试），拿到名额才占租约并持有至 `provider.submit` 返回后在 `finally` 释放（X5） |
| DIS-10 | v2 快照（升级前排队的图生图任务） | I | 照常执行，不读标注 |

### 2.7 adapter（PRV）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| PRV-1 | OpenAI 直连带 `regionControlData` | U、C | 请求走 `/v1/images/edits`，主图在 `images[0]`，`markup: { image_url: dataUrl }`，请求里没有 `mask` |
| PRV-2 | OpenRouter GPT 2.6 带 `regionControlData` | U、C | 请求走 `/api/v1/images`，带顶层 `markup: { type: 'image_url', image_url: { url: dataUrl } }` |
| PRV-3 | 不带 `regionControlData` | U | 两家的请求和图生图 1d 完全一样 |

### 2.8 读取和导出（VIEW、EXP）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| VIEW-1 | 任务完成后查详情 | C | `annotations` 存在，和提交时规范化后的一致；没有标注的生成没有这个字段；列表类接口不带 |
| VIEW-2 | 删除会话 | I | `generation_annotations` 随生成一起删除 |
| EXP-1 | 导出带标注的项目 | I | manifest 里对应生成有 `annotations` |

### 2.9 迁移和打包（MIG、PKG）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| MIG-1 | 版本 7 的库迁移到 8 | S | 新表存在、外键开启、启动检查通过；已有数据不变 |
| PKG-1 | 打包后的桌面运行时 | S | 在 `scripts/smoke-desktop-runtime.mjs` 里画一次带编号的图层（不依赖字体），arm64、x64 两个包都通过 |
| PKG-2 | Windows x64 CI | U | REN-1 在 CI 上用真实 sharp 跑通 |

### 2.10 真实请求（LIVE）

| # | 场景 | 层级 | 预期 |
|---|---|---|---|
| LIVE-1 | 用户授权后，OpenAI 直连和 OpenRouter 的 GPT 2.6 各发一次：一张图、一个点位加一个框选 | L | 服务商接受请求；人工看结果：改动大致落在标记的位置。记录生成 ID、终态和结论。这一条验证 architecture T3"评论放在 prompt、图层只画编号"的做法是否可行，不行就回到 E4 重新讨论 |

## 3. Integration Points（集成点测试）

| 集成点 | 验证重点 | 交互失败时的预期 |
|---|---|---|
| job-engine 提交 | 组合规则、v3 快照、标注和生成在同一事务 | 任一校验失败整单 400，不写库 |
| prompt | 第三段的位置和格式 | — |
| media-input | 图层尺寸用的是处理后的宽高，不是原图宽高 | 输入图处理失败时按图生图 B5 报错，不会走到画图层 |
| db | 写入和读取标注；级联删除；迁移 | 读不到标注时 `ANNOTATION_INVALID` |
| providers 能力声明 | 只有声明了 `regionControl` 的模型能带标注 | 提交时 400；派发时声明消失则 `INVALID_REQUEST` |
| adapter | 图层放进正确的字段 | 服务商拒绝时走现有的 `INVALID_REQUEST` |
| sharp | SVG 渲染在开发环境、Windows CI、两个 macOS 包里都可用 | PKG 失败就停下来，和用户确认 |

## 4. Verification Strategy（验证策略）

- **纯函数先测**：校验、标注说明、拼 SVG 都是纯函数，单元测试覆盖大部分规则，不碰 sharp。
- **sharp 只测输出像素**：REN 系列用真实 sharp，断言尺寸、透明通道和取样点的颜色，不比较 PNG 文件字节。
- **派发用集成测试**：真实 SQLite（`createIntegrationDb()`）、临时存储目录（`createStorageDir()`）、MSW 拦截服务商请求，断言请求体和"有没有发出请求"。
- **工厂**：`tests/factories.ts` 加标注集合的工厂（三种标注各一条的默认值），`makeNormalizedRequest` 支持 `regionControlData`。
- **日志**：派发失败的日志和任务错误里不出现评论原文和 `data:image`，和图生图 04 §4.6 的检查放在一起。
- **人工**：LIVE-1 需要用户明确授权才跑，会计费，不进 CI 或固定脚本（`docs/test-blueprint.md` §1）。

## 5. 对抗性审查要点

| 风险 | 怎么防 | 对应场景 |
|---|---|---|
| 超大标注拖慢或撑爆服务端 | 请求体 512KB 上限；数量、点数在分配大数组前检查；坐标必须是有限数字 | VAL-5 |
| 评论被拼进 SVG 造成注入 | SVG 里只有路径和数字，评论只进 prompt | REN-6 |
| 图层和主图尺寸不一致，服务商拒绝或画错位置 | 图层在主图处理之后、按最终尺寸画 | DIS-1、DIS-2、DIS-3 |
| 回退到旧版本后，旧代码丢掉标注照样发请求并计费 | 快照升到 v3，旧代码不认就拒绝 | architecture T8；DIS-10 验证新代码仍认 v2 |
| 标注只对部分目标生效 | 提交时要求全部目标都声明 `regionControl` | SUB-2 |
| 打包后画不出编号 | 编号用路径画，不依赖字体；打包 smoke 覆盖 | REN-3、PKG-1 |
