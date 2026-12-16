# Changelog

All notable user-facing changes are documented here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.3] - 2026-12-16

### Added

- Desktop updates on macOS and Windows. Use the home screen download arrow or check manually in Settings → About. The app verifies the installer before opening it and waits for confirmation before quitting.

### Fixed

- Desktop builds keep page caches out of the app bundle so opening the home screen preserves the macOS code signature.

## [0.2.2] - 2026-12-14

### Added

- An unsigned Windows x64 installer that bundles the runtime and installs for the current user.
- Automated checks for the installed Windows app and the macOS Apple Silicon app from the DMG.

### Fixed

- ZIP downloads for workspaces with Chinese and other non-ASCII names.

## [0.2.1] - 2026-12-13

### Added

- Image-to-image generation with uploaded images or previous results as inputs.
- An image editor with numbered point, box, and brush annotations, per-region instructions, and annotation previews in generation details.
- Project exports include input images, annotations, and the prompts sent to providers.
- Workspace renaming, generation quality controls for supported models, and direct OpenAI, Google AI Studio, xAI, and OpenRouter integrations.
- A standalone macOS DMG for Apple Silicon, distributed without Apple Developer ID signing or notarization.

### Changed

- Refreshed the model catalog, added Nano Banana 3 across supported providers, and retired Zhipu.
- Simplified model controls and kept input image numbering consecutive when images are removed.

### Fixed

- Provider requests and image downloads respect system proxy settings when no explicit proxy overrides them.
- Improved remote image saving and made provider billing, authentication, and connectivity errors easier to diagnose.
- Updated Next.js, Electron, and sharp to releases with security fixes.

## [0.2.0] - 2026-10-20

### Added

- Favoriting a remote result first saves the original image into local managed storage; when the server cannot download it, the browser relays the bytes instead.
- Sessions can be deleted, and creating a new session no longer piles up unnamed empty sessions.
- App logo, macOS app icon, provider logos, and bilingual (English/Chinese) READMEs.

### Changed

- Redesigned light workspace: unified editor and live canvas in the generation workbench, simpler layout, refined theme and motion.
- Favorite feedback is unified across gallery, generation, and detail views, with clearer guidance on where web downloads are saved.
- Desktop data now lives in `~/Library/Application Support/open-img-generator/data/` (development builds use `open-img-generator-dev`), with Chromium files kept in a separate `browser/` folder. Data from the earlier `open image generator` folder is not migrated.
- The desktop development shell builds into `.next-desktop/`, so it can run alongside the web `npm run dev`.
- The project now uses npm only; the stale pnpm lockfile is removed and the install-script allowlist moved to `allowScripts` in `package.json`.

### Fixed

- The desktop log (`desktop.log`) is now size-bounded and rotated like `app.jsonl`.
- Database migration and local development now reject unsupported Node.js runtimes with a clear message.
- Closed review gaps in favorite persistence.

## [0.1.0] - 2026-07-22

### Added

- Local-first multi-provider image generation, project/session history, favorites, and browser downloads.
- Settings for image retention, local generated-image usage, completed-project export, and application information.
- Apache-2.0 licensing.

### Fixed

- Settings storage sizes now use the correct byte units.
