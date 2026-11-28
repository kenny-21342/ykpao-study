"""Per-question marks for papers whose cover says every question is worth the same.

Essay papers print no "[25]" the mark reader can find next to each question --
IGCSE Literature 0475 Paper 1 came out with 0 marks on every question, so a
mock built from it totalled 0. Their covers say it instead:

    The total mark for this paper is 50.
    All questions are worth equal marks.
    Answer two questions in total: Section A: answer one ... Section B: answer one ...

so each question is worth total / answered = 25. This reads every question
paper cover in the store and writes [source_path, marks_per_question] to
backups/equal-marks.json for scripts/apply-equal-marks.mjs.

    .venv-bank/bin/python scripts/read_equal_marks.py
"""
from __future__ import annotations

import json
import re
import sqlite3
import sys
from pathlib import Path

import fitz

sys.path.insert(0, str(Path(__file__).resolve().parent))
from read_paper_rules import STORE, instruction_sentences, parse_rules  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "backups" / "equal-marks.json"
TOTAL = re.compile(r"total mark for this paper is\s*(\d+)", re.I)
EQUAL = re.compile(r"all questions are worth equal marks", re.I)


def answered(rules: list[dict] | None) -> int | None:
    """How many questions a candidate answers, or None if any rule is 'all'."""
    if not rules:
        return None
    oneEach = [r for r in rules if r.get("note") == "one-per-section" and r.get("section") is None]
    if oneEach:
        return oneEach[0]["answer"] if isinstance(oneEach[0]["answer"], int) else None
    counts = [r["answer"] for r in rules]
    if any(not isinstance(c, int) for c in counts):
        return None
    sectioned = [r["answer"] for r in rules if r.get("section")]
    return sum(sectioned) if sectioned else sum(counts)


def main() -> None:
    db = sqlite3.connect(STORE)
    paths = [row[0] for row in db.execute(
        "SELECT DISTINCT source_path FROM bank_papers WHERE doc_type = 'qp' AND source_path IS NOT NULL")]
    out, seen = [], 0
    for path in paths:
        if not Path(path).is_file():
            continue
        try:
            doc = fitz.open(path)
            cover = "\n".join(doc[i].get_text() for i in range(min(2, len(doc))))
        except Exception:  # noqa: BLE001
            continue
        if not EQUAL.search(cover):
            continue
        total = TOTAL.search(cover)
        n = answered(parse_rules(instruction_sentences(doc)))
        seen += 1
        if not total or not n or int(total.group(1)) % n:
            continue
        out.append([path, int(total.group(1)) // n])
    OUT.write_text(json.dumps(out))
    print(f"{seen} equal-marks covers; {len(out)} with a whole per-question mark -> {OUT}")
    by = {}
    for path, marks in out:
        key = (Path(path).name.split("_")[0], marks)
        by[key] = by.get(key, 0) + 1
    for (code, marks), n in sorted(by.items()):
        print(f"  {code}: {n} papers at {marks} marks a question")


if __name__ == "__main__":
    main()
