# Reddit Summary

Extension navigateur publique **100 % BYOK** (Chrome MV3 + Firefox MV2) qui résume les posts Reddit (`www.reddit.com`, `sh.reddit.com`), commentaires, images et liens externes directement dans l'interface Reddit.

## Stack & Structure

- **Stack** : WXT `0.19.25` (`srcDir: 'src'`), Svelte 5 (`@wxt-dev/module-svelte`), TypeScript 5.7, `temml` (LaTeX), Vitest + jsdom (`tests/`).
- **Entrypoints (`src/entrypoints/`)** : `background.ts`, `popup/`, `options/` (`open_in_tab`), `reddit.content/`.
- **Cibles** : Chrome MV3 (`esbuild.charset: 'ascii'` obligatoire pour la compatibilité UTF-8 stricte des content scripts Chrome) et Firefox MV2 (`gecko.id = reddit-summary@pbeheyt.local`, `strict_min_version: 140.0`, `data_collection_permissions: ['none']`).

## Invariants

- **Dépôt public 100 % BYOK** : zéro clé API, proxy privé ou URL interne (`zen`, `ai-gateway`, `ai-websearch`) dans le code ou le build. Les clés et réglages vivent exclusivement dans `browser.storage.local` (Gemini + Custom OpenAI-compatible).
- **i18n unifiée (`Auto / EN / FR / ES / DE`, `src/lib/i18n.ts`)** : cohérence stricte entre boutons Reddit, étapes de progression, popup, options, instructions par défaut et titres Markdown de sortie.
- **LLM rapide par défaut** : désactivation du thinking (`enable_thinking: false` / `reasoning_effort: "none"`) avec repli unique si refusé par le modèle. Vérification `GET /models` non bloquante côté options (`endpoint-verifier.ts`).
- **Extraction & sécurité** : liens externes via **Jina Reader sans clé** (`https://r.jina.ai/*`) côté background ; anti-SSRF strict (`url-safety.ts`) ; UI injectée en Shadow DOM résiliente aux transitions SPA Reddit (`router.ts`, `dom-anchor.ts`) ; télémétrie compacte (`model · tokens(k) · duration(s)`).

## Commandes & Release

```bash
npm run check          # tsc --noEmit && vitest run && wxt build && wxt build -b firefox
npm run zip            # archives Chrome & Firefox
```

- **Release CI (`.github/workflows/release.yml`)** : pousser un tag `v<version>` correspondant exactement à `package.json` déclenche `npm run check`, signature Firefox XPI via Mozilla AMO (`AMO_JWT_ISSUER` / `AMO_JWT_SECRET`), zip Chrome et publication GitHub Release.
