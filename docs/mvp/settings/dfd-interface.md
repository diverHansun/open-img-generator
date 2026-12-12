# settings 模块 · dfd-interface

## 1. Context & Scope

设置模块接收 Web 设置界面的读写请求，依赖用户配置目录、storage、日志和业务 SQLite；它向浏览器返回不含绝对路径和秘密的数据。

## 2. Data Flow Description

1. 设置页读取应用设置与本地数据汇总，显示当前保留策略、浏览器下载行为和托管图片目录的逻辑相对路径 `images/`。
2. 用户保存保留天数后，API 校验并原子写入 `settings.json`；下一轮 cleanup 读取该值。
3. 用户发起项目导出后，服务读取当前已完成的 Generation，按 Project / Session 组织可用图片与 `history.json`，并将 ZIP 流返回浏览器下载。
4. Electron 用户点击“打开图片目录”时，渲染器通过桌面桥接请求主进程打开本机应用数据目录下的实际 `images/`；Web 端不暴露绝对路径，也不提供不可用按钮。

## 3. Interface Definition

- 设置查询与更新：同步 JSON API，表达“永不”或受限天数。
- 托管图片目录：API 只返回可移植的相对路径；桌面桥接负责将其解析到当前设备的应用数据目录并打开。
- `GET /api/projects/:id/export` 返回 ZIP。根目录的 `history.json` 在每条已完成生成中列出按编号排序的 `inputs[]`，每个 job 带 `sentPrompt`（无记录时为 null）。
- 导出服务按已完成生成的 ID 批量读取标注。有标注时，同一条生成同时包含 `inputs` 和规范化的 `annotations`。无标注时省略 `annotations`。ZIP 中没有临时 markup 图层。若存量标注损坏，接口在发送 ZIP 前返回 500 `INTERNAL_ERROR`。
- 输入条目保留角色、来源、可空 ID 与宽高。已入包的生成图复用原输出路径；上传图和本项目中来自未入包生成的现存图片归入 `inputs/`，同一来源和 ID 只占一份。所有 `file` 均相对 ZIP 根。
- `removed` 与生成详情一致。软删保留 ID 和宽高，外键置空时三者为 null。若图片已移除、文件缺失或源会话移出项目，导出写 `availability: "unavailable", file: null`，保留其余历史。导出不触发生成或改变图片状态。

## 4. Data Ownership & Responsibility

`app-settings` 拥有 `settings.json`；storage 拥有 `images/` 下的媒体文件及其生命周期；library / DB 拥有 Project、Session 和 Generation 历史；Electron 主进程拥有绝对路径解析与系统目录打开能力；浏览器仅拥有下载文件的最终保存位置。
