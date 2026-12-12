# xAI Grok Imagine 图片生成接口文档

> 来源：根据 xAI 官方文档整理，整理时间 2026-10-25。
> - 生图指南：https://docs.x.ai/developers/model-capabilities/images/generation
> - REST 参考：https://docs.x.ai/developers/rest-api-reference/inference/images
> - 模型页：https://docs.x.ai/developers/models/grok-imagine-image-2.0
>
> 文档站的每一页都可以在 URL 后加 `.md` 获取 Markdown 版本。涉及价格、模型、字段，**接入前请以官方文档为准**。

## 接入范围

| 项目 | 取值 |
|---|---|
| Base URL | `https://api.x.ai/v1` |
| 端点 | `POST /images/generations`（文生图）；`POST /images/edits`（1–5 张参考图） |
| 鉴权 | `Authorization: Bearer $XAI_API_KEY` |
| 协议 | 同步（另有 `deferred: true` 的异步模式，本期不用） |
| 兼容性 | OpenAI SDK 兼容，扩展参数需放进 `extra_body` |
| 凭据名（本项目） | `XAI_API_KEY` |
| 申请 Key | https://console.x.ai/ |

## 模型

| 模型 ID | 价格 | 说明 |
|---|---|---|
| `grok-imagine-image-2.0` | $0.04 / 张 | **当前推荐的最新生图模型**，本项目只接这一个 |
| `grok-imagine-image-quality` | $0.05 / 张 | 旧款高质量模型 |
| `grok-imagine-image` | $0.02 / 张 | 旧款 |

`grok-imagine-image-2.0`：输入文本、图片，输出图片；支持 Batch；速率限制 6 RPS；区域 us-east-1、us-west-2。

## 请求参数（`POST /v1/images/generations`）

| 参数 | 类型 | 说明 |
|---|---|---|
| `model` | string | `grok-imagine-image-2.0` |
| `prompt` | string | 必填 |
| `n` | integer | 1–10，默认 1 |
| `aspect_ratio` | enum | `1:1`、`3:4`、`4:3`、`9:16`、`16:9`、`2:3`、`3:2`、`9:19.5`、`19.5:9`、`9:20`、`20:9`、`1:2`、`2:1`、`21:9`、`5:2`、`auto`（默认 `auto`） |
| `resolution` | enum | 指南列出 `1k`（默认）、`2k`；REST 参考另列 `1.5k` |
| `quality` | enum | `low` / `medium` / `auto`（默认 `auto`，生图时实际为 `low`）；只有 `grok-imagine-image-2.0` 支持 |
| `response_format` | enum | `url`（默认，临时地址）/ `b64_json` |
| `deferred` | bool | 异步模式，只支持 `url` 返回 |
| `user` | string | 终端用户标识 |

注意：小写 `k`（`1k` / `1.5k` / `2k`），与 Gemini 的大写 `1K` 不同。

### 计费细节

按实际出图的质量和分辨率计费（来自 OpenRouter 端点价目，与官方 $0.04 基础价一致）：

| 质量 / 分辨率 | 1k | 2k |
|---|---|---|
| low | $0.04 | $0.06 |
| medium | $0.06 | $0.08 |

## 响应

```json
{
  "data": [
    { "b64_json": "<base64，无 data: 前缀>", "mime_type": "image/jpeg" }
  ],
  "usage": { "cost_in_usd_ticks": 400000000, "input_tokens": 12, "output_tokens": 1200 }
}
```

- `mime_type` 一般是 `image/jpeg`，部分质量设置会返回 `image/png`；
- `url` 模式返回的是临时地址，需要尽快下载；
- `usage.cost_in_usd_ticks`：1 美元 = 10,000,000,000 ticks。

## 错误

错误体是扁平结构，和 OpenAI 的嵌套结构不同（2026-10-25 实测）：

```json
{ "code": "invalid-argument", "error": "Incorrect API key provided. ..." }
{ "code": "unauthenticated:no-credentials", "error": "No credentials presented." }
```

`code` 是 gRPC 风格，可能带 `:细节` 后缀。本项目按前缀分类：`unauthenticated` → 鉴权、`permission-denied` → 权限或余额、`not-found` → 模型、`invalid-argument` → 参数、`resource-exhausted` → 限流、`unavailable` → 服务不可用；其余按 HTTP 状态。

> **已知限制**：Key 填错时 xAI 返回的是 400 `invalid-argument`，和其他参数错误用的是同一个代码。项目不解析错误文本，所以这种情况会显示为"参数无效"，只有完全没带 Key 时才能识别为鉴权失败。

## 本项目接入取舍

- 只接 `grok-imagine-image-2.0`；
- **固定 `response_format: "b64_json"`**，不依赖临时 URL，也不用维护远程域名白名单；
- 质量开放 `low` / `medium`（不传时由服务端按 `auto` 处理）；
- `count` 上限 4；比例开放常用的 `1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3`、`2:1`、`1:2`、`21:9`、`5:2`；
- 默认 `1k`，`providerOptions.resolution` 支持 `1k`、`1.5k`、`2k`，大写 `K` 会归一化。


### JSON 编辑请求

一张参考图使用 `image: { "type": "image_url", "url": "<data URI>" }`，两至五张使用有序 `images: [{ "type": "image_url", "url": "<data URI>" }, ...]`。省略 `aspect_ratio` 时上游按首图选择比例。共享的输入预处理会保留 PNG、JPEG、WebP，按 Base64 data URI 计每图 10 MiB、合计 40 MiB。官方编辑指南支持 data URI；该指南未给出编辑端点专用的尺寸字节上限。响应仍固定为 `b64_json` 并读取 `data[].mime_type`。此模型开放普通图生图。[xAI 单图编辑](https://docs.grok.com/developers/model-capabilities/images/editing) · [xAI 多图编辑](https://docs.grok.com/developers/model-capabilities/images/multi-image-editing)
