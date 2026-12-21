# RECALLITHM

**Mastery, on the right schedule.**

**RECALLITHM** (*Recall + Algorithm*) is a local-first adaptive Digital SAT study workbench built on **Bun**, **TypeScript**, **`bun:sqlite` (WAL)**, and **IndexedDB**. It pairs a 21-weight **FSRS-6** forgetting-curve scheduler with 7-facet skill diagnostics, cold re-solve error logging, `Clause X-Ray` grammar highlighting, and time-accuracy quadrant telemetry.

- **Verified outcome:** Used across a 10-day sprint to climb from **1190** (`PT4`: 620 RW / 570 Math) through **1280** (`PT5`) and **1360** (`PT6`) to **1410** on the official Digital SAT.
- **Automated verification:** **60 passing unit and integration tests (`1,393 expect()` assertions)** via `bun test`.
- **Portfolio & write-up:** [basyirin-dev.github.io/posts/recallithm-fsrs6-local-first/](https://basyirin-dev.github.io/posts/recallithm-fsrs6-local-first/)

---

## Measured Progression (10-Day Sprint)

| Checkpoint | Day | Total | Reading & Writing | Math |
| :--- | :---: | :---: | :---: | :---: |
| Bluebook Practice Test 4 | Day 1 | **1190** | 620 | 570 |
| Bluebook Practice Test 5 | Day 5 | **1280** | 650 | 630 |
| Bluebook Practice Test 6 | Day 8 | **1360** | 620 | 740 |
| Official Digital SAT | Day 10 | **1410** | — | — |

---

## Core Architecture

- **FSRS-6 21-weight DSR scheduler (`scripts/fsrs.ts`):** Power-law forgetting curve `R(t, S) = (1 + factor * t / S)^(-w20)` with same-day short-term stability damping (`w[17..19]`), empirical `w20` log-loss calibration (`calibrateFsrs6FromLogs`), deterministic state transitions, and an exam-horizon due-date cap.
- **7-facet skill taxonomy (`scripts/facets.ts`):** Maps all 29 canonical Digital SAT skills to `subject`, `topic`, `difficulty_1_5`, `cognitive_level`, `question_type`, `source`, and `prerequisite_concepts`.
- **Adaptive scoring & cold re-solve loops (`scripts/scoring.ts`):** Routes Module 2 difficulty (`>= 65%` hard track), computes time-accuracy quadrants (Fast & Accurate, Deliberate, Rush Error, Time-Sink Error), classifies root causes, and schedules unresolved misses into cold re-solve drills.
- **Active study ergonomy (`app/public/tools.js`, `app/public/rich_media.js`):** Includes `Clause X-Ray` (`X`) for Standard English Conventions boundaries, an `<12s` Anti-Rush soft guard, a `Ctrl+K` / `Cmd+K` command palette, and XSS-safe Markdown + KaTeX rendering.
- **Local-first storage & caching (`app/server.ts`, `scripts/sync_study_db.ts`, `app/public/offline_db.js`):** Serves gzipped snapshots with strong `ETag 304` validation (`1.16–1.56 ms`), SQLite WAL persistence with SHA-256 sync memoization, and IndexedDB offline snapshot hydration + outbox queueing.

---

## Quickstart

### Prerequisites

- [Bun](https://bun.sh/) `1.3+` (tested on `1.4.5`)

### Run locally (ships with 96 original synthetic starter items)

```bash
git clone https://github.com/basyirin-dev/recallithm.git
cd recallithm

# Run all 60 unit & integration tests (1,393 assertions)
bun test

# Start the local workbench server
bun run start
```

Open `http://127.0.0.1:4173` (or the port printed in stdout) to use the dashboard, question bank, FSRS-6 review queue, adaptive mock runner, and miss journal immediately with the bundled original starter bank (`data/starter_bank.json`).

---

## Official Question Bank Notice & BYOD Local Import

> **Copyright & Non-Affiliation Notice:** RECALLITHM is an independent open-source software project and is **not affiliated with, endorsed by, or sponsored by College Board**. SAT® and Bluebook™ are registered trademarks of College Board. Official College Board questions and practice PDFs are © College Board and are **not redistributed** in this repository.

- **Bundled data:** `data/starter_bank.json` contains **96 original synthetic practice questions** (`"source": "curated_starter"`), alongside original vocabulary cards (`data/vocab_bank.json`), rich-media test fixtures (`data/rich_media_fixture.json`), and study playbooks (`docs/`).
- **Bring Your Own Official Bank (BYOD):** If you have personally downloaded official College Board Educator Question Bank PDFs for private study, place them locally in `papers/` (gitignored) and run the included parser:

```bash
python3 scripts/extract_cb_bank.py
```

The server automatically detects `data/official_cb_bank.json` when present locally and falls back cleanly to `data/starter_bank.json` when absent.

---

## Repository Structure

```text
recallithm/
├── app/
│   ├── server.ts            # Bun HTTP API, ETag 304 + gzip, SQLite sync & backups
│   └── public/              # Offline-first frontend, IndexedDB outbox, KaTeX, tools
├── scripts/
│   ├── fsrs.ts              # FSRS-6 21-weight DSR scheduler & w20 calibration
│   ├── facets.ts            # 29-skill, 7-facet metadata & prerequisite graph
│   ├── scoring.ts           # Adaptive routing, pacing telemetry, cold re-solve logic
│   ├── sync_study_db.ts     # SQLite WAL engine & SHA-256 coach snapshots
│   ├── extract_cb_bank.py   # Optional local BYOD PDF importer for private study
│   └── *.test.ts            # 60 automated unit & integration tests (1,393 assertions)
├── data/
│   ├── starter_bank.json    # 96 original synthetic practice items
│   ├── vocab_bank.json      # Original high-frequency SAT vocabulary deck
│   ├── exam_day_tips.json   # Pacing & Desmos checklists
│   └── rich_media_fixture.json
└── docs/                    # Desmos, SEC 10-rule, Math PSDA & exam-day playbooks
```

---

## License

MIT — see [LICENSE](LICENSE).
