# 图生图后端改造 · improve-1

> 开启日期：2026-11-22。按 plan-code-improvement 撰写。主题入口：[图生图 README](../../README.md)；产品决策：[product-decisions](../../product-decisions.md)。

---

## 1. 本轮范围

改造已有后端模块，让生成链路能接收输入图：

| 模块 | 改什么 |
|---|---|
| db | 新增上传图表、生成与输入图的关联 |
| storage / api | 上传接口；服务商链接形式的图用作输入前先固定到本地 |
| job-engine | 请求字段（输入图列表、主图、角色说明开关）、快照只存图片 ID、validator、worker 按 ID 取图 |
| providers | 能力声明加图片输入限制；各家 adapter 接图片输入 |
| prompt 拼接 | 角色说明 + 主 prompt（标注说明由 image-edit 提供） |

**不在本轮：**

- 标注数据、标注编译、markup 图层、区域控制、版本链：属于新模块 `image-edit`，按 plan-module-design 在 [`image-edit/backend/`](../../../image-edit/backend/README.md) 设计（已确认）
- 前端：见 [图生图 frontend](../../frontend/00-goal-duty.md)

## 2. 轮次地图

| 轮次 | 开启日期 | 触发 | 状态 |
|---|---|---|---|
| improve-1 | 2026-11-22 | 首轮 | ✅ 已按三方联合审核与老板拍板定稿（2026-12-06），待 Opus 终审文档后提交基线并分阶段实施 |

实施预计分几个 Stage，都在 improve-1 内，不预开 improve-2。

## 3. 文档地图

| 文件 | 状态 |
|---|---|
| [00-discussion.md](./00-discussion.md) | ✅ 已确认（B1–B6 + 2026-12-06 老板拍板补充） |
| [01-problem-analysis-and-current-state.md](./01-problem-analysis-and-current-state.md) | ✅ 已按三方联合审核与老板拍板定稿：P1–P5 五个问题，各模块现状与 gap |
| [02-optimization-plan-and-change-scope.md](./02-optimization-plan-and-change-scope.md) | ✅ 已按三方联合审核与老板拍板定稿：Stage 1a–1e（含 1c-1/1c-2）、Stage 2；实施决策 D1–D14 |
| 03-reference-projects.md | 跳过：讨论中没有借鉴外部项目，编号空缺是预期的 |
| [04-test-and-acceptance.md](./04-test-and-acceptance.md) | ✅ 已按三方联合审核与老板拍板定稿：按 Stage 分组的测试场景、回归清单、验收标准、对抗性审查要点 |
| 05-implementation-acceptance.md | 预留：本轮实施完成后由验收模式写入 |

## 4. 实施契约

02 和 04 写完并经用户审查后，交给新的实施会话执行。规划会话只产出文档，不写代码。
