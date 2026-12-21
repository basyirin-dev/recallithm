#!/usr/bin/env python3
"""
Zero-API ($0) Digital SAT PDF Question Ingestor for RECALLITHM.

Supports:
1. Official College Board Educator Question Bank PDF exports
   (Question ID, Assessment, Test/Section, Domain, Skill, Difficulty,
    Prompt/Passage, A/B/C/D choices or SPR, Correct Answer, Rationale).
2. Generic numbered SAT practice test PDFs (with optional inline or trailing answer key).
3. Deterministic `--self-test` mode verifying both parsers without external PDFs.

Usage:
  python3 scripts/ingest_pdf.py <input.pdf> --out <output.json> [--section auto|RW|Math] [--domain auto]
  python3 scripts/ingest_pdf.py --self-test
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

OFFICIAL_DOMAINS: dict[str, str] = {
    # Reading & Writing
    "standard english conventions": "Standard English Conventions",
    "information and ideas": "Information and Ideas",
    "craft and structure": "Craft and Structure",
    "expression of ideas": "Expression of Ideas",
    # Math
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

ALL_VALID_DOMAINS = RW_DOMAINS | MATH_DOMAINS


def extract_pdf_text(pdf_path: Path) -> str:
    """Extract text from a PDF using pdftotext first, then pypdf/PyPDF2/fitz fallbacks."""
    if not pdf_path.exists():
        raise FileNotFoundError(f"PDF file not found: {pdf_path}")

    pdftotext_bin = shutil.which("pdftotext")
    if pdftotext_bin:
        proc = subprocess.run(
            [pdftotext_bin, "-layout", str(pdf_path), "-"],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return proc.stdout

    # Fallback 1: pypdf / PyPDF2
    for mod_name in ("pypdf", "PyPDF2"):
        try:
            mod = __import__(mod_name)
            reader = mod.PdfReader(str(pdf_path))
            pages = [page.extract_text() or "" for page in reader.pages]
            joined = "\n\n".join(pages).strip()
            if joined:
                return joined
        except ImportError:
            continue
        except Exception:
            continue

    # Fallback 2: PyMuPDF (fitz)
    try:
        import fitz  # type: ignore

        doc = fitz.open(str(pdf_path))
        pages = [page.get_text("text") or "" for page in doc]
        joined = "\n\n".join(pages).strip()
        if joined:
            return joined
    except ImportError:
        pass
    except Exception:
        pass

    raise RuntimeError(
        "Unable to extract text from PDF. Install `poppler-utils` (`pdftotext`) or `pypdf`/`pymupdf`."
    )


def normalize_domain(raw_domain: str | None, section_hint: str = "auto") -> str:
    """Map raw domain strings to one of the 8 exact official Digital SAT domains."""
    if raw_domain:
        cleaned = re.sub(r"\s+", " ", raw_domain.strip()).lower()
        if cleaned in OFFICIAL_DOMAINS:
            return OFFICIAL_DOMAINS[cleaned]
        for key, canonical in OFFICIAL_DOMAINS.items():
            if key in cleaned:
                return canonical

    if section_hint == "RW":
        return "Information and Ideas"
    if section_hint == "Math":
        return "Algebra"
    return "Information and Ideas"


def infer_section(
    raw_section: str | None,
    domain: str,
    text: str,
    override_section: str = "auto",
) -> str:
    """Determine 'RW' or 'Math' from CLI override, header, domain, or content heuristics."""
    if override_section in ("RW", "Math"):
        return override_section
    if raw_section:
        low = raw_section.lower()
        if "math" in low:
            return "Math"
        if "reading" in low or "writing" in low or "rw" in low:
            return "RW"
    if domain in MATH_DOMAINS:
        return "Math"
    if domain in RW_DOMAINS:
        return "RW"

    math_signals = len(
        re.findall(
            r"(\b\d+x\b|\bf\(x\)|\bsolve for\b|\bequation\b|\btriangle\b|\bcircle\b|\bradius\b|\bslope\b|\bpercent\b|\bmedian\b)",
            text,
            re.IGNORECASE,
        )
    )
    rw_signals = len(
        re.findall(
            r"(\bWhich choice completes\b|\bWhich choice best\b|\bstandard English\b|\bpassage\b|\bmain purpose\b|\btransition\b|\bunderlined\b)",
            text,
            re.IGNORECASE,
        )
    )
    return "Math" if math_signals > rw_signals else "RW"


def infer_domain_from_text(section: str, text: str, override_domain: str = "auto") -> str:
    """Heuristic domain inference for generic SAT practice tests."""
    if override_domain != "auto":
        return normalize_domain(override_domain, section)

    low = text.lower()
    if section == "RW":
        if "conforms to the conventions of standard english" in low or "standard english" in low:
            return "Standard English Conventions"
        if "most logical transition" in low or "student has taken the following notes" in low or "accomplish this goal" in low:
            return "Expression of Ideas"
        if "most logical and precise word" in low or "main purpose of the text" in low or "text 1" in low and "text 2" in low:
            return "Craft and Structure"
        return "Information and Ideas"

    # Math heuristics
    if any(k in low for k in ("triangle", "circle", "radius", "diameter", "angle", "sin(", "cos(", "tan(", "cylinder", "cone", "prism", "sphere", "radians")):
        return "Geometry and Trigonometry"
    if any(k in low for k in ("mean", "median", "standard deviation", "margin of error", "survey", "random sample", "scatterplot", "probability", "percent", "two-way table")):
        return "Problem-Solving and Data Analysis"
    if any(k in low for k in ("x^2", "x²", "parabola", "vertex", "quadratic", "polynomial", "exponential", "radical", "discriminant")):
        return "Advanced Math"
    return "Algebra"


def normalize_difficulty(raw_diff: str | None) -> str:
    """Normalize difficulty string to easy|medium|hard."""
    if not raw_diff:
        return "medium"
    low = raw_diff.strip().lower()
    if "hard" in low or "high" in low or "3" in low:
        return "hard"
    if "easy" in low or "low" in low or "1" in low:
        return "easy"
    return "medium"


def clean_whitespace(text: str) -> str:
    """Normalize line endings and excessive spaces while preserving paragraph breaks."""
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.replace("\r\n", "\n").split("\n")]
    joined = "\n".join(lines)
    joined = re.sub(r"\n{3,}", "\n\n", joined)
    return joined.strip()


def split_passage_and_prompt(body: str, section: str) -> tuple[str, str]:
    """Split a question body into (passage, prompt) cleanly."""
    body = clean_whitespace(body)
    if not body:
        return "", ""

    # Common Digital SAT RW prompt stems
    rw_stems = [
        r"Which choice completes the text so that it conforms to the conventions of Standard English\?",
        r"Which choice completes the text with the most logical and precise word or phrase\?",
        r"Which choice completes the text with the most logical transition\?",
        r"Which choice best states the main (?:idea|purpose) of the text\?",
        r"Which choice best describes the (?:function|overall structure) of",
        r"Which (?:finding|quotation|statement).{0,80}(?:support|weaken|illustrate).{0,40}\?",
        r"Based on the (?:text|texts|table|graph),",
        r"The student wants to .{10,160}\?",
        r"Which choice most effectively uses relevant information from the notes",
    ]
    for pat in rw_stems:
        m = re.search(pat, body, re.IGNORECASE | re.DOTALL)
        if m:
            idx = m.start()
            passage = body[:idx].strip()
            prompt = body[idx:].strip()
            return passage, prompt

    paragraphs = [p.strip() for p in body.split("\n\n") if p.strip()]
    if section == "RW" and len(paragraphs) >= 2:
        return "\n\n".join(paragraphs[:-1]), paragraphs[-1]

    return "", body


def extract_choices_and_body(raw_body: str) -> tuple[str, list[str]]:
    """Extract A/B/C/D choices from question text, returning (body_without_choices, formatted_choices)."""
    # Match choice lines starting with A., A), (A) etc.
    choice_pattern = re.compile(
        r"(?m)^(?:\(([A-D])\)|([A-D])[\.\)])\s+(.+?)(?=(?:\n\s*(?:\([A-D]\)|[A-D][\.\)])\s+|\Z))",
        re.DOTALL,
    )
    matches = list(choice_pattern.finditer(raw_body))
    if len(matches) >= 4:
        # Take the last 4 contiguous choices A, B, C, D
        by_letter: dict[str, str] = {}
        first_pos = matches[0].start()
        for m in matches:
            letter = (m.group(1) or m.group(2)).upper()
            text = re.sub(r"\s+", " ", m.group(3)).strip()
            if letter in ("A", "B", "C", "D") and letter not in by_letter:
                by_letter[letter] = text
        if all(k in by_letter for k in ("A", "B", "C", "D")):
            stem = raw_body[:first_pos].strip()
            choices = [f"{k}) {by_letter[k]}" for k in ("A", "B", "C", "D")]
            return stem, choices

    return raw_body.strip(), []


def make_content_hash(item: dict[str, Any]) -> str:
    """Create a deterministic SHA-256 content hash for deduplication."""
    norm = "|".join(
        [
            re.sub(r"\s+", " ", str(item.get("passage", ""))).strip().lower(),
            re.sub(r"\s+", " ", str(item.get("prompt", ""))).strip().lower(),
            "|".join(re.sub(r"\s+", " ", c).strip().lower() for c in item.get("choices", [])),
        ]
    )
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()[:16]


def build_question_record(
    *,
    qid: str,
    section: str,
    domain: str,
    skill: str,
    difficulty: str,
    passage: str,
    prompt: str,
    choices: list[str],
    answer: str,
    explanation: str,
    source: str,
) -> dict[str, Any]:
    """Build a schema-compliant question dictionary."""
    q_type = "mcq" if len(choices) == 4 else "spr"
    if q_type == "mcq":
        ans_clean = answer.strip().upper()[:1]
        if ans_clean not in ("A", "B", "C", "D"):
            ans_clean = "A"
    else:
        ans_clean = answer.strip() or "0"

    is_challenge = difficulty == "hard"
    target_sec = 70 if section == "RW" else 95
    if difficulty == "easy":
        target_sec = 55 if section == "RW" else 70
    elif difficulty == "hard":
        target_sec = 80 if section == "RW" else 115

    return {
        "id": qid,
        "section": section,
        "domain": domain,
        "skill": skill or domain,
        "difficulty": difficulty,
        "challenge": is_challenge,
        "module_eligible": [2] if difficulty == "hard" else [1, 2],
        "passage": passage,
        "prompt": prompt,
        "type": q_type,
        "choices": choices,
        "answer": ans_clean,
        "explanation": explanation or "Review the official rationale and verify each distractor.",
        "desmos_recipe": None,
        "trap_note": "Watch for College Board scope, punctuation boundary, or sign-flip traps.",
        "target_sec": target_sec,
        "source": source,
    }


def parse_cb_question_bank(
    text: str,
    override_section: str = "auto",
    override_domain: str = "auto",
) -> list[dict[str, Any]]:
    """Parse College Board Educator Question Bank PDF text exports."""
    # Split on "Question ID <id>" blocks
    blocks = re.split(r"(?m)(?=^Question ID\s+[A-Za-z0-9_-]+)", text)
    results: list[dict[str, Any]] = []

    for idx, block in enumerate(blocks, start=1):
        id_match = re.search(r"^Question ID\s+([A-Za-z0-9_-]+)", block, re.MULTILINE)
        if not id_match:
            continue
        cb_id = id_match.group(1).strip()

        sec_match = re.search(r"(?:Test|Section)\s*[:\n]\s*(Reading and Writing|Math)", block, re.IGNORECASE)
        dom_match = re.search(r"Domain\s*[:\n]\s*([^\n]+)", block, re.IGNORECASE)
        skill_match = re.search(r"Skill\s*[:\n]\s*([^\n]+)", block, re.IGNORECASE)
        diff_match = re.search(r"Difficulty\s*[:\n]\s*([^\n]+)", block, re.IGNORECASE)

        raw_domain = dom_match.group(1).strip() if dom_match else None
        raw_section = sec_match.group(1).strip() if sec_match else None
        difficulty = normalize_difficulty(diff_match.group(1) if diff_match else None)
        skill = re.sub(r"\s+", " ", skill_match.group(1)).strip() if skill_match else ""

        domain_guess = (
            normalize_domain(override_domain, override_section)
            if override_domain != "auto"
            else normalize_domain(raw_domain, override_section)
        )
        section = infer_section(raw_section, domain_guess, block, override_section)
        if override_domain == "auto" and not raw_domain:
            domain = infer_domain_from_text(section, block, "auto")
        else:
            domain = domain_guess

        # Extract Correct Answer and Rationale
        ans_match = re.search(
            r"(?:Correct Answer|Answer)\s*:\s*([A-D]|[-+]?\d+(?:[./]\d+)?)",
            block,
            re.IGNORECASE,
        )
        answer = ans_match.group(1).strip() if ans_match else ""

        rat_match = re.search(
            r"Rationale\s*[:\n]\s*(.+?)(?=\nQuestion Difficulty\s*:|\Z)",
            block,
            re.IGNORECASE | re.DOTALL,
        )
        explanation = clean_whitespace(rat_match.group(1)) if rat_match else ""

        # Extract question body between metadata header ("ID: <cb_id>" or Difficulty line) and Correct Answer / Rationale
        body_start = 0
        id_line = re.search(rf"(?m)^ID:\s*{re.escape(cb_id)}\b.*$", block)
        if id_line:
            body_start = id_line.end()
        elif diff_match:
            body_start = diff_match.end()
        elif skill_match:
            body_start = skill_match.end()

        body_end = len(block)
        for marker in (r"(?m)^Correct Answer\s*:", r"(?m)^Rationale\s*:"):
            m_end = re.search(marker, block[body_start:], re.IGNORECASE)
            if m_end:
                body_end = min(body_end, body_start + m_end.start())

        raw_body = block[body_start:body_end].strip()
        stem, choices = extract_choices_and_body(raw_body)
        passage, prompt = split_passage_and_prompt(stem, section)

        if not prompt and not passage:
            continue

        prefix = "RW" if section == "RW" else "MATH"
        qid = f"CB-{prefix}-{cb_id}"
        results.append(
            build_question_record(
                qid=qid,
                section=section,
                domain=domain,
                skill=skill or domain,
                difficulty=difficulty,
                passage=passage,
                prompt=prompt,
                choices=choices,
                answer=answer,
                explanation=explanation,
                source="cb_question_bank",
            )
        )

    return results


def parse_generic_sat_pdf(
    text: str,
    override_section: str = "auto",
    override_domain: str = "auto",
) -> list[dict[str, Any]]:
    """Parse generic numbered SAT practice test PDFs with optional trailing answer key."""
    # Separate optional trailing Answer Key section
    key_map: dict[int, str] = {}
    main_text = text
    ak_match = re.search(r"(?im)^(?:Answer Key|Answers)\s*$", text)
    if ak_match:
        main_text = text[: ak_match.start()]
        ak_text = text[ak_match.end() :]
        for num_s, ans_s in re.findall(
            r"(?m)^\s*(?:Q\s*)?(\d{1,3})[\.\)]\s*([A-D]|[-+]?\d+(?:[./]\d+)?)\b",
            ak_text,
            re.IGNORECASE,
        ):
            key_map[int(num_s)] = ans_s.strip()

    # Split numbered questions: "1. ..." or "Question 1"
    q_blocks = re.split(r"(?m)(?=^(?:Question\s+)?\d{1,3}[\.\):]\s+)", main_text)
    results: list[dict[str, Any]] = []

    for block in q_blocks:
        hdr = re.match(r"^(?:Question\s+)?(\d{1,3})[\.\):]\s+(.+)", block.strip(), re.DOTALL)
        if not hdr:
            continue
        q_num = int(hdr.group(1))
        content = hdr.group(2).strip()

        # Check inline answer/explanation
        inline_ans = re.search(
            r"(?im)^(?:Correct )?Answer\s*:\s*([A-D]|[-+]?\d+(?:[./]\d+)?)\s*$",
            content,
        )
        inline_exp = re.search(r"(?is)^(?:Explanation|Rationale)\s*:\s*(.+)$", content, re.MULTILINE)

        answer = inline_ans.group(1).strip() if inline_ans else key_map.get(q_num, "")
        explanation = clean_whitespace(inline_exp.group(1)) if inline_exp else ""

        cut_pos = len(content)
        if inline_ans:
            cut_pos = min(cut_pos, inline_ans.start())
        if inline_exp:
            cut_pos = min(cut_pos, inline_exp.start())

        clean_body = content[:cut_pos].strip()
        stem, choices = extract_choices_and_body(clean_body)
        if not choices and not re.search(r"\?|\bfind\b|\bsolve\b|\bvalue\b|\bwhat\b", stem, re.IGNORECASE):
            continue

        section = infer_section(None, "", stem, override_section)
        domain = infer_domain_from_text(section, stem, override_domain)
        passage, prompt = split_passage_and_prompt(stem, section)
        if not prompt:
            continue

        prefix = "RW" if section == "RW" else "MATH"
        qid = f"PDF-{prefix}-{q_num:03d}"
        results.append(
            build_question_record(
                qid=qid,
                section=section,
                domain=domain,
                skill=domain,
                difficulty="medium",
                passage=passage,
                prompt=prompt,
                choices=choices,
                answer=answer,
                explanation=explanation,
                source="pdf_import",
            )
        )

    return results


def parse_sat_text(
    text: str,
    override_section: str = "auto",
    override_domain: str = "auto",
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """Auto-detect format, parse questions, deduplicate by content hash, and compute stats."""
    is_cb = bool(re.search(r"(?m)^Question ID\s+[A-Za-z0-9_-]+", text))
    raw_items = (
        parse_cb_question_bank(text, override_section, override_domain)
        if is_cb
        else parse_generic_sat_pdf(text, override_section, override_domain)
    )

    deduped: list[dict[str, Any]] = []
    seen_hashes: set[str] = set()
    seen_ids: set[str] = set()
    duplicates_removed = 0

    for item in raw_items:
        h = make_content_hash(item)
        if h in seen_hashes:
            duplicates_removed += 1
            continue
        seen_hashes.add(h)

        # Ensure unique IDs even if two distinct questions shared a number
        base_id = item["id"]
        unique_id = base_id
        suffix = 2
        while unique_id in seen_ids:
            unique_id = f"{base_id}-{suffix}"
            suffix += 1
        item["id"] = unique_id
        seen_ids.add(unique_id)
        deduped.append(item)

    by_section: dict[str, int] = {"RW": 0, "Math": 0}
    by_domain: dict[str, int] = {}
    for q in deduped:
        by_section[q["section"]] = by_section.get(q["section"], 0) + 1
        by_domain[q["domain"]] = by_domain.get(q["domain"], 0) + 1

    stats = {
        "format_detected": "college_board_question_bank" if is_cb else "generic_numbered_sat",
        "raw_parsed": len(raw_items),
        "deduplicated_count": len(deduped),
        "duplicates_removed": duplicates_removed,
        "by_section": by_section,
        "by_domain": by_domain,
    }
    return deduped, stats


def run_self_test() -> int:
    """Run deterministic unit tests on sample CB Question Bank & generic SAT text."""
    sample_cb_text = """
Question ID 7a8b9c10
Assessment: SAT
Test: Reading and Writing
Domain: Standard English Conventions
Skill: Boundaries
Difficulty: Hard
ID: 7a8b9c10
Marine biologist Dr. Elena Vance spent three winters tagging Greenland sharks in the North Atlantic ______ her telemetry logs revealed that several individuals remained active beneath pack ice at depths exceeding 1,200 meters.
Which choice completes the text so that it conforms to the conventions of Standard English?
A. Ocean; however,
B. Ocean, however,
C. Ocean;
D. Ocean,
Correct Answer: A
Rationale: Choice A is the best answer because a semicolon properly joins two independent clauses, and "however," functions as a conjunctive adverb.

Question ID 7a8b9c10
Assessment: SAT
Test: Reading and Writing
Domain: Standard English Conventions
Skill: Boundaries
Difficulty: Hard
ID: 7a8b9c10
Marine biologist Dr. Elena Vance spent three winters tagging Greenland sharks in the North Atlantic ______ her telemetry logs revealed that several individuals remained active beneath pack ice at depths exceeding 1,200 meters.
Which choice completes the text so that it conforms to the conventions of Standard English?
A. Ocean; however,
B. Ocean, however,
C. Ocean;
D. Ocean,
Correct Answer: A
Rationale: Duplicate entry to verify content-hash deduplication.

Question ID 4f2e1d09
Assessment: SAT
Test: Math
Domain: Geometry and Trigonometry
Skill: Circles
Difficulty: Medium
ID: 4f2e1d09
In the xy-plane, the equation of a circle is x^2 - 6x + y^2 + 8y = 11. What is the radius of the circle?
Correct Answer: 6
Rationale: Completing the square gives (x - 3)^2 + (y + 4)^2 = 11 + 9 + 16 = 36, so r = 6.
"""

    sample_generic_text = """
1. A solar array produces 450 kilowatt-hours in its first month. Each subsequent month, output increases by 4%. Which equation models monthly output M after t months?
A) M = 450(0.04)^t
B) M = 450(1.04)^t
C) M = 450 + 0.04t
D) M = 450(0.96)^t

2. While urban heat islands elevate nighttime temperatures, tree-canopy corridors can reduce street-level heat by up to 3 degrees Celsius. ______ city planners have begun prioritizing shaded pedestrian greenways over wide asphalt plazas.
Which choice completes the text with the most logical transition?
A) Nevertheless,
B) Consequently,
C) Specifically,
D) In contrast,

Answer Key
1. B
2. B
"""

    cb_items, cb_stats = parse_sat_text(sample_cb_text)
    assert cb_stats["format_detected"] == "college_board_question_bank"
    assert cb_stats["raw_parsed"] == 3
    assert cb_stats["deduplicated_count"] == 2
    assert cb_stats["duplicates_removed"] == 1
    assert cb_items[0]["id"] == "CB-RW-7a8b9c10"
    assert cb_items[0]["domain"] == "Standard English Conventions"
    assert cb_items[0]["type"] == "mcq"
    assert cb_items[0]["answer"] == "A"
    assert len(cb_items[0]["choices"]) == 4
    assert cb_items[1]["id"] == "CB-MATH-4f2e1d09"
    assert cb_items[1]["domain"] == "Geometry and Trigonometry"
    assert cb_items[1]["type"] == "spr"
    assert cb_items[1]["answer"] == "6"

    gen_items, gen_stats = parse_sat_text(sample_generic_text)
    assert gen_stats["format_detected"] == "generic_numbered_sat"
    assert gen_stats["deduplicated_count"] == 2
    assert gen_items[0]["section"] == "Math"
    assert gen_items[0]["answer"] == "B"
    assert gen_items[1]["section"] == "RW"
    assert gen_items[1]["domain"] == "Expression of Ideas"
    assert gen_items[1]["answer"] == "B"

    required_keys = {
        "id", "section", "domain", "skill", "difficulty", "challenge",
        "module_eligible", "passage", "prompt", "type", "choices", "answer",
        "explanation", "desmos_recipe", "trap_note", "target_sec", "source",
    }
    for item in cb_items + gen_items:
        assert set(item.keys()) == required_keys
        assert item["domain"] in ALL_VALID_DOMAINS

    summary = {
        "status": "PASS",
        "cb_test": cb_stats,
        "generic_test": gen_stats,
        "total_assertions_passed": True,
    }
    print(json.dumps(summary, indent=2))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Ingest SAT PDFs into RECALLITHM JSON schema.")
    parser.add_argument("input_pdf", nargs="?", help="Path to input SAT PDF file.")
    parser.add_argument("--out", help="Output JSON file path.")
    parser.add_argument("--section", choices=["auto", "RW", "Math"], default="auto")
    parser.add_argument("--domain", default="auto", help="Official SAT domain name or 'auto'.")
    parser.add_argument("--self-test", action="store_true", help="Run built-in deterministic parser tests.")
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    if not args.input_pdf:
        parser.error("input_pdf is required unless --self-test is specified.")

    pdf_path = Path(args.input_pdf)
    out_path = Path(args.out) if args.out else pdf_path.with_suffix(".ingested.json")

    raw_text = extract_pdf_text(pdf_path)
    items, stats = parse_sat_text(raw_text, override_section=args.section, override_domain=args.domain)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    result = {"ok": True, "input": str(pdf_path), "output": str(out_path), **stats}
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
