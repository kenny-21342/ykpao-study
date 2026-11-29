"""Marks for the IB questions still at 0 after read_ib_essay_marks.py.

Two gaps that script left:

1. Since 2021 every IB paper opens with a licence page, so "the cover" is page
   2, not page 1. Philosophy Paper 1 and Language A Paper 1 state their marks
   there and were never read.
2. Structured papers (Geography 1/2, History 1, ESS 1, ...) print "[n]" beside
   every part, but these questions were stored as an image with no text, so
   nothing summed the brackets.

Rules, per paper:

* cover -- on the page that says "Instructions to candidates": the paper's
  maximum M and how many essays are written, n ("answer one question" per
  section, "answer two questions", "on one passage/text"). Each question is
  worth M / n when that is a whole number and the cover has no "answer all"
  (that is a structured paper). Philosophy P1: 50 / 2 = 25 (SL), 75 / 3 = 25
  (old HL). Language A P1: 20 / 1 = 20.
* printed -- otherwise, the paper's own text is cut at its question numbers,
  found in order ("1.", then "2." after it, ...), and the "[n]" in each slice
  summed. An "Either N. (a) ... Or N. (b) ..." choice counts its larger
  alternative, not both. Kept when 1..40.

Each rule is checked against the questions on the same papers that already
have marks; the agreement is printed so a wrong rule shows before it is
applied.

    node --env-file=.env (export) -> tmp/zero-ib.json, tmp/zero-papers-all.json
    .venv-bank/bin/python scripts/read_ib_printed_marks.py
    node --env-file=.env scripts/apply-question-marks.mjs backups/ib-printed-marks.json [--apply]

Each entry is {id, marks, was}: the applier changes a question only while its\nmarks are still `was` (0 meaning 0 or missing).
"""
from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
ZERO = ROOT / "tmp" / "zero-ib.json"
ALL = ROOT / "tmp" / "zero-papers-all.json"
OUT = ROOT / "backups" / "ib-printed-marks.json"

BRACKET = re.compile(r"\[\s*(\d{1,2}(?:\s*\+\s*\d{1,2})*)\s*\]")  # [6], and [3+3] for two parts
MAXIMUM = re.compile(r"maximum mark for this (?:examination )?paper is\s*\[\s*(\d+)\s*marks?\s*\]", re.I)
WORDS = {"one": 1, "two": 2, "three": 3}
ESSAYS = re.compile(r"\banswer (one|two|three) (?:essay )?questions?\b", re.I)
ONE_TEXT = re.compile(r"\bon one (?:passage|text|of the)\b|\bon one\b.*?\bonly\b|\banalysis of one\b"
                      r"|\bwrite one (?:comparative )?(?:textual )?(?:analysis|commentary|essay)\b", re.I)
EACH_OF_TWO = re.compile(r"\beach of the two (?:passages|texts)\b", re.I)
# Language A since 2021: "Write a guided analysis of text 1. Write a guided analysis of text 2."
GUIDED = re.compile(r"\bwrite an? guided (?:literary )?analysis of text \d", re.I)
STRUCTURED = re.compile(r"\banswer all\b|\banswer the questions in\b|\banswer the question\b", re.I)
NOT_QUESTIONS = re.compile(r"resource_booklet|text_booklet|source_booklet|case_study", re.I)
MAX_MARKS = 40


def pages(path: str) -> list[str] | None:
    try:
        doc = pymupdf.open(path)
    except Exception:
        return None
    with doc:
        return [re.sub(r"\s+", " ", page.get_text()) for page in doc]


def cover_index(texts: list[str]) -> int | None:
    return next((i for i, t in enumerate(texts[:4]) if re.search(r"Instructions to (?:candidates|students)", t)), None)


def cover_rule(cover: str) -> int | None:
    cover = re.split(r"Instructions destinées", cover)[0]  # English only; the French repeats it
    maximum = MAXIMUM.search(cover)
    if not maximum or STRUCTURED.search(cover):
        return None
    essays = sum(WORDS[m.lower()] for m in ESSAYS.findall(cover))
    if not essays:
        essays = len(GUIDED.findall(cover))
    if not essays and EACH_OF_TWO.search(cover):
        essays = 2
    if not essays and ONE_TEXT.search(cover):
        essays = 1
    total = int(maximum.group(1))
    if essays and total % essays == 0:
        return total // essays
    return None


def printed_rule(texts: list[str], start_page: int, roots: list[int]) -> dict[int, int]:
    body = " ".join(texts[start_page:])
    starts: list[tuple[int, int]] = []
    pos = 0
    for n in roots:
        m = re.compile(rf"(?<![\d.\w]){n}\.\s").search(body, pos)
        if not m:
            break
        starts.append((n, m.start()))
        pos = m.end()
    out: dict[int, int] = {}
    for i, (n, at) in enumerate(starts):
        end = starts[i + 1][1] if i + 1 < len(starts) else len(body)
        piece = body[at:end]
        alternatives = re.split(rf"\bOr\s+{n}\.\s", piece) if "Either" in piece else [piece]
        total = max(sum(int(n) for v in BRACKET.findall(a) for n in v.split("+")) for a in alternatives)
        if 1 <= total <= MAX_MARKS:
            out[n] = total
    return out


def main() -> None:
    zero = json.loads(ZERO.read_text())
    every = json.loads(ALL.read_text())
    by_paper: dict[int, list[dict]] = defaultdict(list)
    for q in every:
        by_paper[q["pid"]].append(q)
    paper_of = {z["pid"]: z for z in zero}
    zero_ids = {z["id"] for z in zero}

    out, why, check = [], Counter(), Counter()
    skipped_not_questions = 0
    for pid, row in paper_of.items():
        questions = by_paper[pid]
        targets = [q for q in questions if q["id"] in zero_ids]
        if NOT_QUESTIONS.search(row["sourcePath"]):
            skipped_not_questions += len(targets)
            why["source/resource booklet"] += len(targets)
            continue
        texts = pages(row["sourcePath"])
        if texts is None:
            why["unreadable"] += len(targets)
            continue
        ci = cover_index(texts)
        each = cover_rule(texts[ci]) if ci is not None else None
        if each:
            marks = {q["rootNumber"]: each for q in questions}
            rule = "cover"
        else:
            roots = sorted({q["rootNumber"] for q in questions})
            marks = printed_rule(texts, (ci or 0) + 1, roots)
            rule = "printed"
        for q in questions:
            if q["id"] in zero_ids:
                continue
            if q["totalMarks"] and q["rootNumber"] in marks:
                ok = marks[q["rootNumber"]] == q["totalMarks"]
                check[(rule, ok)] += 1
                # A cover that says every question is worth N outranks a stored
                # value: the 50s and 75s were the whole paper's total, the 3s a
                # stray bracket inside a passage.
                if rule == "cover" and not ok:
                    out.append({"id": q["id"], "marks": each, "was": q["totalMarks"], "rule": "cover-correct"})
        for q in targets:
            if q["rootNumber"] in marks:
                out.append({"id": q["id"], "marks": marks[q["rootNumber"]], "was": 0, "rule": rule})
                why[rule] += 1
            else:
                why[f"{rule}: no mark found"] += 1
    OUT.write_text(json.dumps(out))
    print(f"{len(zero)} zero-mark questions: {dict(why)}")
    print("agreement with questions that already have marks:",
          {f"{r} {'agree' if ok else 'DIFFER'}": n for (r, ok), n in sorted(check.items())})
    print(f"{len(out)} get a mark -> {OUT}; {skipped_not_questions} are source/resource texts, not questions")


if __name__ == "__main__":
    main()
