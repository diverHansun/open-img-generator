# 图生图（image-to-image）

> 开启日期：2026-11-22。本目录是图生图主题的入口：范围、和工作台的分工、文档地图、讨论进度。
> 姊妹主题：[图片编辑工作台 `image-edit/`](../image-edit/README.md)。工作台建立在图生图的输入图之上。

---

## 1. 范围

用若干张输入图加主 prompt，生成一张或多张新图。放进来的图默认都是参考图，可以把其中一张设为"待修改主图"。

**包括：**

- 前端：生成页的文生图 / 图生图模式切换；输入区（添加图片、编号、设主图、上传状态）；只显示支持图片输入的模型；生成详情里的输入图和实际发送的 prompt
- 后端：上传图存储和上传接口；输入图引用和远程图转存；角色说明和 prompt 拼接；能力声明里的图片输入限制；worker 取图和转码；各家 adapter 接图片输入；输入来源记录

**不包括：**

- 工作台窗口、画布标注、标注编译、版本缩略图（在 [image-edit](../image-edit/README.md)）
- 本期不做的事见 [product-decisions §7](./product-decisions.md#7-边界不做的事)

## 2. 和 image-edit 的分工

| 事情 | 归属 |
|---|---|
| 输入图：上传、引用已生成的图、主图/参考图角色、编号 | 图生图 |
| 角色说明、主 prompt、输入图发送顺序 | 图生图 |
| 能力声明里的图片输入限制 | 图生图 |
| 标注数据、标注编译（markup 图层、标注说明）、区域控制能力 | image-edit |
| 版本缩略图、版本链 | image-edit |
| 从输入区打开工作台时共用的草稿 | image-edit 定交互；草稿内容就是图生图输入区的状态 |

实际发送的 prompt 按"角色说明 → 主 prompt → 标注说明"拼接（B3 已确认）：前两段由图生图负责，第三段由 image-edit 提供。

## 3. 文档地图

| 位置 | 内容 | skill | 状态 |
|---|---|---|---|
| [product-decisions.md](./product-decisions.md) | 产品与交互决策，前后端共用 | — | 持续更新 |
| [frontend/](./frontend/00-goal-duty.md) | 前端设计 00–08（完整模式，02、07 简写） | plan-frontend-design | 00、01 已确认（2026-12-09）；03 已确认（2026-12-11，含高保真稿） |
| [backend/improve-1/](./backend/improve-1/README.md) | 改造已有后端模块：db、storage、api、job-engine、providers | plan-code-improvement | ✅ 已按三方联合审核与老板拍板定稿（00/01/02/04，03 跳过） |

**撰写顺序**：先在 product-decisions 和 backend 00-discussion 里把决策定下来 → frontend 00/01（用户任务）→ backend 01/02/04（按决策改造）→ frontend 03–08（引用后端接口）。

## 4. 讨论进度

| # | 问题 | 记录在 | 状态 |
|---|---|---|---|
| 1 | 文生图、图生图、工作台三者的关系 | product-decisions §2 | ✅ 已确认 |
| 2 | 主图和参考图怎么区分，prompt 怎么指代 | product-decisions §3 | ✅ 已确认（遗留项随 B3 确认） |
| 5 | 图生图的模型列表 | product-decisions §4 | ✅ 已确认 |
| 6 | 张数上限、Seedream 联动、是否自动拆分 | product-decisions §4 | ✅ 已确认（随 B4：取所选模型中最小的上限，不自动拆分） |
| 7 | 输入图从哪来，限制怎么提示 | product-decisions §5 | ✅ 已确认：本地上传；已生成的图从大图预览点“用作参考图”加入草稿 |
| 9 | 文档位置与撰写顺序 | 本文 §3 | ✅ 已确认：按主题分目录，每个主题分前端、后端 |
| B1 | 输入图怎么变成图片 ID | backend 00-discussion §2 | ✅ 已确认 |
| B2 | 缩放、转码、画 markup 图层放在浏览器还是服务端 | backend 00-discussion §3 | ✅ 已确认：都在服务端，引入 sharp |
| B3 | 生成请求的新字段 | backend 00-discussion §4 | ✅ 已确认：`inputs` 替换 `referenceImages` |
| B4 | 能力声明 | backend 00-discussion §5 | ✅ 已确认：公开 `imageInput`，内部 `imageInputLimits` |
| B5 | worker 执行 | backend 00-discussion §6 | ✅ 已确认：派发时取图并处理，prompt 在提交时拼好 |
| B6 | 输入来源记录 | backend 00-discussion §7 | ✅ 已确认：新表 `generation_inputs`，任务加 `sent_prompt` |
