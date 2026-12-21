#!/usr/bin/env python3
"""Deterministic QCV validator for data/calibrated_clones.json.

Verifies schema integrity, Wave 3 distribution quotas, spoiler-safe parent
lineage against official_cb_bank.json, zero 9-word shingle overlap across all
2,103 CB bank items, RW passage/rationale calibration, and independent
fractions.Fraction / math proofs for all 16 Math clones.
"""

from __future__ import annotations

import json
import math
import re
import sys
from collections import Counter
from fractions import Fraction
from pathlib import Path
from typing import Any, Callable

ROOT = Path(__file__).resolve().parent.parent
CLONES_PATH = ROOT / "data" / "calibrated_clones.json"
CB_BANK_PATH = ROOT / "data" / "official_cb_bank.json"

REQUIRED_KEYS = (
    "id",
    "template_cb_qid",
    "section",
    "domain",
    "skill",
    "difficulty",
    "challenge",
    "module_eligible",
    "passage",
    "prompt",
    "type",
    "choices",
    "answer",
    "accepted_answers",
    "explanation",
    "desmos_recipe",
    "trap_note",
    "target_sec",
    "source",
    "render_mode",
    "spoiler_safe",
)


def tokenize_words(text: str) -> list[str]:
    """Normalize text into lowercase alphanumeric word tokens for shingle checks."""
    return re.findall(r"[a-z0-9]+", (text or "").lower())


def build_shingles(tokens: list[str], n: int = 9) -> set[tuple[str, ...]]:
    """Return all contiguous n-word tuples from token sequence."""
    if len(tokens) < n:
        return set()
    return {tuple(tokens[i : i + n]) for i in range(len(tokens) - n + 1)}


def strip_choice_prefix(choice: str) -> str:
    """Strip leading 'A) ' .. 'D) ' label from an MCQ choice string."""
    return re.sub(r"^[A-D]\)\s*", "", choice).strip()


def keyed_choice_text(item: dict[str, Any]) -> str:
    """Return the text of the keyed choice A/B/C/D for an MCQ item."""
    ans = item["answer"]
    assert ans in ("A", "B", "C", "D"), f"{item['id']}: invalid MCQ answer {ans!r}"
    idx = ord(ans) - ord("A")
    choices = item["choices"]
    assert len(choices) == 4, f"{item['id']}: expected 4 choices, got {len(choices)}"
    expected_prefix = f"{ans}) "
    assert choices[idx].startswith(expected_prefix), (
        f"{item['id']}: choice[{idx}] missing prefix {expected_prefix!r}"
    )
    return strip_choice_prefix(choices[idx])


def parse_number_token(text: str) -> Fraction:
    """Parse an integer, decimal, fraction, or '$'-prefixed numeric choice into Fraction."""
    cleaned = text.strip().lstrip("$").replace(",", "").strip()
    return Fraction(cleaned)


def check_spr_answers(item: dict[str, Any], exact: Fraction) -> None:
    """Assert SPR item['answer'] and all item['accepted_answers'] equal exact Fraction."""
    ans_frac = parse_number_token(item["answer"])
    assert ans_frac == exact, f"{item['id']}: answer {item['answer']!r} != {exact}"
    accepted = item["accepted_answers"]
    assert isinstance(accepted, list) and len(accepted) >= 1, (
        f"{item['id']}: accepted_answers must be non-empty list"
    )
    assert item["answer"] in accepted, f"{item['id']}: answer missing from accepted_answers"
    for tok in accepted:
        assert parse_number_token(tok) == exact, (
            f"{item['id']}: accepted answer {tok!r} != {exact}"
        )


def verify_math_001(item: dict[str, Any]) -> None:
    exact = Fraction(1250) * (Fraction(84, 100) ** 2)
    assert exact == 882
    assert parse_number_token(keyed_choice_text(item)) == exact


def verify_math_002(item: dict[str, Any]) -> None:
    restored_1750_plus = 9 + 10
    total_1750_plus = (15 + 9) + (14 + 10)
    exact = Fraction(restored_1750_plus, total_1750_plus)
    assert exact == Fraction(19, 48)
    assert parse_number_token(keyed_choice_text(item)) == exact


def verify_math_003(item: dict[str, Any]) -> None:
    actual_side_ft = Fraction(25) * 12
    reduced_side_in = Fraction(25) * Fraction(80, 100)
    ft_per_in = actual_side_ft / reduced_side_in
    exact_area = ft_per_in ** 2
    assert exact_area == 225
    check_spr_answers(item, exact_area)


def verify_math_004(item: dict[str, Any]) -> None:
    density_kg_m3 = Fraction(2500)
    mass_kg = Fraction(20)
    vol_m3 = mass_kg / density_kg_m3
    edge_cm_num = math.isqrt(vol_m3.denominator)  # cube root check below
    del edge_cm_num
    edge_m = round(float(vol_m3) ** (1 / 3), 10)
    exact_cm = Fraction(edge_m).limit_denominator(1000) * 100
    assert (exact_cm / 100) ** 3 * density_kg_m3 == mass_kg
    assert exact_cm == 20
    check_spr_answers(item, exact_cm)


def verify_math_005(item: dict[str, Any]) -> None:
    # Construct concrete 10-point dataset P with mean(x)=6 and OLS y = 3 + 2x.
    xs = [Fraction(v) for v in (2, 4, 5, 5, 6, 6, 7, 7, 9, 9)]
    ys = [3 + 2 * x for x in xs]

    def ols(x_vals: list[Fraction], y_vals: list[Fraction]) -> tuple[Fraction, Fraction]:
        mx = sum(x_vals) / len(x_vals)
        my = sum(y_vals) / len(y_vals)
        sxx = sum((x - mx) ** 2 for x in x_vals)
        sxy = sum((x - mx) * (y - my) for x, y in zip(x_vals, y_vals))
        slope = sxy / sxx
        intercept = my - slope * mx
        return intercept, slope

    a, b = ols(xs, ys)
    assert a == 3 and b == 2 and sum(xs) / len(xs) == 6
    c, d = ols(xs + [Fraction(6)], ys + [Fraction(26)])
    stmt_1 = d > b
    stmt_2 = c > a
    assert (not stmt_1) and stmt_2
    assert keyed_choice_text(item) == "Statement II only"


def verify_math_006(item: dict[str, Any]) -> None:
    est = Fraction(38)
    moe = Fraction(32, 10)
    low, high = est - moe, est + moe
    assert low == Fraction("34.8") and high == Fraction("41.2")
    key_text = keyed_choice_text(item)
    m = re.search(r"(\d+(?:\.\d+)?)%", key_text)
    assert m is not None
    val = Fraction(m.group(1))
    assert val < low or val > high
    assert "doubtful" in key_text.lower()


def verify_math_007(item: dict[str, Any]) -> None:
    angle_deg = 180 - 35 - 55
    pi_coeff = Fraction(angle_deg, 360) * 2 * 12
    assert pi_coeff == 6
    assert keyed_choice_text(item) == f"{pi_coeff}π"


def verify_math_008(item: dict[str, Any]) -> None:
    exact = Fraction(24) * (Fraction(45, 10) / Fraction(60, 10))
    assert exact == 18
    assert parse_number_token(keyed_choice_text(item)) == exact


def verify_math_009(item: dict[str, Any]) -> None:
    # x^2 - 10x + y^2 + 6y + 9 = 0 => (x - 5)^2 + (y + 3)^2 = 25
    cx, cy = Fraction(5), Fraction(-3)
    r_a_sq = cx ** 2 + cy ** 2 - 9
    r_a = math.isqrt(int(r_a_sq))
    assert r_a ** 2 == r_a_sq
    r_b = 2 * r_a
    # Solve (13 - 5)^2 + (k + 3)^2 = r_b^2 with k > 0
    rem = r_b ** 2 - (13 - int(cx)) ** 2
    root = math.isqrt(rem)
    assert root ** 2 == rem
    k_pos = Fraction(root + int(cy))
    assert k_pos > 0
    assert (13 - cx) ** 2 + (k_pos - cy) ** 2 == r_b ** 2
    assert k_pos == 3
    check_spr_answers(item, k_pos)


def verify_math_010(item: dict[str, Any]) -> None:
    area_ratio = Fraction(9, 4)
    k = Fraction(math.isqrt(area_ratio.numerator), math.isqrt(area_ratio.denominator))
    assert k ** 2 == area_ratio
    vol_n = Fraction(128) * (k ** 3)
    assert vol_n == 432
    check_spr_answers(item, vol_n)


def verify_math_011(item: dict[str, Any]) -> None:
    opp_p, hyp_p = 7, 25
    adj_p = math.isqrt(hyp_p ** 2 - opp_p ** 2)
    assert adj_p ** 2 + opp_p ** 2 == hyp_p ** 2
    # U corresponds to R (complement of P), so tan(U) = tan(R) = adj_P / opp_P
    exact_tan_u = Fraction(adj_p, opp_p)
    assert exact_tan_u == Fraction(24, 7)
    assert parse_number_token(keyed_choice_text(item)) == exact_tan_u


def verify_math_012(item: dict[str, Any]) -> None:
    # Altitude = (s / 2) * sqrt(3) = 9 * sqrt(3) => s = 18 => perimeter = 54
    half_side = Fraction(9)
    side = 2 * half_side
    perimeter = 3 * side
    assert math.isclose(float(side) * math.sqrt(3) / 2, 9 * math.sqrt(3), rel_tol=1e-12)
    assert perimeter == 54
    assert parse_number_token(keyed_choice_text(item)) == perimeter


def verify_math_013(item: dict[str, Any]) -> None:
    scale = Fraction(48, 12)
    a = scale * Fraction(3, 4)
    b = scale * Fraction(-5, 8)
    exact = a - b
    assert exact == Fraction(11, 2)
    check_spr_answers(item, exact)


def verify_math_014(item: dict[str, Any]) -> None:
    # 3x^2 - 18x + (29 - k) = 0 has no real solutions iff disc < 0
    def disc(k: Fraction) -> Fraction:
        return Fraction((-18) ** 2) - 4 * 3 * (29 - k)

    negative_choices = []
    for ch in item["choices"]:
        val = parse_number_token(strip_choice_prefix(ch))
        if disc(val) < 0:
            negative_choices.append(ch[0])
    assert negative_choices == [item["answer"]] == ["A"]


def verify_math_015(item: dict[str, Any]) -> None:
    # P(0)=320, P(4)=320*1.15=368, P(8)=320*1.15^2=423.2
    def eval_choice(txt: str, t: float) -> float:
        expr = txt.split("=", 1)[1].strip().replace("^", "**")
        expr = re.sub(r"(\d)([a-zA-Z(])", r"\1*\2", expr)
        return float(eval(expr, {"__builtins__": {}}, {"t": t}))

    passing = []
    for ch in item["choices"]:
        txt = strip_choice_prefix(ch)
        ok = all(
            math.isclose(eval_choice(txt, t), 320.0 * (1.15 ** (t / 4.0)), rel_tol=1e-9)
            for t in (0.0, 4.0, 8.0)
        )
        if ok:
            passing.append(ch[0])
    assert passing == [item["answer"]] == ["D"]


def verify_math_016(item: dict[str, Any]) -> None:
    # 2x^2 - 7x + 5 = 17 - 2x => 2x^2 - 5x - 12 = 0
    a, b, c = 2, -5, -12
    disc = b ** 2 - 4 * a * c
    sq = math.isqrt(disc)
    assert sq ** 2 == disc
    x1 = Fraction(-b - sq, 2 * a)
    x2 = Fraction(-b + sq, 2 * a)
    y1 = 17 - 2 * x1
    y2 = 17 - 2 * x2
    assert y1 == 2 * x1 ** 2 - 7 * x1 + 5
    assert y2 == 2 * x2 ** 2 - 7 * x2 + 5
    exact_sum = y1 + y2
    assert exact_sum == 29
    check_spr_answers(item, exact_sum)


MATH_VERIFIERS: dict[str, Callable[[dict[str, Any]], None]] = {
    "CLONE-MATH-001": verify_math_001,
    "CLONE-MATH-002": verify_math_002,
    "CLONE-MATH-003": verify_math_003,
    "CLONE-MATH-004": verify_math_004,
    "CLONE-MATH-005": verify_math_005,
    "CLONE-MATH-006": verify_math_006,
    "CLONE-MATH-007": verify_math_007,
    "CLONE-MATH-008": verify_math_008,
    "CLONE-MATH-009": verify_math_009,
    "CLONE-MATH-010": verify_math_010,
    "CLONE-MATH-011": verify_math_011,
    "CLONE-MATH-012": verify_math_012,
    "CLONE-MATH-013": verify_math_013,
    "CLONE-MATH-014": verify_math_014,
    "CLONE-MATH-015": verify_math_015,
    "CLONE-MATH-016": verify_math_016,
}


def main() -> int:
    with CLONES_PATH.open("r", encoding="utf-8") as f:
        clones: list[dict[str, Any]] = json.load(f)
    with CB_BANK_PATH.open("r", encoding="utf-8") as f:
        cb_bank: list[dict[str, Any]] = json.load(f)

    assert len(clones) == 32, f"Expected 32 clones, found {len(clones)}"
    ids = [q["id"] for q in clones]
    assert len(set(ids)) == 32, "Duplicate clone IDs found"

    cb_by_qid = {q["cb_qid"]: q for q in cb_bank}
    cb_shingles_9: set[tuple[str, ...]] = set()
    for q in cb_bank:
        cb_shingles_9 |= build_shingles(tokenize_words(q.get("passage", "")), 9)
        cb_shingles_9 |= build_shingles(tokenize_words(q.get("prompt", "")), 9)
        full_cb = " ".join(
            [q.get("passage", ""), q.get("prompt", "")] + [strip_choice_prefix(c) for c in q.get("choices", [])]
        )
        cb_shingles_9 |= build_shingles(tokenize_words(full_cb), 9)

    rw_clones = [q for q in clones if q["section"] == "RW"]
    math_clones = [q for q in clones if q["section"] == "Math"]
    assert len(rw_clones) == 16 and len(math_clones) == 16

    # Check schema, lineage, zero 9-gram leakage, and common invariants
    used_parents: set[str] = set()
    shingle_overlaps = 0
    rw_word_counts: list[int] = []

    for q in clones:
        missing = [k for k in REQUIRED_KEYS if k not in q]
        assert not missing, f"{q.get('id')}: missing keys {missing}"
        assert q["source"] == "arif_calibrated_clone", f"{q['id']}: bad source"
        assert q["render_mode"] == "text", f"{q['id']}: bad render_mode"
        assert q["spoiler_safe"] is True, f"{q['id']}: spoiler_safe must be True"
        assert q["difficulty"] in ("medium", "hard"), f"{q['id']}: bad difficulty"
        assert q["challenge"] == (q["difficulty"] == "hard"), f"{q['id']}: challenge mismatch"
        assert q["module_eligible"] == ([2] if q["difficulty"] == "hard" else [1, 2])
        assert q["target_sec"] == (71 if q["section"] == "RW" else 95)

        qid = q["template_cb_qid"]
        assert qid in cb_by_qid, f"{q['id']}: template_cb_qid {qid} not in CB bank"
        assert qid not in used_parents, f"{q['id']}: duplicate template_cb_qid {qid}"
        used_parents.add(qid)
        parent = cb_by_qid[qid]
        assert parent.get("spoiler_safe") is True, f"{q['id']}: parent {qid} is NOT spoiler_safe"
        assert parent["section"] == q["section"], f"{q['id']}: section mismatch vs {qid}"
        assert parent["domain"] == q["domain"], f"{q['id']}: domain mismatch vs {qid}"

        # Zero 9-gram leakage check against ALL 2,103 CB items
        # (exclude the two universal canonical CB RW rubric stems from prompt overlap)
        rw_boilerplate_prompts = {
            "Which choice completes the text so that it conforms to the conventions of Standard English?",
            "Which choice most logically completes the text?",
        }
        passage_choices_text = " ".join(
            [q["passage"]] + [strip_choice_prefix(c) for c in q["choices"]]
        )
        clone_shingles = build_shingles(tokenize_words(passage_choices_text), 9)
        if not (q["section"] == "RW" and q["prompt"] in rw_boilerplate_prompts):
            clone_shingles |= build_shingles(tokenize_words(q["prompt"]), 9)
            clone_shingles |= build_shingles(
                tokenize_words(f"{q['passage']} {q['prompt']}"), 9
            )
        overlap = clone_shingles & cb_shingles_9
        if overlap:
            shingle_overlaps += len(overlap)
            raise AssertionError(f"{q['id']}: 9-gram overlap with CB bank: {next(iter(overlap))}")

        if q["type"] == "mcq":
            assert len(q["choices"]) == 4, f"{q['id']}: MCQ must have 4 choices"
            assert q["answer"] in ("A", "B", "C", "D")
            assert q["accepted_answers"] == [q["answer"]]
            for idx, letter in enumerate(("A", "B", "C", "D")):
                assert q["choices"][idx].startswith(f"{letter}) "), f"{q['id']}: choice prefix error"
        elif q["type"] == "spr":
            assert q["section"] == "Math", f"{q['id']}: RW cannot be SPR"
            assert q["choices"] == [], f"{q['id']}: SPR choices must be []"
        else:
            raise AssertionError(f"{q['id']}: unknown type {q['type']!r}")

    # RW quotas and calibration checks
    sec_rw = [q for q in rw_clones if q["domain"] == "Standard English Conventions"]
    ii_rw = [q for q in rw_clones if q["domain"] == "Information and Ideas"]
    assert len(sec_rw) == 10, f"Expected 10 SEC, got {len(sec_rw)}"
    assert len(ii_rw) == 6, f"Expected 6 Info&Ideas, got {len(ii_rw)}"
    assert Counter(q["skill"] for q in sec_rw) == {
        "Boundaries": 5,
        "Form, Structure, and Sense": 5,
    }
    assert Counter(q["difficulty"] for q in sec_rw) == {"medium": 4, "hard": 6}
    assert Counter(q["skill"] for q in ii_rw) == {
        "Command of Evidence": 3,
        "Inferences": 3,
    }
    assert Counter(q["difficulty"] for q in ii_rw) == {"medium": 2, "hard": 4}

    for q in rw_clones:
        wc = len(re.findall(r"\S+", q["passage"]))
        rw_word_counts.append(wc)
        assert 30 <= wc <= 145, f"{q['id']}: passage word count {wc} outside [30, 145]"
        expl = q["explanation"]
        for letter in ("A", "B", "C", "D"):
            assert f"Choice {letter}" in expl, (
                f"{q['id']}: explanation must explicitly address Choice {letter}"
            )

    # Math quotas, LaTeX-free check, and programmatic proofs
    psda_m = [q for q in math_clones if q["domain"] == "Problem-Solving and Data Analysis"]
    geo_m = [q for q in math_clones if q["domain"] == "Geometry and Trigonometry"]
    alg_adv_m = [q for q in math_clones if q["domain"] in ("Algebra", "Advanced Math")]
    assert len(psda_m) == 6 and Counter(q["difficulty"] for q in psda_m) == {"medium": 2, "hard": 4}
    assert len(geo_m) == 6 and Counter(q["difficulty"] for q in geo_m) == {"medium": 2, "hard": 4}
    assert len(alg_adv_m) == 4 and all(q["difficulty"] == "hard" and q["challenge"] for q in alg_adv_m)
    assert all(isinstance(q["desmos_recipe"], str) and len(q["desmos_recipe"]) > 10 for q in alg_adv_m)

    spr_count = sum(1 for q in math_clones if q["type"] == "spr")
    assert spr_count >= 4, f"Expected >= 4 Math SPR clones, got {spr_count}"

    assert set(MATH_VERIFIERS.keys()) == {q["id"] for q in math_clones}
    for q in math_clones:
        blob = " ".join([q["prompt"], q["explanation"]] + q["choices"])
        blob_no_currency = re.sub(r"\$\d[\d,]*(?:\.\d+)?", "", blob)
        assert "$" not in blob_no_currency and not re.search(
            r"\\(frac|sqrt|pi|times|cdot|leq|geq|left|right|theta)", blob
        ), (
            f"{q['id']}: LaTeX token found in plain-text Math item"
        )
        MATH_VERIFIERS[q["id"]](q)

    summary = {
        "status": "PASS",
        "total_clones": len(clones),
        "rw_count": len(rw_clones),
        "math_count": len(math_clones),
        "math_spr_count": spr_count,
        "rw_by_domain": dict(sorted(Counter(q["domain"] for q in rw_clones).items())),
        "rw_by_skill": dict(sorted(Counter(q["skill"] for q in rw_clones).items())),
        "math_by_domain": dict(sorted(Counter(q["domain"] for q in math_clones).items())),
        "difficulty_counts": dict(sorted(Counter(q["difficulty"] for q in clones).items())),
        "unique_spoiler_safe_parents": len(used_parents),
        "nine_gram_overlaps": shingle_overlaps,
        "rw_passage_wc_min": min(rw_word_counts),
        "rw_passage_wc_max": max(rw_word_counts),
        "math_proofs_passed": len(MATH_VERIFIERS),
    }
    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
