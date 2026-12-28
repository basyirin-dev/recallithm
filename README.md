# RECALLITHM

**Free Digital SAT practice with spaced repetition.**

RECALLITHM (*Recall + Algorithm*) is an open-source, browser-first Digital SAT workbench built for `1200–1550+` self-study students. It pairs a 21-weight **FSRS-6** forgetting-curve scheduler with automatic mistake journaling, Bluebook-style split-pane practice, on-device College Board PDF import, and time-accuracy pacing diagnostics.

- **Live deployment:** [recallithm.amsyar-basy.workers.dev](https://recallithm.amsyar-basy.workers.dev) (Cloudflare Workers Static Assets)
- **Zero accounts, zero paywalls, zero trackers:** All study progress, review history, and imported PDFs stay inside the student's browser via IndexedDB, with one-click smart-merge JSON export and import.
- **Static edge architecture:** Compiles cleanly with `bun build --splitting --minify` into a self-contained static PWA (`dist/`) ready for free Cloudflare Pages (`*.pages.dev`) or Cloudflare Workers (`*.workers.dev`) hosting.
- **Automated verification:** **89 passing unit and integration tests (`1,776 expect()` assertions)** plus strict `tsc --noEmit` typechecking.
- **Technical write-up:** [basyirin-dev.github.io/posts/recallithm-fsrs6-local-first/](https://basyirin-dev.github.io/posts/recallithm-fsrs6-local-first/)

---

## Key Capabilities

- **FSRS-6 21-weight DSR scheduler (`scripts/fsrs.ts`):** Models memory decay with `R(t, S) = (1 + factor * t / S)^(-w20)`, same-day short-term stability damping (`w[17..19]`), empirical `w20` calibration (`calibrateFsrs6FromLogs`), and dynamic exam-date capping.
- **Bluebook-grade practice canvas (`app/public/tools.js`, `src/core/practice_shortcuts.ts`):** Split-pane passage and question runner, `Clause X-Ray` (`X`) for Standard English Conventions, keyboard shortcuts (`A–D`, `Shift+A–D` strikeout, `Enter`, `M`, `D`, `F`, `J`, `Esc`, `?`), built-in scratchpad and SAT Reference Sheet, and a one-click companion launcher for the official Digital SAT Desmos graphing calculator.
- **Client-side BYOD PDF importer & PT4–PT11 Spoiler Shield (`src/core/cb_pdf_parser.ts`, `src/core/spoiler_shield.ts`):** Parses personally downloaded College Board Educator Question Bank PDFs strictly on-device in a vendored Apache-2.0 `pdf.js` Web Worker (zero file uploads) and quarantines active Bluebook `PT4–PT11` items by default with per-test unlock toggles.
- **Auto-captured Miss Journal & Cold Re-Solve loop (`scripts/scoring.ts`, `src/core/local_engine.ts`):** Automatically records missed questions with one-click root-cause chips, schedules cold re-solves into FSRS-6, tracks time-accuracy quadrants (`71s` RW / `95s` Math), and includes a post-answer-only Socratic AI Tutor prompt bridge (`src/core/socratic_tutor.ts`) for ChatGPT, Claude, or Gemini.
- **Self-hosted typography & strict CSP:** Bundles Latin variable `.woff2` fonts (`Plus Jakarta Sans` and `JetBrains Mono`) alongside vendored KaTeX and `pdf.js` for zero third-party network requests on page load.

---

## Quickstart

### Prerequisites

- [Bun](https://bun.sh/) `1.3+` (tested on `1.4.5`)

### Build, test, and run locally

```bash
git clone https://github.com/basyirin-dev/recallithm.git
cd recallithm

# Typecheck, build static dist/, and run all 89 tests
bun run typecheck
bun run build
bun test scripts/*.test.ts

# Serve the static production build locally (http://127.0.0.1:4173)
bun run preview
```

Open `http://127.0.0.1:4173` to use `Today`, `Practice`, `Review`, `Analytics`, and the bundled 96-item starter bank immediately—or click **Load sample data** to preview a 3-week study dataset in memory without touching local storage.

### Free Cloudflare Hosting (No Custom Domain Needed)

`bun run build` outputs a complete static bundle to `dist/` (including `_headers`, `sw.js`, `/guides/*`, `/privacy/`, `/terms/`, `/accessibility/`, and `404.html`).

- **Cloudflare Pages (`*.pages.dev`, free):** Connect the repository with build command `bun run build` and output directory `dist`.
- **Cloudflare Workers (`*.workers.dev`, free):** Run `SITE_ORIGIN=https://recallithm.<your-subdomain>.workers.dev bun run build` and deploy `./dist` with `wrangler.jsonc`.

---

## Official Question Bank Notice & BYOD Local Import

> **Copyright & Non-Affiliation Notice:** RECALLITHM is independent open-source software and is **not affiliated with, endorsed by, or sponsored by College Board**. SAT and Bluebook are registered trademarks of College Board. Official College Board questions and practice PDFs remain copyright College Board and are **not redistributed** in this repository.

- **Bundled data:** `data/starter_bank.json` ships **96 original human-verified practice questions** (`CC BY-SA 4.0`, `"source": "curated_starter"`), alongside original vocabulary cards (`data/vocab_bank.json`) and study playbooks (`docs/`).
- **Bring Your Own Official Bank (BYOD):** Students can import personally downloaded official College Board Educator Question Bank PDFs directly in the browser via the **Import** button (processed locally via `pdf.js` Web Worker—files never leave the device).

---

## Repository Structure

```text
recallithm/
├── src/
│   ├── entry.ts             # Static ESM browser entry and lazy chunk loader
│   ├── config/              # Digital SAT domains, pacing targets, and guide config
│   ├── core/                # IndexedDB engine, smart-merge backups, PDF parser, spoiler shield, Socratic bridge
│   ├── ui/                  # Backup controls, browser PDF worker UI, Socratic handoff controls
│   └── chunks/              # Lazy-loaded analytics and demo-mode chunks
├── app/
│   ├── public/              # Workbench HTML, Warm Cream/Espresso CSS, self-hosted fonts, vendored KaTeX & pdf.js
│   └── server.ts            # Legacy local Bun server (retained for reference and hardening tests)
├── scripts/
│   ├── build_static.ts      # Static bundle, /guides/* compiler, CSP _headers, and SW generator
│   ├── fsrs.ts              # FSRS-6 21-weight DSR scheduler & w20 calibration
│   ├── facets.ts            # 29-skill, 7-facet metadata & prerequisite graph
│   ├── scoring.ts           # Adaptive routing, pacing telemetry, cold re-solve logic
│   └── *.test.ts            # 89 automated unit and integration tests (1,776 assertions)
├── data/                    # Bundled original starter bank, vocab deck, fixtures
└── docs/                    # Desmos, SEC 10-rule, Math PSDA & exam-day playbooks
```

---

## License

Code is licensed under the MIT License — see [LICENSE](LICENSE). Third-party font and library licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
