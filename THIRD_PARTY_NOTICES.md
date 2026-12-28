# Third-Party Notices

RECALLITHM's own source code is licensed under the MIT License (see `LICENSE`), and original bundled starter questions are licensed under CC BY-SA 4.0. The following third-party open-source assets are vendored locally so RECALLITHM runs with zero automatic third-party network requests:

## 1. Plus Jakarta Sans
- **Files:** `app/public/fonts/plus-jakarta-sans-latin.woff2` (copied to `dist/fonts/` at build time)
- **Authors:** Tokotype Foundry (Gumpita Rahayu)
- **License:** SIL Open Font License 1.1 (OFL-1.1)
- **Source:** https://github.com/tokotype/PlusJakartaSans

## 2. JetBrains Mono
- **Files:** `app/public/fonts/jetbrains-mono-latin.woff2` (copied to `dist/fonts/` at build time)
- **Authors:** JetBrains s.r.o. (Philipp Nurullin)
- **License:** SIL Open Font License 1.1 (OFL-1.1)
- **Source:** https://github.com/JetBrains/JetBrainsMono

## 3. KaTeX
- **Files:** `app/public/vendor/katex/` (copied to `dist/vendor/katex/` at build time)
- **Authors:** Khan Academy and KaTeX contributors
- **License:** MIT License
- **Source:** https://github.com/KaTeX/KaTeX

## 4. PDF.js (`pdfjs-dist` v4.10.38)
- **Files:** `app/public/vendor/pdfjs/pdf.min.mjs`, `app/public/vendor/pdfjs/pdf.worker.min.mjs` (copied to `dist/vendor/pdfjs/` at build time; lazy-loaded only when a student imports a local PDF)
- **Authors:** Mozilla and PDF.js contributors
- **License:** Apache License 2.0 (Apache-2.0)
- **Source:** https://github.com/mozilla/pdf.js
