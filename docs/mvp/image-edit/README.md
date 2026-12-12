# 图片编辑工作台（image-edit）

> 开启日期：2026-11-22。本目录是图片编辑工作台主题的入口：范围、文档地图、讨论进度。
> 姊妹主题：[图生图 `image-to-image/`](../image-to-image/README.md)。工作台用到的输入图、主图/参考图角色、角色说明和上传都来自图生图，两边的分工见 [图生图 README §2](../image-to-image/README.md#2-和-image-edit-的分工)。

---

## 1. 范围

对任意一张图（已生成的、历史里的、图生图输入区里还没发送的）打开工作台，在大画布上标出要改的位置和内容，在工作台里直接生成并连续改几轮。

区域控制第一期只针对 GPT Image 2.5/2.6 的 `markup`。标注与模型解耦：以后其他服务商支持区域控制参数时，只改后端的编译层。

**包括：**

- 前端：大图查看上的"编辑"入口；工作台窗口；画布标注（只写主 prompt、点位评论、框选评论、画笔）；工作台里的模型选择和标注限制；版本缩略图
- 后端：新模块 `src/lib/image-edit/`。负责与模型无关的标注数据和校验；按目标模型的能力把标注编译成接口参数（markup 图层、标注说明）；"服务商 + 模型"的区域控制能力；版本来源

**不包括：**

- 输入图上传、角色说明、图片输入限制（在图生图）
- 蒙版、擦除、去背景、扩图、裁剪（Stage 3）
- 本期不做的事见 [product-decisions §6](./product-decisions.md#6-边界不做的事)

## 2. 文档地图

| 位置 | 内容 | skill | 状态 |
|---|---|---|---|
| [product-decisions.md](./product-decisions.md) | 产品与交互决策，前后端共用 | — | 持续更新 |
| [frontend/](./frontend/00-goal-duty.md) | 前端设计 00–08（完整模式，02、07 简写） | plan-frontend-design | 00、01 已确认（2026-12-09）；03 已确认（2026-12-11，含高保真稿） |
| [backend/](./backend/README.md) | 新模块 `src/lib/image-edit/` 设计：goals-duty → architecture → data-model → dfd-interface → test（use-case、non-functional 省略） | plan-module-design | ✅ 已确认（2026-11-23）：五份文档，设计决策 E1–E12 |

**撰写顺序**：product-decisions 定决策 → frontend 00/01 → backend goals-duty 到 dfd-interface（标注数据契约）→ frontend 03–08（引用后端接口）。backend 依赖图生图后端的输入图契约（B3），所以排在图生图 B3 之后。

## 3. 讨论进度

| # | 问题 | 记录在 | 状态 |
|---|---|---|---|
| 1 | 工作台的定位 | product-decisions §2 | ✅ 已确认 |
| 3 | 工作台的入口、形态和会话归属 | product-decisions §3 | ✅ 已确认 |
| 4 | 第一期工具；不支持区域控制的模型怎么办 | product-decisions §4 | ✅ 已确认（由问题 5 的结论得出：标注只给支持区域控制的模型用；支持的模型清单随图生图后端 B4 确认） |
| 5 | 工作台的模型选择与标注限制 | product-decisions §5 | ✅ 已确认 |
| 8 | 版本缩略图与来源记录怎么存 | product-decisions §7 | 部分确认：存储随图生图 B6 定（从输入记录反查）；显示哪些版本、怎么排待讨论 |
| B2 | markup 图层在浏览器还是服务端画 | product-decisions §4 | ✅ 已确认：服务端按标注数据画 |
| E1–E12 | 后端模块的设计决策：标注存储、坐标、上限、图层画法、标注说明模板、失败与兼容等 | [backend README §3](./backend/README.md#3-设计决策) | ✅ 已确认（2026-11-23） |
