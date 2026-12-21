#!/usr/bin/env python3
"""
On-Demand Official College Board Question/Rationale PNG Renderer.

Renders crisp anti-spoiler cropped PNGs from `papers/*.pdf`
using `pdftoppm -png -r 180` + `pdftotext -bbox-layout` + `PIL.Image`.

CLI:
  python3 scripts/render_cb_question.py --qid <cb_qid> --part <question|rationale> --out <output.png>
  python3 scripts/render_cb_question.py --self-test
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

from PIL import Image, ImageChops

ROOT_DIR = Path(".")
PAPERS_DIR = ROOT_DIR / "papers"
DATA_DIR = ROOT_DIR / "data"
BANK_PATH = DATA_DIR / "official_cb_bank.json"

DPI = 180
PADDING_PX = 16


def load_bank_index(bank_path: Path = BANK_PATH) -> dict[str, dict[str, Any]]:
    """Load official_cb_bank.json keyed by cb_qid."""
    data = json.loads(bank_path.read_text(encoding="utf-8"))
    return {item["cb_qid"]: item for item in data}


def get_bbox_pages(
    pdf_path: Path, page_start: int, page_end: int
) -> list[dict[str, Any]]:
    """Run `pdftotext -bbox-layout` on [page_start, page_end] and return page word geometry."""
    proc = subprocess.run(
        [
            "pdftotext",
            "-bbox-layout",
            "-f",
            str(page_start),
            "-l",
            str(page_end),
            str(pdf_path),
            "-",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    xml_clean = re.sub(r'\sxmlns="[^"]+"', "", proc.stdout)
    root = ET.fromstring(xml_clean)
    pages: list[dict[str, Any]] = []
    for p_el in root.findall(".//page"):
        pw = float(p_el.attrib["width"])
        ph = float(p_el.attrib["height"])
        words: list[tuple[float, float, float, float, str]] = []
        for w in p_el.findall(".//word"):
            txt = w.text or ""
            if txt:
                words.append(
                    (
                        float(w.attrib["xMin"]),
                        float(w.attrib["yMin"]),
                        float(w.attrib["xMax"]),
                        float(w.attrib["yMax"]),
                        txt,
                    )
                )
        pages.append({"width": pw, "height": ph, "words": words})
    return pages


def find_markers_on_page(
    words: list[tuple[float, float, float, float, str]], is_first_page: bool
) -> dict[str, float | None]:
    """
    Locate key section heading y-coordinates (in PDF points) on a page:
      - question_yMin: yMin of the second 'Question' heading (below metadata table)
      - correct_answer_yMin: yMin of 'Correct Answer:' line
      - rationale_yMin: yMin of 'Rationale' heading
    """
    question_ymin: float | None = None
    correct_answer_ymin: float | None = None
    rationale_ymin: float | None = None

    if is_first_page:
        # First 'Question' is 'Question ID:' near top (yMin < 50); second is at xMin < 35, yMin > 75
        q_candidates = [
            w for w in words if w[4] == "Question" and w[0] < 35.0 and w[1] > 75.0
        ]
        if q_candidates:
            q_candidates.sort(key=lambda w: w[1])
            question_ymin = q_candidates[0][1]

    for i, w in enumerate(words):
        if (
            correct_answer_ymin is None
            and w[4] == "Correct"
            and w[0] < 35.0
            and i + 1 < len(words)
            and words[i + 1][4].startswith("Answer:")
        ):
            correct_answer_ymin = w[1]
        if rationale_ymin is None and w[4] == "Rationale" and w[0] < 35.0:
            rationale_ymin = w[1]

    return {
        "question_yMin": question_ymin,
        "correct_answer_yMin": correct_answer_ymin,
        "rationale_yMin": rationale_ymin,
    }


def render_pdf_pages_to_images(
    pdf_path: Path, page_start: int, page_end: int, tmp_dir: Path
) -> list[Image.Image]:
    """Render PDF pages [page_start, page_end] at 180 DPI via pdftoppm."""
    prefix = tmp_dir / "page"
    subprocess.run(
        [
            "pdftoppm",
            "-png",
            "-r",
            str(DPI),
            "-f",
            str(page_start),
            "-l",
            str(page_end),
            str(pdf_path),
            str(prefix),
        ],
        check=True,
        capture_output=True,
    )
    png_files = sorted(tmp_dir.glob("page-*.png"))
    if len(png_files) != (page_end - page_start + 1):
        raise RuntimeError(
            f"Expected {page_end - page_start + 1} PNGs, got {len(png_files)} for {pdf_path.name} p{page_start}-{page_end}"
        )
    return [Image.open(p).convert("RGB") for p in png_files]


def trim_white_margins(
    img: Image.Image, padding: int = PADDING_PX, vertical_only: bool = False
) -> Image.Image:
    """Trim outer pure/near-white margins cleanly and add uniform white padding."""
    bg = Image.new("RGB", img.size, (255, 255, 255))
    diff = ImageChops.difference(img, bg)
    # Threshold faint anti-aliasing noise
    diff_gray = diff.convert("L").point(lambda p: 255 if p > 8 else 0)
    bbox = diff_gray.getbbox()
    if not bbox:
        return img
    left, top, right, bottom = bbox
    if vertical_only:
        cropped = img.crop((0, top, img.width, bottom))
        out = Image.new(
            "RGB",
            (img.width, cropped.height + 2 * padding),
            (255, 255, 255),
        )
        out.paste(cropped, (0, padding))
        return out
    cropped = img.crop((left, top, right, bottom))
    out = Image.new(
        "RGB",
        (cropped.width + 2 * padding, cropped.height + 2 * padding),
        (255, 255, 255),
    )
    out.paste(cropped, (padding, padding))
    return out


def stitch_vertical(slices: list[Image.Image]) -> Image.Image:
    """Vertically stitch one or more RGB page slices on a white background."""
    if len(slices) == 1:
        return slices[0]
    max_w = max(im.width for im in slices)
    total_h = sum(im.height for im in slices)
    canvas = Image.new("RGB", (max_w, total_h), (255, 255, 255))
    y_off = 0
    for im in slices:
        canvas.paste(im, (0, y_off))
        y_off += im.height
    return canvas


def compute_crop_and_render(
    record: dict[str, Any], part: str, out_path: Path
) -> dict[str, Any]:
    """
    Crop and render `part` ('question' or 'rationale') of `record` to `out_path`.
    Returns bbox diagnostic metadata for anti-spoiler verification.
    """
    pdf_path = PAPERS_DIR / record["pdf_file"]
    p1 = int(record["page_start"])
    p2 = int(record["page_end"])

    bbox_pages = get_bbox_pages(pdf_path, p1, p2)
    markers = [
        find_markers_on_page(pg["words"], is_first_page=(idx == 0))
        for idx, pg in enumerate(bbox_pages)
    ]

    with tempfile.TemporaryDirectory() as tmp_str:
        page_imgs = render_pdf_pages_to_images(pdf_path, p1, p2, Path(tmp_str))
        slices: list[Image.Image] = []
        diag: dict[str, Any] = {
            "cb_qid": record["cb_qid"],
            "part": part,
            "pages": list(range(p1, p2 + 1)),
            "question_yMax_pt": None,
            "spoiler_yMin_pt": None,
            "spoiler_page": None,
        }

        if part == "question":
            for idx, (pg_meta, m, im) in enumerate(zip(bbox_pages, markers, page_imgs)):
                ph_pt = pg_meta["height"]
                scale_y = im.height / ph_pt

                if idx == 0:
                    start_pt = (
                        max(0.0, m["question_yMin"] - 2.0)
                        if m["question_yMin"] is not None
                        else 110.0
                    )
                else:
                    start_pt = 0.0

                stop_candidates = [
                    y
                    for y in (m["correct_answer_yMin"], m["rationale_yMin"])
                    if y is not None
                ]
                if stop_candidates:
                    spoiler_ymin = min(stop_candidates)
                    # Strictly above Correct Answer / Rationale line (zero spoiler leak)
                    above_words = [
                        w[3] for w in pg_meta["words"] if w[3] < spoiler_ymin - 0.5
                    ]
                    if above_words:
                        last_content_ymax = max(above_words)
                        end_pt = min(
                            spoiler_ymin - 3.0,
                            (last_content_ymax + spoiler_ymin) / 2.0,
                        )
                    else:
                        end_pt = spoiler_ymin - 4.0
                    end_pt = max(start_pt + 10.0, min(end_pt, spoiler_ymin - 2.0))

                    diag["question_yMax_pt"] = end_pt
                    diag["spoiler_yMin_pt"] = spoiler_ymin
                    diag["spoiler_page"] = p1 + idx

                    y0_px = max(0, int(start_pt * scale_y))
                    y1_px = min(im.height, int(end_pt * scale_y))
                    slices.append(im.crop((0, y0_px, im.width, y1_px)))
                    break
                else:
                    y0_px = max(0, int(start_pt * scale_y))
                    slices.append(im.crop((0, y0_px, im.width, im.height)))

        elif part == "rationale":
            started = False
            for idx, (pg_meta, m, im) in enumerate(zip(bbox_pages, markers, page_imgs)):
                ph_pt = pg_meta["height"]
                scale_y = im.height / ph_pt

                if not started:
                    start_candidates = [
                        y
                        for y in (m["correct_answer_yMin"], m["rationale_yMin"])
                        if y is not None
                    ]
                    if not start_candidates:
                        continue
                    start_pt = max(0.0, min(start_candidates) - 4.0)
                    started = True
                else:
                    start_pt = 0.0

                y0_px = max(0, int(start_pt * scale_y))
                slices.append(im.crop((0, y0_px, im.width, im.height)))

            if not slices:
                # Fallback if markers missing: render last page
                slices.append(page_imgs[-1])
        else:
            raise ValueError(f"Invalid --part '{part}': expected 'question' or 'rationale'")

        # Trim only top/bottom per slice so multi-page columns remain horizontally aligned,
        # then trim all 4 outer sides after stitching.
        trimmed_slices = [
            trim_white_margins(s, padding=8, vertical_only=True) for s in slices
        ]
        stitched = stitch_vertical(trimmed_slices)
        final_img = trim_white_margins(stitched, padding=PADDING_PX)

        out_path.parent.mkdir(parents=True, exist_ok=True)
        final_img.save(out_path, format="PNG")
        diag["width"] = final_img.width
        diag["height"] = final_img.height
        return diag


def run_self_test() -> None:
    """Render 6 diverse real CB questions and assert anti-spoiler cropping & image dimensions."""
    bank = json.loads(BANK_PATH.read_text(encoding="utf-8"))

    def pick(predicate: Any, label: str) -> dict[str, Any]:
        for q in bank:
            if predicate(q):
                return q
        raise RuntimeError(f"Self-test could not find sample for {label}")

    samples = [
        ("Math Algebra SPR", pick(lambda q: q["domain"] == "Algebra" and q["type"] == "spr", "Math Algebra SPR")),
        ("Math Algebra MCQ", pick(lambda q: q["domain"] == "Algebra" and q["type"] == "mcq", "Math Algebra MCQ")),
        ("Math Geometry", pick(lambda q: q["domain"] == "Geometry and Trigonometry", "Math Geometry")),
        ("R&W SEC", pick(lambda q: q["domain"] == "Standard English Conventions", "R&W SEC")),
        ("R&W Info&Ideas", pick(lambda q: q["domain"] == "Information and Ideas", "R&W Info&Ideas")),
        ("Multi-page", pick(lambda q: q["page_end"] > q["page_start"], "Multi-page")),
    ]

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        results = []
        for label, rec in samples:
            q_out = tmp / f"{rec['cb_qid']}_question.png"
            r_out = tmp / f"{rec['cb_qid']}_rationale.png"
            q_diag = compute_crop_and_render(rec, "question", q_out)
            r_diag = compute_crop_and_render(rec, "rationale", r_out)

            assert q_diag["width"] > 100 and q_diag["height"] > 50, (
                f"{label} question PNG too small: {q_diag}"
            )
            assert r_diag["width"] > 100 and r_diag["height"] > 50, (
                f"{label} rationale PNG too small: {r_diag}"
            )
            assert q_diag["spoiler_yMin_pt"] is not None, (
                f"{label} missing spoiler marker check: {q_diag}"
            )
            assert q_diag["question_yMax_pt"] < q_diag["spoiler_yMin_pt"], (
                f"SPOILER LEAK in {label}: {q_diag}"
            )
            results.append(
                {
                    "label": label,
                    "cb_qid": rec["cb_qid"],
                    "pages": q_diag["pages"],
                    "q_size": f"{q_diag['width']}x{q_diag['height']}",
                    "r_size": f"{r_diag['width']}x{r_diag['height']}",
                    "question_yMax_pt": round(q_diag["question_yMax_pt"], 2),
                    "spoiler_yMin_pt": round(q_diag["spoiler_yMin_pt"], 2),
                }
            )
        print(json.dumps({"self_test_passed": len(results), "samples": results}, indent=2))


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Render cropped official College Board SAT question/rationale PNGs."
    )
    parser.add_argument("--qid", help="College Board Question ID hex string")
    parser.add_argument(
        "--part", choices=["question", "rationale"], help="Part to render"
    )
    parser.add_argument("--out", type=Path, help="Output PNG file path")
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Render 6 representative questions and check anti-spoiler bbox invariants",
    )
    args = parser.parse_args()

    if args.self_test:
        run_self_test()
        return

    if not args.qid or not args.part or not args.out:
        parser.error("--qid, --part, and --out are required unless --self-test is passed.")

    index = load_bank_index()
    qid_clean = args.qid.removeprefix("CB-")
    if qid_clean not in index:
        raise KeyError(f"cb_qid '{args.qid}' not found in {BANK_PATH}")

    diag = compute_crop_and_render(index[qid_clean], args.part, args.out)
    print(json.dumps(diag))


if __name__ == "__main__":
    main()
