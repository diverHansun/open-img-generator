# OpenRouter Image API 接口文档

> 来源：根据 OpenRouter 官方文档和公开的模型发现接口整理，整理时间 2026-10-25；`input_references`、`markup` 及全部 12 款模型输入上限于 **2026-12-06** 对照官方文档与实时发现接口核实更新。
> - 生图与编辑指南：https://openrouter.ai/docs/guides/overview/multimodal/image-generation
> - 错误说明：https://openrouter.ai/docs/api/reference/errors-and-debugging
> - 模型发现：`GET https://openrouter.ai/api/v1/images/models`（无需 Key）
> - 端点详情：`GET https://openrouter.ai/api/v1/images/models/{model}/endpoints`
>
> 文档页 URL 加 `.md` 可拿到 Markdown 版本。模型参数以发现接口的实时返回为准。

## 接入范围

| 项目 | 取值 |
|---|---|
| 端点 | `POST https://openrouter.ai/api/v1/images`（专用 Image API，不走 chat/completions） |
| 鉴权 | `Authorization: Bearer $OPENROUTER_API_KEY` |
| 协议 | 同步；部分模型支持 `stream: true`，本期不用 |
| 凭据名（本项目） | `OPENROUTER_API_KEY` |
| 申请 Key | https://openrouter.ai/settings/keys |

## 通用请求参数

| 参数 | 说明 |
|---|---|
| `model` | 模型 slug，如 `openai/gpt-image-2.5-sunburst` |
| `prompt` | 必填 |
| `n` | 1–10；每个模型上限不同 |
| `resolution` | 归一化档位：`512`、`768`、`1K`、`1.5K`、`2K`、`4K`，由 OpenRouter 换算成各家尺寸 |
| `aspect_ratio` | 归一化比例，`auto` 表示由服务商决定；超出范围的值会被收敛到服务商支持的子集 |
| `size` | 简写：档位（`"2K"`）或像素（`"2048x2048"`）；像素尺寸与 `resolution` / `aspect_ratio` 冲突时返回 400 |
| `quality` | `auto` / `low` / `medium` / `high`，以及各模型额外支持的档位；不支持的模型会忽略 |
| `output_format` | `png` / `jpeg` / `webp` / `svg`（仅矢量模型） |
| `background` | `auto` / `transparent` / `opaque` |
| `output_compression` | 0–100 |
| `seed` | 部分模型支持 |
| `input_references` | 参考图数组（图生图，已接入），每项形态为 `{ "type": "image_url", "image_url": { "url": "<data URL>" } }`（与 OpenAI 直连的外层结构不同，不可共用） |
| `markup` | 顶层标注引导图层（Branch 2 Stage 2c 接入），形态为 `{ "type": "image_url", "image_url": { "url": "<透明 PNG data URL>" } }`；GPT Image 2.6 按官方 Image API 指南支持（发现接口未单列 `markup`，以授权实测 LIVE-1 为准） |
| `provider` | 路由控制：`only`、`order`、`ignore`、`sort`、`allow_fallbacks`、`options` |

**每个模型实际接受哪些参数，以端点详情里的 `supported_parameters` 为准**；表里没有的键表示不支持。

## 响应

```json
{
  "created": 1748372400,
  "data": [{ "b64_json": "<base64>", "media_type": "image/png" }],
  "usage": { "prompt_tokens": 0, "completion_tokens": 4175, "total_tokens": 4175, "cost": 0.04 }
}
```

- 图片总是 Base64；`media_type` 能识别时一定返回，未知时省略；
- 矢量模型可能返回 `image/svg+xml`，本项目只接位图模型。

## 错误

```json
{ "error": { "code": 402, "message": "...", "metadata": { } } }
```

| HTTP | 含义 | 本项目诊断分类 |
|---|---|---|
| 400 | 参数无效 | `input_invalid` |
| 401 | Key 无效或已禁用 | `authentication` |
| 402 | 余额不足 | `billing_or_access` |
| 403 | 权限不足、护栏或审核拦截 | `billing_or_access`（审核拦截时 `metadata.reasons` 有值，归为 `content_policy`） |
| 408 | 请求超时 | `request_timeout` |
| 429 | 限流（带 `Retry-After`） | `rate_limited` |
| 502 | 模型下线或上游返回无效 | `provider_unavailable` |
| 503 | 没有满足路由条件的服务商（带 `Retry-After`） | `provider_unavailable` |

## 本项目接入的模型（2026-10-25 发现接口实时数据）

| 模型 slug | 名称 | 上游 | `n` | 比例 | 分辨率 | 质量 | 其他 | 价格 |
|---|---|---|---|---|---|---|---|---|
| `openai/gpt-image-2.6-sunburst` | GPT Image 2.6 Sunburst | OpenAI | 1–10 | 同 2.5 | — | `auto` `low` `medium` `high` `xhigh` `max` | background、output_compression；`output_format` 多了 `gif`（本项目不透传） | 按 token：图片输出 $30/1M |
| `openai/gpt-image-2.6-flare` | GPT Image 2.6 Flare | OpenAI | 1–10 | 同 2.5 | — | 同上 | 同上 | 同上 |
| `openai/gpt-image-2.5-sunburst` | GPT Image 2.5 Sunburst | OpenAI | 1–10 | `1:1` `3:2` `2:3` `4:3` `3:4` `16:9` `9:16` `21:9` `auto` | — | `auto` `low` `medium` `high` `xhigh` `max` | background、output_compression；透传 `moderation` | 按 token：图片输出 $30/1M |
| `openai/gpt-image-2.5-flare` | GPT Image 2.5 Flare | OpenAI | 1–10 | 同上 | — | 同上 | 同上 | 同上 |
| `google/gemini-nano-banana-3` | Nano Banana 3 | Google | 1 | `1:1` `1:4` `1:8` `2:3` `3:2` `3:4` `4:1` `4:3` `4:5` `5:4` `8:1` `9:16` `16:9` `21:9` | `1K` `2K` `4K` `8K` | — | 同一路由处理普通参考图 |
| `google/gemini-nano-banana-2.1` | Nano Banana 2.1 | Google AI Studio | 1 | `1:1` `1:4` `1:8` `2:3` `3:2` `3:4` `4:1` `4:3` `4:5` `5:4` `8:1` `9:16` `16:9` `21:9` | `1K` `2K` `4K` | — | 透传 `cachedContent` | 按 token：图片输出 $30/1M |
| `x-ai/grok-imagine-image-2.0` | Grok Imagine Image 2.0 | xAI | 1 | `1:1` `3:4` `4:3` `9:16` `16:9` `2:3` `3:2` `9:19.5` `19.5:9` `9:20` `20:9` `1:2` `2:1` `auto` | `1K` `2K` | `low` `medium` | — | low 1K $0.04 / 2K $0.06；medium 1K $0.06 / 2K $0.08 |
| `qwen/qwen-image-2.1-pro` | Qwen Image 2.1 Pro | Alibaba Cloud Int. | 1–6 | `1:1` `1:2` `1:4` `2:1` `2:3` `3:2` `3:4` `4:1` `4:3` `4:5` `5:4` `9:16` `16:9` | `1K` `2K` | — | seed | $0.046 / 张 |
| `qwen/qwen-image-2.1-turbo` | Qwen Image 2.1 Turbo | Alibaba Cloud Int. | 1–6 | 同上 | `1K` `2K` | — | seed | $0.0184 / 张 |
| `black-forest-labs/flux-3-image` | FLUX 3 Image | Black Forest Labs | 1 | `21:9` `2:1` `16:9` `3:2` `7:5` `4:3` `5:4` `1:1` `4:5` `3:4` `5:7` `2:3` `9:16` `1:2` `9:21` | `768` `1K`（本项目默认）`1.5K` `2K` `4K` | — | 无 seed | $0.048 / 1K 图（2026-11-09 补充） |
| `microsoft/mai-image-2.6` | MAI-Image 2.6 | Microsoft AI | 1 | `1:1` `4:3` `3:4` `16:9` `9:16` `3:2` `2:3` | — | — | 仅比例 | 按 token（2026-11-09 补充） |
| `microsoft/mai-image-2.6-flash` | MAI-Image 2.6 Flash | Microsoft AI | 1 | 同上 | — | — | 低延迟低价档 | 按 token（2026-11-09 补充） |
| `meta/muse-image` | Muse Image | Meta | — | — | — | — | — | $0.01 / 张 |

### 图生图输入上限与约束（2026-12-06 公开 endpoint discovery 实时核实）

| 模型 slug | `maxImages` | 区域控制 / 补充限制 |
|---|---:|---|
| `openai/gpt-image-2.6-sunburst`、`openai/gpt-image-2.6-flare` | 16 | 支持 `markup`（已接入并通过 MSW 契约验收，LIVE-1 待授权） |
| `openai/gpt-image-2.5-sunburst`、`openai/gpt-image-2.5-flare` | 16 | 本期不声明 `markup` |
| `google/gemini-nano-banana-3` | 14 | — |
| `google/gemini-nano-banana-2.1` | 14 | — |
| `x-ai/grok-imagine-image-2.0` | 5 | — |
| `qwen/qwen-image-2.1-pro`、`qwen/qwen-image-2.1-turbo` | 10 | — |
| `black-forest-labs/flux-3-image` | 10 | 短边 ≥ 256px，总像素 ≤ 16,777,216 |
| `microsoft/mai-image-2.6`、`microsoft/mai-image-2.6-flash` | 5 | — |
| `meta/muse-image` | 10 | 2026-12-06 复核发现接口已返回有效端点与 10 张上限（下文早期“端点为空”备注已过时） |

> 注：普通上游若未在发现接口明示单张字节上限，区分厂商硬上限与本应用保守传输预算。

### 关于 Meta Muse Image（历史备注）

模型页显示在售（$0.01/张，P50 延迟约 17 秒，可用率 99%），介绍为"先推理再出图"的 agent 型生图模型，支持文生图、编辑、多图合成。但发现接口里它的 `supported_parameters` 为空，端点详情返回的 `endpoints` 也是空数组，**没有声明任何可调参数**。

当前文生图发送 `model` 和 `prompt`；图生图另传最多 10 个 `input_references`。

## 本项目接入取舍

本应用将每张编码后的 data URL 限在 10 MiB。上游对整个 JSON 请求体的大小限制仍待核实。

- 能力表静态写死，不在运行时拉取模型目录；
- 2.6 两个模型于 2026-11-09 按发现接口补充；
- `count` 上限：GPT Image 各模型按项目统一取 4，Qwen 取 4，其余 1；
- GPT Image 两个模型开放全部质量档位（含 `xhigh` / `max`），选中高档位时界面提示"较贵、较慢"；
- 只发送端点声明过的参数，避免不同上游对未知参数的处理不一致；
- 不设置 `provider` 路由，交给 OpenRouter 默认策略。

Nano Banana 3 通过 `providerOptions.resolution` 指定档位（默认 `1K`），参考图仍走有序 `input_references`。[OpenRouter 端点目录](https://openrouter.ai/api/v1/images/models/google/gemini-nano-banana-3/endpoints)
