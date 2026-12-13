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
