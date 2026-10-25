# Provider network and image persistence acceptance — 2026-10-25

Scope: pending provider presentation changes, server outbound networking, and real xAI/Google image generation. OpenAI and OpenRouter were not called.

## Changes verified

- Server startup installs a shared Undici routing policy for provider requests and media downloads, compatible with the supported Node 20/22/24 runtimes.
- Resolution order: explicit `OUTBOUND_PROXY`, environment HTTP(S) proxy, then macOS/Windows system HTTP(S) proxy. Loopback, system bypass rules and additional `NO_PROXY` entries are honored. `off` installs direct routing even after a proxy was active.
- `GOOGLE_AI_STUDIO_API_KEY` works as an environment alias for `GEMINI_API_KEY`; the latter retains precedence. Desktop credentials remain isolated from shell keys.
- Provider logos and supported quality tiers are displayed.

System settings are read at startup; restart after changes. PAC and SOCKS-only settings are outside this implementation. Linux uses environment variables. CIDR bypass rules match literal IP destinations.

## Real API results

The production server reported `network.proxy_configured`, source `system`, host `127.0.0.1`, port `7897`. Each provider received one generation request with a neutral still-life prompt and a 1:1 aspect ratio.

| Provider | Model | Result | Dimensions | File bytes | Time |
| --- | --- | --- | --- | --- | --- |
| xAI | `grok-imagine-image-2.0` | Passed | 1024 × 1024 | 190,086 | 18.7 s |
| Google | `gemini-3.1-flash-image` | Passed | 1024 × 1024 | 554,001 | 10.7 s |

For both images, the real HTTP flow created a project/session, admitted a generation, drove the job to completion, and returned one managed image. SQLite contained a local storage path with no remote URL. The file decoded successfully with positive dimensions; its bytes matched both the preview and download responses, and its size matched SQLite.

Local evidence: `data/provider-acceptance/104ab871-3653-42a1-970d-021ed9323a64/report.json` and the adjacent `server.log`, SQLite database and `images/` directory. These files and all credentials are excluded from Git.

## Repeat the acceptance

1. Configure xAI and Google credentials in `.env` or `.env.local`.
2. Run `npm run build`.
3. Run `npm run test:live:providers`.

The last command incurs provider charges (one image per provider), creates a separate database/storage root under `data/provider-acceptance/`, retains its report/images, and stops its server on completion. It is deliberately separate from the ordinary test suite.

Automated checks: `npm run test:verify` (696 unit, 54 contract, 26 integration tests), `npm run build`, and `npm run desktop:compile` passed. Proxy routing and bypass tests also passed under Node 20 and Node 22. The live acceptance ran under Node 24.20.0 on macOS; Windows system proxy parsing is covered by fixtures, not a live Windows run.
