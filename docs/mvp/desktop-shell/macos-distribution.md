# macOS 分发、签名与公证

从 [GitHub Releases](https://github.com/diverHansun/open-img-generator/releases/latest) 下载桌面版。自 v0.2.1 起，发布页提供 arm64 和 x64 DMG。应用使用临时签名（ad hoc），未经过 Apple Developer ID 签名和公证。

## 1. 本机生成与试装

推荐使用仓库声明的偶数版本 Node.js LTS（当前推荐 Node.js 24）：

```bash
npm ci
npm run preflight
npm run desktop:package:mac:arm64
npm run desktop:package:mac:x64
```

输出位置：

- `dist/desktop/open-img-generator-<版本>-arm64.dmg`
- `dist/desktop/open-img-generator-<版本>-x64.dmg`

Apple Silicon 机器选择 arm64，Intel 机器选择 x64。打开 DMG 后把 App 拖到 `/Applications`。下载后可以运行 `shasum -a 256 <文件名>`，和发布页的 `SHA256SUMS.txt` 对照。若首次启动被 macOS 拦截，按 [Apple 的说明](https://support.apple.com/zh-cn/102445) 在「系统设置 → 隐私与安全性」中选择「仍要打开」。

桌面数据默认位于：

```text
~/Library/Application Support/open-img-generator/
  data/               # 业务数据，结构与 web 端仓库 data/ 一致；备份只需这一个目录
    app.db
    images/
    config/
    logs/desktop.log
  browser/            # Chromium 会话数据（Cookies、Local Storage、HTTP/GPU 缓存等），可重建
  Singleton* 等        # Chromium 必须放在根目录的少量文件
```

开发模式使用 `open-img-generator-dev`，不会和安装版共用业务数据：数据库迁移只能向前，且凭据主密钥绑定当前运行的程序。开发模式的 `next dev` 使用独立的 `.next-desktop/`，可与 web 端 `npm run dev` 同时运行。安装版的新用户目录从空数据库开始，不自动迁移仓库 `data/` 或浏览器开发数据。

## 2. 申请 Developer ID

1. 加入 Apple Developer Program，并确定发布者的个人或组织法律主体。
2. 在 Apple Developer Certificates 中创建 `Developer ID Application` 证书；DMG 直接分发不需要 `Developer ID Installer` 证书。
3. 把证书及私钥保存在登录 Keychain；若用于 CI，再从 Keychain Access 导出带密码的 `.p12`，证书和密码只能放在本机安全存储或 CI Secret，不能提交到仓库。
4. 在 App Store Connect 创建 API Key，记录 Key ID 和 Issuer ID，并只下载一次 `.p8` 私钥；API Key 方式更适合自动化公证。

Apple 的 [Developer ID 说明](https://developer.apple.com/support/developer-id/) 和 [公证说明](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution) 是最终依据。

## 3. 启用签名与公证

当前构建配置只有在 `DESKTOP_SIGNING_ENABLED=1` 时才强制签名、开启 Hardened Runtime 并请求公证。使用 App Store Connect API Key 时，在本机 shell 或 CI Secret 注入下列值：

```bash
export DESKTOP_SIGNING_ENABLED=1
export CSC_LINK=/absolute/private/path/developer-id-application.p12
export CSC_KEY_PASSWORD='p12-password'
export APPLE_API_KEY=/absolute/private/path/AuthKey_KEYID.p8
export APPLE_API_KEY_ID='KEYID'
export APPLE_API_ISSUER='ISSUER-UUID'

npm run desktop:package:mac:arm64
npm run desktop:package:mac:x64
```

这些变量均不得写进 `.env` 或提交到 Git。electron-builder 也支持 Apple ID 专用密码和预存的 `notarytool` Keychain profile；项目首选 API Key。具体变量约束见 [electron-builder macOS 签名](https://www.electron.build/docs/features/code-signing/code-signing-mac/) 与 [公证文档](https://www.electron.build/docs/notarization/)。

## 4. 签名版发布前验证

启用 Developer ID 签名与公证后，对两个架构分别检查签名、Gatekeeper 和 stapled ticket。下面以 arm64 为例，将文件名中的版本替换为本次构建的版本。

```bash
codesign --verify --deep --strict --verbose=2 \
  'dist/desktop/mac-arm64/open image generator.app'
spctl --assess --verbose --type exec \
  'dist/desktop/mac-arm64/open image generator.app'
xcrun stapler validate \
  'dist/desktop/open-img-generator-<版本>-arm64.dmg'
```

然后在一台没有开发 Keychain、没有仓库环境变量的干净 Mac 用户账户上完成：首次启动、Keychain 保存与重启恢复 API Key、生成图片、下载目录、项目导出、打开数据目录、退出后无残留本机服务。x64 包还必须在真实 Intel Mac 或等价 CI 上完成启动验收。

## 5. 在 GitHub Actions 构建安装包

从 Actions 手动运行 **macOS desktop packages**，选择对应的发布提交所在分支或标签。两个任务分别在 Apple Silicon 和 Intel macOS 上打包，挂载 DMG，从其中的 App 验证 SQLite、图片处理和本地服务。把两个 DMG 和相应的 SHA-256 校验值一同添加到 Release。
