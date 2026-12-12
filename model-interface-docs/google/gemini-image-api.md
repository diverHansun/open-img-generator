# Google AI Studio（Gemini API）图片生成接口文档

> 来源：根据 Google AI for Developers 官方文档整理，整理时间 2026-10-25。
> - 生图指南（generateContent 版）：https://ai.google.dev/gemini-api/docs/generate-content/image-generation
> - API 参考：https://ai.google.dev/api/generate-content
> - 价格：https://ai.google.dev/gemini-api/docs/pricing
> - Interactions API 概览：https://ai.google.dev/gemini-api/docs/interactions-overview
>
> 文档页 URL 加 `.md.txt` 可拿到 Markdown 版本。涉及价格、模型、字段，**接入前请以官方文档为准**。

## 接口选择

自 2026 年 6 月起，Google 推荐新项目使用 Interactions API（`POST /v1beta/interactions`），原来的 `generateContent` 标为 legacy，但仍在维护、可用。

**本项目选择 `generateContent`**：现有 ZenMux 适配器已经实现了这套请求和响应解析，可以直接复用。请求体构造集中在一个函数里，以后迁移到 Interactions API 只需改这一处。

## 接入范围

| 项目 | 取值 |
|---|---|
| 端点 | `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent` |
| 鉴权 | 请求头 `x-goog-api-key: $GEMINI_API_KEY` |
| 协议 | 同步 |
| 凭据名（本项目） | `GEMINI_API_KEY` |
| 申请 Key | https://aistudio.google.com/apikey |

> 指南里的 curl 示例用的是 `/v1/models/...`，API 参考写的是 `/v1beta/...`。本项目使用 API 参考给出的 `v1beta`。

## 模型

| 模型 ID | 名称 | 分辨率 | 比例 | 说明 |
|---|---|---|---|---|
| `gemini-nano-banana-3` | Nano Banana 3 | 1K / 2K / 4K / 8K | 14 种（含 1:4、4:1、1:8、8:1） | 文生图与最多 14 张参考图 |
| `gemini-nano-banana-2.1` | Nano Banana 2.1 | 1K / 2K / 4K | 14 种（含 1:4、4:1、1:8、8:1） | 2026-10 最新，Nano Banana 2 的升级版 |
| `gemini-3.1-flash-image` | Nano Banana 2 | 512 / 1K / 2K / 4K | 14 种 | |
| `gemini-3-pro-image` | Nano Banana Pro | 1K / 2K / 4K | 10 种（无 1:4、4:1、1:8、8:1） | 推理型，适合复杂设计和文字 |
| `gemini-3.1-flash-lite-image` | Nano Banana 2 Lite | 1K | 14 种 | 低延迟、低成本；模型页写明不支持 2K、4K |

- `gemini-2.5-flash-image` 已于 **2026-10-02 下线**，不要再接；
- Imagen 系列已全部关停；
- 所有生成图都带 SynthID 水印。

### 价格（生图模型**没有免费额度**）

| 模型 | 1K | 2K | 4K | 其他 |
|---|---|---|---|---|
| `gemini-3.1-flash-image` | $0.067 | $0.101 | $0.151 | 0.5K $0.045 |
| `gemini-3-pro-image` | $0.134 | $0.134 | $0.24 | 图片输出 $120/1M tokens |
| `gemini-nano-banana-2.1` | $0.0336 | $0.0504 | $0.113 | 图片输出 $30/1M tokens |

价格按输出图片 token 计算，以官方价格页为准。

## 请求（文生图）

```json
{
  "contents": [{ "role": "user", "parts": [{ "text": "<prompt>" }] }],
  "generationConfig": {
    "responseModalities": ["TEXT", "IMAGE"],
    "imageConfig": { "aspectRatio": "16:9", "imageSize": "2K" }
  }
}
```

| 字段 | 说明 |
|---|---|
| `responseModalities` | 默认 `["TEXT","IMAGE"]`；可设为 `["IMAGE"]` 只要图片 |
| `imageConfig.aspectRatio` | `1:1`、`1:4`、`4:1`、`1:8`、`8:1`、`2:3`、`3:2`、`3:4`、`4:3`、`4:5`、`5:4`、`9:16`、`16:9`、`21:9`；不传时默认 1:1（有参考图时跟随参考图） |
| `imageConfig.imageSize` | `512`、`1K`、`2K`、`4K`，**必须大写 K**；默认 `1K` |
| `candidateCount` | 生图模型一次只出一张，项目里 `count` 固定为 1 |

### 尺寸对照（Nano Banana 2.1，1K / 2K / 4K）

| 比例 | 1K | 2K | 4K |
|---|---|---|---|
| 1:1 | 1024x1024 | 2048x2048 | 4096x4096 |
| 3:2 | 1264x848 | 2528x1696 | 5056x3392 |
| 2:3 | 848x1264 | 1696x2528 | 3392x5056 |
| 4:3 | 1200x896 | 2400x1792 | 4800x3584 |
| 3:4 | 896x1200 | 1792x2400 | 3584x4800 |
| 16:9 | 1376x768 | 2752x1536 | 5504x3072 |
| 9:16 | 768x1376 | 1536x2752 | 3072x5504 |
| 21:9 | 1584x672 | 3168x1344 | 6336x2688 |

其余模型的尺寸表见官方文档，同一比例下 1K / 2K / 4K 的像素基本一致。

## 响应

```json
{
  "candidates": [{
    "content": { "parts": [
      { "text": "..." },
      { "inlineData": { "mimeType": "image/png", "data": "<base64>" } }
    ]},
    "finishReason": "STOP"
  }],
  "promptFeedback": { "blockReason": "SAFETY" }
}
```

- 图片在 `candidates[].content.parts[].inlineData`（REST 是驼峰命名）；
- 推理型模型的 `parts` 里可能有 `thought: true` 的中间图，需要跳过；
- 没有图片时，检查 `promptFeedback.blockReason` 或 `candidates[].finishReason`（`SAFETY`、`IMAGE_SAFETY`、`PROHIBITED_CONTENT` 等）判断是否被安全策略拦截。

## 错误

```json
{ "error": { "code": 400, "message": "...", "status": "INVALID_ARGUMENT" } }
```

| HTTP | `status` | 本项目诊断分类 |
|---|---|---|
| 400 | `INVALID_ARGUMENT` | `input_invalid` |
| 400 | `FAILED_PRECONDITION`（如所在地区或免费层不可用） | `billing_or_access` |
| 401 | `UNAUTHENTICATED` | `authentication` |
| 403 | `PERMISSION_DENIED` | `billing_or_access` |
| 404 | `NOT_FOUND` | `model_or_endpoint` |
| 429 | `RESOURCE_EXHAUSTED` | `rate_limited` |
| 500 / 503 / 504 | `INTERNAL` / `UNAVAILABLE` / `DEADLINE_EXCEEDED` | `provider_unavailable` |

## 本项目接入取舍

- 接五个在售模型：`gemini-nano-banana-3`、`gemini-nano-banana-2.1`、`gemini-3.1-flash-image`、`gemini-3-pro-image`、`gemini-3.1-flash-lite-image`；
- `count` 固定为 1；
- 分辨率默认 `1K`，适配器支持通过 `providerOptions.imageSize` 传其他档位（按模型白名单过滤）；
- 安全拦截（无图且有 blockReason / 安全类 finishReason）归类为 `content_policy`。


Nano Banana 3 的参考图按顺序作为 `inlineData` 放在提示词之前。Google 和 ZenMux 的本地内联输入预算为 20 MB JSON，预留 256 KiB 给提示词和结构开销。当前只接受普通参考图。

8K 以像素面积计，1:1 对应 8192×8192，16:9 对应 10880×6120。Nano Banana 3 的 8K 同步响应允许约 354 MiB JSON，四个渠道的服务端图片存储上限为 264 MiB。其他图像目标的默认值仍为 36 MiB 内联 JSON 和 25 MiB 单图。PNG、JPEG、WebP 走现有签名校验，内联结果按块解码到暂存文件，数据库快照只保存暂存引用。

同步超时仍为 180 秒。HTTP 层会将整段 JSON 缓冲并解析，峰值可能包含响应分块、连续字节缓冲、JSON 字符串和 Base64 字符串。高分辨率并发的内存优化需要覆盖这些阶段。默认 sharp 解码像素上限高于约 67 MP 的 8K 输出，普通结果入库不需要解码整张图。[Google 图片生成指南](https://ai.google.dev/gemini-api/docs/generate-content/image-generation)
