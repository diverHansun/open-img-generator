# Development notes

Details that the [README](../README.md) leaves out: Node setup, dependency rules, provider networking and live provider checks.

## Node.js

Node 20, 22 and 24 LTS are supported, and `.nvmrc` pins 24. Don't use a Current release: the SQLite native module (`better-sqlite3`) is only tested on LTS.

```sh
nvm install && nvm use
```

On macOS you can use Homebrew and direnv instead: run `brew install node@24 direnv`, read `.envrc`, then run `direnv allow .`. It only puts Homebrew's `node@24/bin` first on `PATH` inside this folder.

If you installed dependencies under another Node major version, switch to Node 24 and run `npm ci` again so SQLite is rebuilt. If the only error is a `better-sqlite3` `NODE_MODULE_VERSION` mismatch, `npm rebuild better-sqlite3` is enough, and your database is kept.

## Dependencies

The project uses npm only (`package-lock.json`). Dependency install scripts run only when listed in `allowScripts` in `package.json`; after adding a dependency that needs one, review it and run `npm install-scripts approve <pkg>`.

## Provider keys

The web server reads provider keys from `.env.local` and from your shell environment, so a key you already export for other tools (for example `OPENAI_API_KEY`) enables that provider here too. The desktop app ignores shell keys and uses only the keys saved in the app. Restart the server after changing keys.

[`.env.example`](../.env.example) documents every optional setting: regional gateways, the local access token (`APP_AUTH_TOKEN`), image retention, storage paths and the outbound proxy.

## Outbound proxy

Server-side provider requests and image downloads use, in order: `OUTBOUND_PROXY`, then shell `HTTPS_PROXY` / `HTTP_PROXY`, then the macOS or Windows system HTTP(S) proxy.

- Loopback addresses always connect directly. System CIDR, wildcard and `<local>` bypass rules are kept, and `NO_PROXY` also works with a system proxy.
- `OUTBOUND_PROXY=off` forces direct connections.
- Restart the server after changing proxy settings.
- PAC and SOCKS-only configurations are not supported. Linux uses environment variables.

## Production build

```sh
npm run build
npm start
```

`npm start` runs the database migration in production mode first.

## Desktop app

```sh
npm run desktop:dev                  # run the Electron app in development
npm run desktop:package:mac:arm64    # build a DMG for Apple Silicon
```

For signing and notarization, see the [macOS distribution guide](mvp/desktop-shell/macos-distribution.md).

### Test an in-app update

Packaged builds check the latest stable GitHub Release on startup. The home screen arrow appears only when a newer matching installer is available. Settings → About also provides a manual check. The app uses GitHub’s asset size and SHA-256 digest to verify the file after download and again before opening it. This checks integrity and relies on the release account for authenticity.

To test Windows x64 when the published version and the checkout both say 0.2.3, run these PowerShell commands in a disposable checkout on a test machine. The version override applies only to that checkout. The unpacked app shares the installed app’s data directory, so use a separate Windows account or VM for a clean test.

```powershell
npm ci
npm pkg set version=0.2.2
npm run desktop:package:win
& ".\dist\desktop\win-unpacked\open image generator.exe"
```

Click the arrow, verify that the app offers the Windows installer, and start the download. Close the dialog and reopen it from the progress ring. Confirm that the installer opens only after you select **Quit and install**. On macOS, use the Apple Silicon build command above and open the app under `dist/desktop/mac-arm64`. The last step opens the DMG for manual replacement.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

Normal tests never call paid APIs.

## Live provider acceptance

This check is billable. It covers xAI and Google:

1. Set `XAI_API_KEY` and `GEMINI_API_KEY` in `.env` or `.env.local`.
2. Run `npm run build`.
3. Run `npm run test:live:providers`.

It generates one image per provider, checks the database records, decodes the images on disk and compares preview and download bytes. Its data, images and report stay under `data/provider-acceptance/`. See the [2026-10-25 acceptance report](acceptance/2026-10-25-provider-network.md) for a sample run.
