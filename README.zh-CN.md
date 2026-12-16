<div align="center">

<img src="./assets/brand/wordmark-plate.svg" width="560" alt="open-img generator">

### 所有生图模型，一个本地工作台

一条提示词同时交给多个生图模型，再用参考图和画布标注继续修改。所有图片都留在你自己的电脑上。<br>
支持 OpenAI、Google AI Studio、xAI、OpenRouter、通义 Qwen、豆包、SiliconFlow、fal.ai 和 ZenMux。

[![License](https://img.shields.io/badge/license-Apache--2.0-111111)](LICENSE) ![Node](https://img.shields.io/badge/node-20%20%7C%2022%20%7C%2024-111111) ![Next.js](https://img.shields.io/badge/Next.js-111111?logo=nextdotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-111111?logo=sqlite&logoColor=white) ![Windows x64](https://img.shields.io/badge/Windows-x64-0078D4) ![macOS](https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white)

**[功能](#功能)** &nbsp;·&nbsp; **[快速开始](#快速开始)** &nbsp;·&nbsp; **[Windows](#windows-桌面版)** &nbsp;·&nbsp; **[macOS](#macos-桌面版)** &nbsp;·&nbsp; [English](README.md) · **简体中文**

<br>

<img src="./assets/screenshots/generate.png" width="900" alt="生成页：同一条提示词交给 Qwen Image 3.0 Pro、Qwen Image 3.0 和 Wan 2.7 Image，三张结果并排显示">

</div>

<br>

## 功能

- **多模型并排对比**：一次运行就能把提示词交给九家服务商的模型，结果在同一个网格里对照。
- **图生图**：上传图片或拿已生成的图当参考图，自动编号，在提示词里直接写「图 1」「图 2」。
- **标注编辑**：用框选、点位和画笔标出要改的地方，每处写一句说明，直接生成下一版。目前支持 GPT Image 2.5 和 2.6。
- **参数跟着模型走**：宽高比、张数、画质、seed 和负面提示词，都以所选模型实际支持的为准。
- **数据留在本地**：图片、历史和设置都存在本机。API Key 只留在服务端，不会发到浏览器。
- **网页和桌面版**：支持浏览器、macOS 和 Windows x64，界面支持中英文。

<table>
<tr>
<td width="33%"><img src="./assets/screenshots/image-to-image.png" alt="图生图：灯塔和茶杯作为编号输入图，提示词里引用图 1 和图 2"></td>
<td width="67%"><img src="./assets/screenshots/image-edit.png" alt="图片编辑：框选小船、在太阳上打点、用画笔圈出海鸥，每处各有一条修改说明"></td>
</tr>
<tr>
<td align="center"><sub>图生图：输入图自动编号</sub></td>
<td align="center"><sub>编辑器：框选、点位和画笔标注</sub></td>
</tr>
</table>

喜欢的结果点一下爱心即可收藏。**图库**汇总所有工作区的收藏，**历史**保留每次生成的提示词、模型和输入图。

<table>
<tr>
<td width="50%"><img src="./assets/screenshots/gallery.png" alt="图库：收藏的图片，可按工作区和服务商筛选"></td>
<td width="50%"><img src="./assets/screenshots/history.png" alt="历史：每次生成的提示词、服务商和模型、状态与缩略图"></td>
</tr>
</table>

## 快速开始

直接下载 [Windows x64](#windows-桌面版) 或 [macOS Apple Silicon](#macos-桌面版) 桌面版，无需另装 Node.js。打开工作区，在「服务商」中填写 API Key 即可开始生图。

从源码运行网页版推荐使用 Node.js 24（也支持 20、22 LTS）。

```sh
nvm install && nvm use
cp .env.example .env.local   # 至少填一个服务商的 Key
npm ci
npm run dev
```

打开 [http://localhost:3000](http://localhost:3000)，新建一个工作区即可。各服务商的 Key 名称和可选配置见 [`.env.example`](.env.example)；Node 安装和代理设置见[开发说明](docs/development.md)。

## 桌面版更新

使用 v0.2.2 或更早版本的用户需要手动下载安装 v0.2.3。从 v0.2.3 起，应用启动时会检查更新。有新版时，点击首页左下角的箭头即可查看更新说明并下载，也可在「设置 → 关于」中手动检查。下载可在后台继续。安装包校验通过后，请等当前任务完成，再选择「退出并安装」。macOS 用户将应用拖入「应用程序」并选择替换，Windows 用户按安装程序提示操作。

## Windows 桌面版

从 [GitHub Releases](https://github.com/diverHansun/open-img-generator/releases/latest) 下载以 `-win-x64-setup.exe` 结尾的安装包（v0.2.2 起提供）。只需下载这一个文件，双击即可为当前用户安装。应用数据保存在 `%APPDATA%\open-img-generator\data`。

**安装包未签名，Windows 可能提示发布者未知。**

<details>
<summary>可选：校验下载文件</summary>

以 v0.2.3 为例，在下载目录用 PowerShell 运行以下命令，将结果与同一发布页 `SHA256SUMS.txt` 中 EXE 对应的值对比。

```powershell
Get-FileHash .\open-img-generator-0.2.3-win-x64-setup.exe -Algorithm SHA256
```

</details>

## macOS 桌面版

从 [GitHub Releases](https://github.com/diverHansun/open-img-generator/releases/latest) 下载 Apple Silicon 版 DMG，把 App 拖进「应用程序」后打开即可，无需安装 Node.js。

安装包没有经过 Apple Developer ID 签名和公证。如果 macOS 拦截首次启动，先用发布页的 SHA-256 校验值核对文件，再按 [Apple 的说明](https://support.apple.com/zh-cn/102445)在「系统设置 → 隐私与安全性」中打开。

## 开发

```sh
npm run typecheck
npm test
npm run build      # 之后运行 `npm start` 即为生产模式
```

自行打包桌面版时，使用 Node.js 24 运行 `npm ci`，然后在 Windows x64 上运行 `npm run desktop:package:win`，或在 Apple Silicon Mac 上运行 `npm run desktop:package:mac:arm64`。安装包生成在 `dist/desktop/`。另见 [macOS 分发指南](docs/mvp/desktop-shell/macos-distribution.md)。

更多内容见[开发说明](docs/development.md)。

## 许可证

[Apache License 2.0](LICENSE)。第三方服务商的服务条款、商标以及生成内容的相关权利，不在本许可证的授予范围内。
