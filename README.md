<div align="center">

<img src="./assets/brand/wordmark-plate.svg" width="560" alt="open-img generator">

### Every image model. One local studio.

Write one prompt, run it on several image models at once, then refine the results with reference images and on-canvas markup. Everything stays on your machine.<br>
Works with OpenAI, Google AI Studio, xAI, OpenRouter, Qwen, Doubao, SiliconFlow, fal.ai and ZenMux.

[![License](https://img.shields.io/badge/license-Apache--2.0-111111)](LICENSE) ![Node](https://img.shields.io/badge/node-20%20%7C%2022%20%7C%2024-111111) ![Next.js](https://img.shields.io/badge/Next.js-111111?logo=nextdotjs&logoColor=white) ![SQLite](https://img.shields.io/badge/SQLite-111111?logo=sqlite&logoColor=white) ![macOS](https://img.shields.io/badge/macOS-000000?logo=apple&logoColor=white)

**[Features](#features)** &nbsp;·&nbsp; **[Quick start](#quick-start)** &nbsp;·&nbsp; **[Desktop app](#macos-desktop-app)** &nbsp;·&nbsp; **English** · [简体中文](README.zh-CN.md)

<br>

<img src="./assets/screenshots/generate.png" width="900" alt="The Generate page: one prompt sent to Qwen Image 3.0 Pro, Qwen Image 3.0 and Wan 2.7 Image, with the three results side by side">

</div>

<br>

## Features

- **Compare models side by side.** Send one prompt to models from nine providers in a single run and see the results in one grid.
- **Image to image.** Use uploads or earlier results as references, number them, and refer to them in the prompt.
- **Edit with markup.** Box, pin or brush the parts to change, add a note to each, and generate the next version. Works with GPT Image 2.5 and 2.6.
- **Model-aware controls.** Aspect ratio, image count, quality, seed and negative prompt follow what each model supports.
- **Local first.** Images, history and settings stay on your disk. API keys stay on the server and never reach the browser.
- **Web and desktop.** Run it in the browser, on macOS or on Windows x64, in English or Simplified Chinese.

<table>
<tr>
<td width="33%"><img src="./assets/screenshots/image-to-image.png" alt="Image to image: a lighthouse and a teacup added as numbered inputs, with a prompt that refers to image 1 and image 2"></td>
<td width="67%"><img src="./assets/screenshots/image-edit.png" alt="Image editor: a box around a rowboat, a pin on the sun and a brush circle around seagulls, each with its own instruction"></td>
</tr>
<tr>
<td align="center"><sub>Image to image with numbered references</sub></td>
<td align="center"><sub>Box, pin and brush markup in the editor</sub></td>
</tr>
</table>

Favorite the results you like. **Gallery** collects favorites from every workspace, and **History** keeps every run with its prompt, models and inputs.

<table>
<tr>
<td width="50%"><img src="./assets/screenshots/gallery.png" alt="Gallery: favorite images filtered by workspace and provider"></td>
<td width="50%"><img src="./assets/screenshots/history.png" alt="History: generations with prompt, provider and model, status and thumbnails"></td>
</tr>
</table>

## Quick start

On a Mac, you can [download the desktop app](#macos-desktop-app) instead. To run from source with Node.js 24 (20 and 22 LTS also work):

```sh
nvm install && nvm use
cp .env.example .env.local   # fill in at least one provider key
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and create a workspace. [`.env.example`](.env.example) lists every provider key and optional setting; Node setup tips and proxy details are in the [development notes](docs/development.md).

## Windows desktop app

Open a successful main branch build in [GitHub Actions](https://github.com/diverHansun/open-img-generator/actions/workflows/desktop.yml), download and extract `open-img-generator-win-x64`, then run the installer. You don't need Node.js to use the app.

On Windows x64 with Node.js 24, run `npm ci` followed by `npm run desktop:package:win`. Open `dist/desktop/open-img-generator-<version>-win-x64-setup.exe` to install for the current user. The installer is unsigned. The app bundles its runtime and stores data in `%APPDATA%\open-img-generator\data`.

## macOS desktop app

Download the Apple Silicon DMG from [GitHub Releases](https://github.com/diverHansun/open-img-generator/releases/latest), drag the app into Applications and open it. Node.js is not required.

The build is not signed with an Apple Developer ID or notarized. If macOS blocks the first launch, check the download against the SHA-256 checksum on the release page, then follow [Apple's instructions](https://support.apple.com/en-us/102445). To build it yourself, run `npm run desktop:package:mac:arm64` and see the [macOS distribution guide](docs/mvp/desktop-shell/macos-distribution.md).

## Development

```sh
npm run typecheck
npm test
npm run build      # then `npm start` for production
```

More in the [development notes](docs/development.md).

## License

[Apache License 2.0](LICENSE). This license does not cover third-party providers' terms of service, trademarks, or rights to generated content.
