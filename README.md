# Reddit Summary

Browser extension (Chrome & Firefox) that injects native **Summarize** and **Copy** buttons into Reddit posts (`www.reddit.com`, `sh.reddit.com`), extracts post content, comments, attached images, and external links via keyless **Jina Reader**, and streams a structured Markdown summary directly inside Reddit using your own AI API key (**100% BYOK**).

## Features

- **100% Bring Your Own Key (BYOK)**: API keys and preferences are stored locally in `browser.storage.local` — never baked into the build and never sent to any third-party proxy.
- **Streamlined Popup + Dedicated Options Tab**:
  - **Toolbar Popup**: quick switches for `Comments`, `External links`, `Images`, plus customizable `Instructions` (output language, tone, length) with instant auto-save.
  - **Dedicated Options Page (`open_in_tab`)**: primary & optional fallback configuration for **Google Gemini** and **Custom (OpenAI-compatible)** endpoints (OpenAI, OpenRouter, DashScope, Ollama, LM Studio, vLLM, etc.), so copying/pasting keys never closes the form.
- **Fast Non-Thinking Defaults**: Automatically sends `enable_thinking: false` (DashScope) or `reasoning_effort: "none"` (Gemini / OpenAI-compatible) for low-latency summaries, with an automatic one-time fallback if a model rejects the parameter.
- **Unified Language Selector (`Auto / EN / FR / ES / DE`)**: Popup selector keeps Reddit buttons, progress steps, popup, options, default instructions, and Markdown section headings consistent across all surfaces.
- **Endpoint Verification on Save**: Options page saves non-blockingly and probes `GET /models` per slot to verify API key validity and model availability.
- **Keyless External Link Extraction**: Uses `https://r.jina.ai/` directly from the background service worker without requiring an extra API key.
- **Compact Telemetry**: Displays `model · tokens(k) · duration(s)` (with detailed input/output breakdown on hover) alongside a discrete **Regenerate** button.
- **Markdown Copy**: One-click export of the post and comment tree as clean Markdown.

## Development

```bash
npm install
npm run check         # TypeScript + Vitest + Chrome MV3 & Firefox MV2 builds
npm run dev           # Watch mode (Chrome)
npm run dev:firefox   # Watch mode (Firefox)
```

## Installation

Download the latest artifacts from [GitHub Releases](../../releases/latest):

- **Firefox (≥ 140)**: install `reddit-summary-<version>-firefox.xpi` directly in Firefox (drag & drop onto `about:addons` or click the asset link).
- **Chrome / Chromium**: unzip `reddit-summary-<version>-chrome.zip`, open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** on the extracted folder.

## Releasing

Tagging a commit triggers `.github/workflows/release.yml` (runs `npm run check`, signs the Firefox XPI via Mozilla AMO, zips Chrome MV3, and publishes a GitHub Release):

```bash
# 1. Bump version in package.json & commit
git tag v1.0.0
git push origin main --tags
```

Requires repository secrets `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.
