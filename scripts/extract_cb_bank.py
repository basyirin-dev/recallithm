#!/usr/bin/env python3
"""
Zero-API ($0) Official College Board Educator Question Bank Extractor.

Parses all 8 College Board PDFs in `papers/*.pdf`
using `pdftotext -bbox-layout`, `pdftotext`, and `pdfimages -list` (poppler-utils).

Performs SILENT in-memory spoiler quarantine against Practice Tests 5-11
(`bundle-5.zip` .. `bundle-11.zip`) and non-quarantined Practice 4 tagging
(`bundle-4 (1).zip`), never writing or printing any text from those bundles.

Outputs:
  - data/official_cb_bank.json
  - data/cb_extraction_report.json
"""

from __future__ import annotations

import argparse
import glob
import json
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

ROOT_DIR = Path(".")
PAPERS_DIR = ROOT_DIR / "papers"
DATA_DIR = ROOT_DIR / "data"

CB_PDF_FILENAMES = [
    "Math Advanced Math.pdf",
    "Math Algebra.pdf",
    "Math Geometry and Trigonometry.pdf",
    "Math Problem-Solving and Data Analysis.pdf",
    "R&W Craft and Structure.pdf",
    "R&W Expression of Ideas.pdf",
    "R&W Information and Ideas.pdf",
    "R&W Standard English Conventions.pdf",
]

OFFICIAL_DOMAINS: dict[str, str] = {
    "standard english conventions": "Standard English Conventions",
    "information and ideas": "Information and Ideas",
    "craft and structure": "Craft and Structure",
    "expression of ideas": "Expression of Ideas",
    "algebra": "Algebra",
    "advanced math": "Advanced Math",
    "problem-solving and data analysis": "Problem-Solving and Data Analysis",
    "problem solving and data analysis": "Problem-Solving and Data Analysis",
    "geometry and trigonometry": "Geometry and Trigonometry",
}

RW_DOMAINS = {
    "Standard English Conventions",
    "Information and Ideas",
    "Craft and Structure",
    "Expression of Ideas",
}

MATH_DOMAINS = {
    "Algebra",
    "Advanced Math",
    "Problem-Solving and Data Analysis",
    "Geometry and Trigonometry",
}

RW_PROMPT_PATTERNS = [
    r"Which choice completes the text so that it conforms to the conventions of Standard English\?",
    r"Which choice completes the text with the most logical and precise word or phrase\?",
    r"Which choice completes the text with the most logical transition\?",
    r"Which choice most logically completes the text\?",
    r"Which choice best states the main (?:idea|purpose) of the text\?",
    r"Which choice best describes the (?:function|overall structure) of",
    r"Which (?:finding|quotation|statement|choice).{0,120}(?:support|weaken|illustrate|undermine|describe|use data).{0,80}\?",
    r"Based on the (?:text|texts|table|graph),",
    r"According to the (?:text|texts|table|graph),",
    r"The student wants to .{10,200}\?",
    r"Which choice most effectively uses (?:relevant information|data) from",
    r"As used in the text, what does the word",
]

RW_GRAPHICS_STEM_RE = re.compile(
    r"\b("
    r"the table|the graph|the chart|the figure|the diagram|the scatterplot|"
    r"data from the table|data from the graph|data in the table|data in the graph|"
    r"consulting the table|from the table|from the graph|table above|table below|"
    r"graph above|graph below|table presents|graph shows|bar graph|line graph"
    r")\b",
    re.IGNORECASE,
)

RW_UNDERLINE_STEM_RE = re.compile(r"\bunderlin\w*\b", re.IGNORECASE)


def normalize_domain(raw_domain: str, pdf_filename: str) -> str:
    """Normalize a raw domain string to one of the 8 exact official CB domains."""
    cleaned = re.sub(r"\s+", " ", raw_domain).strip().lower()
    if cleaned in OFFICIAL_DOMAINS:
        return OFFICIAL_DOMAINS[cleaned]
    for key, canonical in OFFICIAL_DOMAINS.items():
        if key in cleaned:
            return canonical
    # Fallback from PDF filename
    low_fn = pdf_filename.lower()
    for key, canonical in OFFICIAL_DOMAINS.items():
        if key in low_fn:
            return canonical
    raise ValueError(f"Unrecognized domain '{raw_domain}' in {pdf_filename}")


def normalize_section(raw_test: str, domain: str, pdf_filename: str) -> str:
    """Determine 'RW' or 'Math' from Test column, domain, or filename."""
    low = raw_test.lower()
    if "reading" in low or "writing" in low:
        return "RW"
    if "math" in low:
        return "Math"
    if domain in RW_DOMAINS:
        return "RW"
    if domain in MATH_DOMAINS:
        return "Math"
    return "RW" if pdf_filename.startswith("R&W") else "Math"


def normalize_difficulty(raw_diff: str) -> str:
    """Normalize difficulty to 'easy', 'medium', or 'hard'."""
    low = raw_diff.strip().lower()
    if "hard" in low:
        return "hard"
    if "easy" in low:
        return "easy"
    return "medium"


def get_pdf_image_pages(pdf_path: Path) -> set[int]:
    """Run `pdfimages -list` once on the PDF and return 1-based pages containing images."""
    proc = subprocess.run(
        ["pdfimages", "-list", str(pdf_path)],
        capture_output=True,
        text=True,
        check=True,
    )
    pages: set[int] = set()
    for line in proc.stdout.splitlines()[2:]:
        parts = line.split()
        if parts and parts[0].isdigit():
            pages.add(int(parts[0]))
    return pages


def parse_bbox_pages(pdf_path: Path) -> list[list[tuple[float, float, float, float, str]]]:
    """Run `pdftotext -bbox-layout` once and return per-page list of word tuples."""
    proc = subprocess.run(
        ["pdftotext", "-bbox-layout", str(pdf_path), "-"],
        capture_output=True,
        text=True,
        check=True,
    )
    xml_clean = re.sub(r'\sxmlns="[^"]+"', "", proc.stdout)
    root = ET.fromstring(xml_clean)
    pages_words: list[list[tuple[float, float, float, float, str]]] = []
    for page_el in root.findall(".//page"):
        words: list[tuple[float, float, float, float, str]] = []
        for w in page_el.findall(".//word"):
            txt = w.text or ""
            if not txt:
                continue
            words.append(
                (
                    float(w.attrib["xMin"]),
                    float(w.attrib["yMin"]),
                    float(w.attrib["xMax"]),
                    float(w.attrib["yMax"]),
                    txt,
                )
            )
        pages_words.append(words)
    return pages_words


def words_to_lines(
    words: list[tuple[float, float, float, float, str]],
) -> list[tuple[float, float, str]]:
    """
    Reconstruct visual text lines from bbox words.
    Returns list of (line_yMin, line_yMax, line_text) sorted top-to-bottom.
    """
    if not words:
        return []
    sorted_w = sorted(words, key=lambda w: ((w[1] + w[3]) / 2.0, w[0]))
    clusters: list[list[Any]] = []
    for w in sorted_w:
        ymid = (w[1] + w[3]) / 2.0
        if clusters and abs(ymid - clusters[-1][0]) < 4.5:
            clusters[-1][1].append(w)
            # keep running mean ymid for stability
            n = len(clusters[-1][1])
            clusters[-1][0] = ((clusters[-1][0] * (n - 1)) + ymid) / n
        else:
            clusters.append([ymid, [w]])

    lines: list[tuple[float, float, str]] = []
    for _, lw in clusters:
        lw.sort(key=lambda w: w[0])
        parts: list[str] = []
        prev_xmax: float | None = None
        for w in lw:
            if prev_xmax is not None:
                gap = w[0] - prev_xmax
                if gap > 1.2:
                    parts.append(" ")
            parts.append(w[4])
            prev_xmax = w[2]
        line_str = "".join(parts).strip()
        if line_str:
            lines.append((min(w[1] for w in lw), max(w[3] for w in lw), line_str))
    return lines


def extract_table_metadata(
    words: list[tuple[float, float, float, float, str]],
    pdf_filename: str,
) -> dict[str, Any]:
    """Extract cb_qid, section, domain, skill, difficulty, and body start y from page 1."""
    lines = words_to_lines(words)
    cb_qid = ""
    for _, _, txt in lines[:5]:
        m = re.search(r"Question ID:\s*([0-9a-fA-F]+)", txt)
        if m:
            cb_qid = m.group(1).strip()
            break

    # Find header words: Assessment, Test, Domain, Skill, Difficulty
    header_words = {
        w[4]: w
        for w in words
        if w[4] in ("Assessment", "Test", "Domain", "Skill", "Difficulty") and w[1] < 120
    }
    hy_min = header_words["Assessment"][1] if "Assessment" in header_words else 50.0
    hy_max = header_words["Assessment"][3] if "Assessment" in header_words else 70.0

    # Find the second "Question" heading (below the metadata table)
    q_headings = [
        w for w in words if w[4] == "Question" and w[0] < 35.0 and w[1] > hy_max + 5.0
    ]
    q_headings.sort(key=lambda w: w[1])
    qy_min = q_headings[0][1] if q_headings else hy_max + 70.0
    qy_max = q_headings[0][3] if q_headings else qy_min + 8.0

    # Dynamic column start x-positions from header words
    col_starts = sorted(
        [
            (header_words[col][0] - 8.0, col)
            for col in ("Assessment", "Test", "Domain", "Skill", "Difficulty")
            if col in header_words
        ]
    )
    if len(col_starts) < 5:
        col_starts = [
            (15.0, "Assessment"),
            (130.0, "Test"),
            (245.0, "Domain"),
            (360.0, "Skill"),
            (475.0, "Difficulty"),
        ]

    col_words: dict[str, list[tuple[float, float, float, float, str]]] = defaultdict(list)
    for w in words:
        if hy_max + 2.0 < w[1] < qy_min - 2.0:
            assigned = col_starts[0][1]
            for x_thresh, col_name in col_starts:
                if w[0] >= x_thresh:
                    assigned = col_name
            col_words[assigned].append(w)

    def join_col(col_name: str) -> str:
        cwords = col_words.get(col_name, [])
        clines = words_to_lines(cwords)
        return re.sub(r"\s+", " ", " ".join(t for _, _, t in clines)).strip()

    raw_test = join_col("Test")
    raw_domain = join_col("Domain")
    raw_skill = join_col("Skill")
    raw_diff = join_col("Difficulty")

    SKILL_ALIASES = {
        "Cross-text Connections": "Cross-Text Connections",
    }
    raw_skill = SKILL_ALIASES.get(raw_skill, raw_skill)

    domain = normalize_domain(raw_domain, pdf_filename)
    section = normalize_section(raw_test, domain, pdf_filename)
    difficulty = normalize_difficulty(raw_diff)

    return {
        "cb_qid": cb_qid,
        "section": section,
        "domain": domain,
        "skill": raw_skill or domain,
        "difficulty": difficulty,
        "qy_max": qy_max,
    }


def join_lines_with_paragraphs(lines: list[tuple[float, float, str]]) -> str:
    """Join lines preserving paragraph breaks based on vertical gap."""
    if not lines:
        return ""
    out: list[str] = [lines[0][2]]
    prev_ymax = lines[0][1]
    for ymin, ymax, txt in lines[1:]:
        gap = ymin - prev_ymax
        if gap > 10.5:
            out.append("\n\n" + txt)
        else:
            out.append("\n" + txt)
        prev_ymax = ymax
    return "".join(out)


def split_passage_and_prompt(stem_text: str, section: str) -> tuple[str, str]:
    """Split question stem into (passage, prompt)."""
    cleaned = re.sub(r"\n{3,}", "\n\n", stem_text).strip()
    if not cleaned:
        return "", ""

    if section == "RW":
        for pat in RW_PROMPT_PATTERNS:
            m = re.search(pat, cleaned, re.IGNORECASE | re.DOTALL)
            if m:
                passage = re.sub(r"\s*\n\s*", " ", cleaned[: m.start()]).strip()
                # Preserve paragraph breaks inside passage where double newlines existed
                raw_p = cleaned[: m.start()].strip()
                paras = [re.sub(r"\s*\n\s*", " ", p).strip() for p in re.split(r"\n{2,}", raw_p) if p.strip()]
                passage = "\n\n".join(paras)
                prompt = re.sub(r"\s*\n\s*", " ", cleaned[m.start() :]).strip()
                return passage, prompt
        paras = [re.sub(r"\s*\n\s*", " ", p).strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
        if len(paras) >= 2:
            return "\n\n".join(paras[:-1]), paras[-1]
        return "", re.sub(r"\s*\n\s*", " ", cleaned).strip()

    # Math: keep single prompt cleanly formatted
    paras = [re.sub(r"\s*\n\s*", " ", p).strip() for p in re.split(r"\n{2,}", cleaned) if p.strip()]
    return "", "\n\n".join(paras)


def parse_choices_block(ans_lines: list[str]) -> tuple[list[str], bool]:
    """
    Parse A./B./C./D. lines under `Answer`.
    Returns (choices_list, has_graphical_choices).
    """
    joined = "\n".join(ans_lines).strip()
    if not joined:
        return [], False

    # Match markers A., B., C., D. at start of line
    matches = list(re.finditer(r"(?m)^([A-D])\.(?:\s*(.*))?$", joined))
    if len(matches) < 4:
        return [], False

    by_letter: dict[str, str] = {}
    for idx, m in enumerate(matches):
        letter = m.group(1)
        start = m.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(joined)
        first_part = (m.group(2) or "").strip()
        rest = joined[start:end].strip()
        val = re.sub(r"\s+", " ", f"{first_part} {rest}".strip())
        if letter not in by_letter:
            by_letter[letter] = val

    if not all(k in by_letter for k in ("A", "B", "C", "D")):
        return [], False

    # If any choice text is empty (e.g., graphical/fraction image choices), return ["A", "B", "C", "D"]
    if any(not by_letter[k] for k in ("A", "B", "C", "D")):
        return ["A", "B", "C", "D"], True

    return [f"{k}) {by_letter[k]}" for k in ("A", "B", "C", "D")], False


def split_spr_answers(raw: str) -> list[str]:
    """Split official SPR accepted answer string without breaking thousands commas like 3,540."""
    raw = raw.strip()
    if not raw:
        return []
    # Split on comma followed by whitespace (e.g., ".1764, .1765, 3/17")
    parts = [p.strip() for p in re.split(r",\s+", raw) if p.strip()]
    # If single part has commas that are NOT thousands separators (e.g. "3/2,1.5"), split carefully
    out: list[str] = []
    for p in parts:
        if re.fullmatch(r"-?\d{1,3}(?:,\d{3})+(?:\.\d+)?", p):
            out.append(p.replace(",", ""))
            if p not in out:
                out.append(p)
        else:
            out.append(p)
    return out


def extract_answer_from_rationale(rationale: str, has_choices: bool) -> tuple[str, list[str]]:
    """Fallback answer extraction when `Correct Answer:` line is omitted or graphical."""
    if has_choices:
        m = re.search(r"Choice\s+([A-D])\s+is\s+correct", rationale, re.IGNORECASE)
        if m:
            ans = m.group(1).upper()
            return ans, [ans]

    accepted: list[str] = []

    # Pattern 1: "The correct answer is either X, Y, or Z." / "either X or Y."
    m_either = re.search(
        r"The correct answer is either\s+([^.\n]+?)\.",
        rationale,
        re.IGNORECASE,
    )
    if m_either:
        chunk = m_either.group(1)
        tokens = re.split(r",\s*(?:or\s+)?|\s+or\s+", chunk)
        for tok in tokens:
            tok = tok.strip()
            if tok and re.search(r"[\d/.-]", tok):
                accepted.append(tok.replace(",", "") if re.fullmatch(r"-?\d{1,3}(?:,\d{3})+", tok) else tok)

    # Pattern 2: "The correct answer is <num/frac>."
    if not accepted:
        m_is = re.search(
            r"The correct answer is\s+(-?(?:\d{1,3}(?:,\d{3})+|\d+/\d+|\d*\.\d+|\d+))\s*\.",
            rationale,
        )
        if m_is:
            val = m_is.group(1).strip()
            if re.fullmatch(r"-?\d{1,3}(?:,\d{3})+", val):
                accepted.append(val.replace(",", ""))
            else:
                accepted.append(val)

    # Pattern 3: "Note that 3/2 and 1.5 are examples of ways to enter a correct answer."
    m_note = re.search(
        r"Note that\s+(.+?)\s+(?:are|is)\s+examples?\s+of\s+ways\s+to\s+enter\s+a\s+correct\s+answer",
        rationale,
        re.IGNORECASE | re.DOTALL,
    )
    if m_note:
        chunk = re.sub(r"\s+", " ", m_note.group(1)).strip()
        tokens = re.split(r",\s*(?:and\s+)?|\s+and\s+", chunk)
        for tok in tokens:
            tok = tok.strip().rstrip(".")
            if tok and re.fullmatch(r"-?(?:\d{1,3}(?:,\d{3})+|\d+/\d+|\d*\.\d+|\d+)", tok):
                norm = tok.replace(",", "") if "," in tok else tok
                if norm not in accepted:
                    accepted.append(norm)

    if accepted:
        return accepted[0], accepted
    return "", []


def build_shingles(text: str, n: int = 9) -> set[str]:
    """Build normalized n-gram word shingles from text."""
    words = re.findall(r"[a-z0-9]+", text.lower())
    if len(words) < n:
        return set()
    return {" ".join(words[i : i + n]) for i in range(len(words) - n + 1)}


def load_practice_test_shingles() -> dict[str, set[str]]:
    """
    Silently read main practice test PDFs inside bundle-4..bundle-11 zips in memory
    and return 9-gram shingle sets keyed by 'PT4' .. 'PT11'.
    Never writes or prints any bundle text.
    """
    pt_shingles: dict[str, set[str]] = {}
    for zpath_str in sorted(glob.glob(str(PAPERS_DIR / "*.zip"))):
        zpath = Path(zpath_str)
        m = re.search(r"bundle-(\d+)", zpath.name)
        if not m:
            continue
        pt_key = f"PT{int(m.group(1))}"
        words: list[str] = []
        with zipfile.ZipFile(zpath) as zf:
            main_pdfs = [
                name
                for name in zf.namelist()
                if name.lower().endswith(".pdf")
                and "scoring" not in name.lower()
                and "answers" not in name.lower()
            ]
            for pname in main_pdfs:
                pdf_bytes = zf.read(pname)
                with tempfile.NamedTemporaryFile(suffix=".pdf") as tmp:
                    tmp.write(pdf_bytes)
                    tmp.flush()
                    proc = subprocess.run(
                        ["pdftotext", tmp.name, "-"],
                        capture_output=True,
                        text=True,
                        check=True,
                    )
                    words.extend(re.findall(r"[a-z0-9]+", proc.stdout.lower()))
        if len(words) >= 9:
            pt_shingles[pt_key] = {
                " ".join(words[i : i + 9]) for i in range(len(words) - 8)
            }
        else:
            pt_shingles[pt_key] = set()
    return pt_shingles


def extract_all_pdfs() -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Extract all 8 CB PDFs, apply silent spoiler quarantine, and return (bank, report)."""
    all_raw_items: list[dict[str, Any]] = []
    seen_qids: set[str] = set()
    dedup_skipped = 0
    by_pdf_counts: dict[str, int] = {}

    for pdf_filename in CB_PDF_FILENAMES:
        pdf_path = PAPERS_DIR / pdf_filename
        if not pdf_path.exists():
            raise FileNotFoundError(f"Missing expected CB PDF: {pdf_path}")

        image_pages = get_pdf_image_pages(pdf_path)
        pages_words = parse_bbox_pages(pdf_path)

        # Group pages by Question ID
        groups: list[list[int]] = []  # list of 0-based page index lists
        for p_idx, words in enumerate(pages_words):
            top_lines = words_to_lines([w for w in words if w[1] < 80.0])
            has_qid = any("Question ID:" in t for _, _, t in top_lines)
            if has_qid or not groups:
                groups.append([p_idx])
            else:
                groups[-1].append(p_idx)

        pdf_count = 0
        for pg_indices in groups:
            first_words = pages_words[pg_indices[0]]
            meta = extract_table_metadata(first_words, pdf_filename)
            cb_qid = meta["cb_qid"]
            if not cb_qid:
                continue
            if cb_qid in seen_qids:
                dedup_skipped += 1
                continue
            seen_qids.add(cb_qid)
            pdf_count += 1

            page_start = pg_indices[0] + 1
            page_end = pg_indices[-1] + 1

            # Collect body lines across all pages of this question
            body_lines: list[tuple[float, float, str]] = []
            for idx_pos, p_idx in enumerate(pg_indices):
                pwords = pages_words[p_idx]
                if idx_pos == 0:
                    pwords = [w for w in pwords if w[1] > meta["qy_max"] + 2.0]
                plines = words_to_lines(pwords)
                body_lines.extend(plines)

            # Segment lines into: stem_lines, answer_lines, correct_answer_line, rationale_lines
            stem_lines: list[tuple[float, float, str]] = []
            answer_lines: list[str] = []
            correct_answer_raw = ""
            rationale_lines: list[tuple[float, float, str]] = []

            state = "stem"
            for ymin, ymax, txt in body_lines:
                if state == "stem" and txt == "Answer":
                    state = "answer"
                    continue
                if state in ("stem", "answer") and txt.startswith("Correct Answer:"):
                    correct_answer_raw = txt[len("Correct Answer:") :].strip()
                    state = "post_ca"
                    continue
                if txt == "Rationale":
                    state = "rationale"
                    continue

                if state == "stem":
                    stem_lines.append((ymin, ymax, txt))
                elif state == "answer":
                    answer_lines.append(txt)
                elif state == "rationale":
                    rationale_lines.append((ymin, ymax, txt))

            stem_raw = join_lines_with_paragraphs(stem_lines)
            passage, prompt = split_passage_and_prompt(stem_raw, meta["section"])

            choices, graphical_choices = parse_choices_block(answer_lines)
            rationale_raw = join_lines_with_paragraphs(rationale_lines)
            explanation = "\n\n".join(
                re.sub(r"\s*\n\s*", " ", p).strip()
                for p in re.split(r"\n{2,}", rationale_raw)
                if p.strip()
            )

            # Determine type, answer, accepted_answers
            is_mcq = len(choices) == 4 or (
                correct_answer_raw.strip().upper() in ("A", "B", "C", "D")
            )
            if is_mcq:
                q_type = "mcq"
                if len(choices) != 4:
                    choices = ["A", "B", "C", "D"]
                    graphical_choices = True
                ca_letter = correct_answer_raw.strip().upper()
                if ca_letter in ("A", "B", "C", "D"):
                    answer = ca_letter
                    accepted_answers = [ca_letter]
                else:
                    answer, accepted_answers = extract_answer_from_rationale(
                        explanation, has_choices=True
                    )
            else:
                q_type = "spr"
                choices = []
                if correct_answer_raw:
                    accepted_answers = split_spr_answers(correct_answer_raw)
                    # Also merge any extra equivalents mentioned in Rationale "Note that..."
                    _, note_ans = extract_answer_from_rationale(
                        explanation, has_choices=False
                    )
                    for na in note_ans:
                        if na not in accepted_answers:
                            accepted_answers.append(na)
                    answer = accepted_answers[0] if accepted_answers else ""
                else:
                    answer, accepted_answers = extract_answer_from_rationale(
                        explanation, has_choices=False
                    )

            # Determine has_graphics
            if meta["section"] == "Math":
                has_graphics = True
            else:
                has_img = any(p in image_pages for p in range(page_start, page_end + 1))
                has_rw_graphic_text = bool(RW_GRAPHICS_STEM_RE.search(stem_raw))
                has_rw_underline = bool(
                    RW_UNDERLINE_STEM_RE.search(stem_raw)
                    or RW_UNDERLINE_STEM_RE.search(prompt)
                    or RW_UNDERLINE_STEM_RE.search(passage)
                )
                has_graphics = has_img or has_rw_graphic_text or has_rw_underline or graphical_choices

            render_mode = "pdf_image" if has_graphics else "text_with_pdf_toggle"
            difficulty = meta["difficulty"]

            # Precompute stem shingles on non-Choice stem text for silent quarantine
            stem_for_shingles = stem_raw
            if not stem_for_shingles and choices:
                stem_for_shingles = " ".join(choices)

            record = {
                "id": f"CB-{cb_qid}",
                "cb_qid": cb_qid,
                "section": meta["section"],
                "domain": meta["domain"],
                "skill": meta["skill"],
                "difficulty": difficulty,
                "challenge": difficulty == "hard",
                "module_eligible": [2] if difficulty == "hard" else [1, 2],
                "type": q_type,
                "answer": answer,
                "accepted_answers": accepted_answers,
                "passage": passage,
                "prompt": prompt,
                "choices": choices,
                "explanation": explanation,
                "desmos_recipe": None,
                "trap_note": "",
                "target_sec": 71 if meta["section"] == "RW" else 95,
                "source": "official_cb",
                "pdf_file": pdf_filename,
                "page_start": page_start,
                "page_end": page_end,
                "has_graphics": has_graphics,
                "render_mode": render_mode,
                "in_practice4": False,
                "quarantined_tests": [],
                "spoiler_safe": True,
                "_shingles": build_shingles(stem_for_shingles, 9),
            }
            all_raw_items.append(record)

        by_pdf_counts[pdf_filename] = pdf_count

    # Filter out boilerplate 9-grams (appearing in >= 3 CB questions)
    ngram_df: Counter[str] = Counter()
    for item in all_raw_items:
        for ng in item["_shingles"]:
            ngram_df[ng] += 1
    non_boilerplate = {ng for ng, cnt in ngram_df.items() if cnt <= 2}

    # Silent Spoiler Quarantine against bundle-4..11 in memory
    pt_shingles = load_practice_test_shingles()
    quarantined_by_pt: Counter[str] = Counter()
    in_pt4_count = 0

    for item in all_raw_items:
        good_shingles = item.pop("_shingles") & non_boilerplate
        if not good_shingles:
            continue
        matched_pts = [
            pt_key
            for pt_key in sorted(pt_shingles.keys(), key=lambda k: int(k[2:]))
            if good_shingles & pt_shingles[pt_key]
        ]
        if "PT4" in matched_pts:
            item["in_practice4"] = True
            in_pt4_count += 1
        q_pts = [pt for pt in matched_pts if pt != "PT4"]
        if q_pts:
            item["quarantined_tests"] = q_pts
            item["spoiler_safe"] = False
            for pt in q_pts:
                quarantined_by_pt[pt] += 1

    # Compute summary report
    by_domain: Counter[str] = Counter()
    by_difficulty: Counter[str] = Counter()
    by_type: Counter[str] = Counter()
    by_section: Counter[str] = Counter()
    by_render_mode: Counter[str] = Counter()
    skills_by_domain: dict[str, set[str]] = defaultdict(set)
    missing_answer_qids: list[str] = []

    for item in all_raw_items:
        by_domain[item["domain"]] += 1
        by_difficulty[item["difficulty"]] += 1
        by_type[item["type"]] += 1
        by_section[item["section"]] += 1
        by_render_mode[item["render_mode"]] += 1
        skills_by_domain[item["domain"]].add(item["skill"])
        if not item["answer"] or not item["accepted_answers"]:
            missing_answer_qids.append(item["cb_qid"])

    spoiler_safe_count = sum(1 for item in all_raw_items if item["spoiler_safe"])
    quarantined_count = len(all_raw_items) - spoiler_safe_count

    report = {
        "total_extracted": len(all_raw_items),
        "deduplicated_skipped": dedup_skipped,
        "by_section": dict(sorted(by_section.items())),
        "by_domain": dict(sorted(by_domain.items())),
        "by_difficulty": dict(sorted(by_difficulty.items())),
        "by_type": dict(sorted(by_type.items())),
        "by_render_mode": dict(sorted(by_render_mode.items())),
        "by_pdf_file": by_pdf_counts,
        "spoiler_safe_count": spoiler_safe_count,
        "quarantined_count": quarantined_count,
        "in_practice4_count": in_pt4_count,
        "quarantined_counts_by_test": {
            f"PT{n}": quarantined_by_pt.get(f"PT{n}", 0) for n in range(5, 12)
        },
        "missing_answer_count": len(missing_answer_qids),
        "missing_answer_qids": missing_answer_qids,
        "skills_by_domain": {
            dom: sorted(skills) for dom, skills in sorted(skills_by_domain.items())
        },
    }

    return all_raw_items, report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Extract official College Board Educator Question Bank PDFs."
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=DATA_DIR / "official_cb_bank.json",
        help="Output path for official_cb_bank.json",
    )
    parser.add_argument(
        "--report",
        type=Path,
        default=DATA_DIR / "cb_extraction_report.json",
        help="Output path for cb_extraction_report.json",
    )
    args = parser.parse_args()

    bank, report = extract_all_pdfs()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(bank, indent=2, ensure_ascii=False), encoding="utf-8")
    args.report.write_text(
        json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
