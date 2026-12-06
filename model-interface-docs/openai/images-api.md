# OpenAI 官方 Images API 接口文档

> 来源：根据 OpenAI 官方文档整理，整理时间 2026-10-25；GPT Image 2.6 于 2026-11-09 补充；`/v1/images/edits` 与 `markup` 线协议于 **2026-12-06** 对照官方文档核实更新。
> - 生图与编辑指南：https://developers.openai.com/api/docs/guides/image-generation
> - API 参考：https://developers.openai.com/api/reference/resources/images
> - 模型页：https://developers.openai.com/api/docs/models/gpt-image-2.6-sunburst 、https://developers.openai.com/api/docs/models/gpt-image-2.6-flare 、https://developers.openai.com/api/docs/models/gpt-image-2.5-sunburst 、https://developers.openai.com/api/docs/models/gpt-image-2.5-flare
>
> 涉及价格、模型、字段，**接入前请以官方文档为准**。本项目文生图走 `/v1/images/generations`，图生图与标注编辑走 `/v1/images/edits`（图生图已接入，标注字段留给 Branch 2）。

## 接入范围

| 项目 | 取值 |
|---|---|
| Base URL | `https://api.openai.com/v1` |
| 端点 | `POST /images/generations`（文生图）；`POST /images/edits`（图生图与 `markup` 标注编辑，JSON 请求） |
| 鉴权 | `Authorization: Bearer $OPENAI_API_KEY` |
| 协议 | 同步，单次 HTTP 返回结果 |
| 凭据名（本项目） | `OPENAI_API_KEY` |
| 申请 Key | https://platform.openai.com/api-keys |

> **组织验证**：官方说明使用 GPT Image 模型时，部分组织需要先完成 [API Organization Verification](https://help.openai.com/en/articles/10910291-api-organization-verification)，否则会返回 403。

## 模型

| 模型 ID | 定位 | 默认快照 |
|---|---|---|
| `gpt-image-2.6-sunburst` | 2.6 代，适合细节丰富的构图与编辑（2026-10-28 发布） | `gpt-image-2.6-sunburst`（暂无日期快照） |
| `gpt-image-2.6-flare` | 2.6 代，适合快速迭代 | `gpt-image-2.6-flare`（暂无日期快照） |
| `gpt-image-2.5-sunburst` | 最强的生图与编辑模型，适合对编辑精度要求最高的场景 | `gpt-image-2.5-sunburst-2026-09-08` |
| `gpt-image-2.5-flare` | 速度最快的高质量日常生图模型 | `gpt-image-2.5-flare-2026-09-08` |

2.5 两个模型都支持 `/images/generations`、`/images/edits`、Batch；不支持 Chat Completions。2.6 两个模型只支持 `/images/generations` 和 `/images/edits`（模型页标注不支持 Batch）。

### GPT Image 2.6 新增能力

- **`complexity`**：`low` / `medium` / `high`，控制出图前的规划量，不传时默认 `high`；与渲染质量 `quality` 相互独立，不额外收费。复杂度越高延迟越大，也可能引入多余改动；
- **SVG 输出**：`output_format: "svg"`，要求 `n = 1`，返回的 `b64_json` 是 UTF-8 的 SVG 文本，另按"作者模型"的 token 计费；
- **GIF 动图输出**：`output_format: "gif"`，配合 `frame_count`（2–16，默认 9）和 `frame_duration_ms`（20–2000，默认 200）；需要开通 GIF 预览权限；
- **标注引导编辑（markup）**：仅 `POST /v1/images/edits`，GPT Image 2.5 / 2.6 四款模型均支持（Branch 2 Stage 2c 接入，见下方编辑请求参数）；
- 尺寸规则、价格（图片输出 $30/1M tokens）与 2.5 相同。

**质量档位**：官方 API 参考里只明确写了 2.5 支持 `xhigh` / `max`。2026-11-09 实测：2.6 的 `quality: "xhigh"` 能通过参数校验（报错的是后面的其他字段）；OpenRouter 的模型发现接口也为 2.6 声明了 `auto` … `max` 全部六档。因此本项目对 2.6 同样开放六档。

### 价格（按 token 计费，两者相同）

| 项目 | 价格 / 1M tokens |
|---|---|
| 文本输入 | $5（缓存 $1.25） |
| 图片输入 | $8（缓存 $2） |
| 图片输出 | $30（Batch $15） |

### 速率限制（默认）

| Tier | TPM | IPM |
|---|---:|---:|
| Build | 250,000 | 20 |
| Launch | 3,000,000 | 150 |
| Grow | 8,000,000 | 250 |

## 请求参数（`POST /v1/images/generations`）

| 参数 | 类型 | 说明 |
|---|---|---|
| `model` | string | 必填，见上表 |
| `prompt` | string | 必填 |
| `n` | integer | 1–10 |
| `size` | string | `auto`、`1024x1024`、`1536x1024`、`1024x1536`，或任意 `WIDTHxHEIGHT`（见下） |
| `quality` | enum | `low` / `medium` / `high` / `xhigh` / `max` / `auto`（默认 `auto`） |
| `background` | enum | `transparent` / `opaque` / `auto`；透明需配合 `png` 或 `webp` |
| `output_format` | enum | `png`（默认）/ `jpeg` / `webp` |
| `output_compression` | integer | 0–100，仅 `jpeg` / `webp` |
| `moderation` | enum | `low` / `auto`（默认） |
| `stream` / `partial_images` | bool / 0–3 | 流式返回中间图，本期不使用 |
| `response_format` | enum | GPT Image 模型**不支持** `url`，始终返回 `b64_json` |
| `safety_identifier` | string | 可选的终端用户标识 |

### 自定义尺寸规则

- 宽、高都必须是 16 的倍数；
- 长宽比在 1:3 到 3:1 之间；
- 单边不超过 3840，最大 `3840x2160`；总像素 655,360 – 8,294,400；
- 超过 `2560x1440` 属于实验性质。

### 质量档位

- `low` 适合草稿；`xhigh` / `max` 明显更慢、更贵（输出 token 更多）。
- 官方提示：复杂提示词可能需要约 **2 分钟**。本项目同步请求预算是 180 秒，`xhigh` / `max` 存在超时风险。

## 响应

```json
{
  "created": 1789000000,
  "background": "opaque",
  "output_format": "png",
  "quality": "high",
  "size": "1024x1024",
  "data": [{ "b64_json": "<base64>" }],
  "usage": { "input_tokens": 50, "output_tokens": 4160, "total_tokens": 4210 }
}
```

- 图片只在 `data[].b64_json`，不含 `data:` 前缀；
- `output_format` 决定 MIME：`png` → `image/png`，`jpeg` → `image/jpeg`，`webp` → `image/webp`；
- GPT Image 不返回 `revised_prompt`。

## 错误

统一结构：

```json
{ "error": { "message": "...", "type": "invalid_request_error", "param": "size", "code": "..." } }
```

| HTTP | 常见 `code` / 场景 | 本项目诊断分类 |
|---|---|---|
| 400 | `invalid_value`、参数错误 | `input_invalid` |
| 400 | `moderation_blocked`、`content_policy_violation` | `content_policy` |
| 401 | `invalid_api_key` | `authentication` |
| 403 | 组织未验证、无模型权限 | `billing_or_access` |
| 404 | `model_not_found` | `model_or_endpoint` |
| 429 | `rate_limit_exceeded` | `rate_limited` |
| 429 | `insufficient_quota`、`billing_hard_limit_reached` | `billing_or_access` |
| 5xx | 服务端错误 | `provider_unavailable` |

请求 ID 在响应头 `x-request-id`。

## 请求参数（`POST /v1/images/edits`，2026-12-06 核实）

沿用 JSON 请求体（`Content-Type: application/json`），响应结构与 `/v1/images/generations` 一致：

| 参数 | 类型 | 说明 |
|---|---|---|
| `model` | string | 必填，GPT Image 2.5 / 2.6 四款模型均支持 |
| `prompt` | string | 必填 |
| `images` | array | 必填，最多 **16 张**输入图；每项形态为 `{ "image_url": "<data URL 或公网 URL>" }`；第 1 张（`images[0]`）为主图 |
| `markup` | object | 可选，标注引导图层；形态为 `{ "image_url": "<透明 PNG data URL>" }`，须与 `images[0]` 像素尺寸完全一致，且与 `mask` 互斥 |
| `n` / `size` / `quality` / 白名单 providerOptions | 同上 | 沿用生成端点各模型合法参数白名单（2.6 支持 `complexity`） |

## 本项目接入取舍

本应用将每张编码后的 data URL 限在 10 MiB。上游对整个 JSON 请求体的大小限制仍待核实。

- 2.6 与 2.5 四个模型都接入，2.6 排在前面；
- `complexity` 只对 2.6 开放，通过 `providerOptions.complexity` 透传，界面暂不提供选择（默认 `high`）；
- `output_format` 只透传 `png` / `jpeg` / `webp`：存储层按文件头只接受这三种位图，`gif` / `svg` 会在出图（已计费）后被拒，所以在请求前就丢弃；
- 文生图走 `/v1/images/generations`，有输入图时走 `/v1/images/edits`（`images: [{ image_url: dataUrl }]`，最多 16 张），有标注时同时发送与主图同尺寸的透明 PNG 图层 `markup.image_url`（已通过 MSW 契约验收，LIVE-1 待授权）；`count` 上限设为 4（官方允许 10），避免 36 MiB 内联响应上限和 180 秒超时；
- 比例映射到标准尺寸：`1:1` → `1024x1024`，`3:2` → `1536x1024`，`2:3` → `1024x1536`；
- 开放全部质量档位，界面上选中 `xhigh` / `max` 时给出"较贵、较慢"的提示。
