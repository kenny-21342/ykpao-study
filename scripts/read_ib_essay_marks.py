"""Per-question marks for IB papers whose cover states them, not the questions.

IB essay papers print no "[15]" beside a question: History Paper 2/3,
Psychology Paper 2, Philosophy Paper 1 and Language A Paper 2 came out with 0
marks on every question, so a mock built from them totalled 0. The cover says
it instead, in one of two ways:

    Each question is worth [15 marks].                 (History, Psychology)
    Each question in this section is worth [25 marks]. (Philosophy, per section)
    Answer one essay question only.
    The maximum mark for this examination paper is [25 marks].   (Language A)

Rule 1: every "each question ... is worth [N marks]" on the cover agrees ->
N. (Philosophy states it once per section; it is used only when every section
says the same N.) Rule 2: no such sentence, the cover says to answer one
question, has no sections and no "answer all", and states a maximum -> that
maximum. Anything else is left alone:
a structured paper's marks belong beside its questions, not on the cover.

    node --env-file=.env (export) -> backups/ib-zero-mark-papers.json
    .venv-bank/bin/python scripts/read_ib_essay_marks.py
    node --env-file=.env scripts/apply-equal-marks.mjs backups/ib-essay-marks.json [--apply]
"""
from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "backups" / "ib-zero-mark-papers.json"
OUT = ROOT / "backups" / "ib-essay-marks.json"
EACH = re.compile(r"each question(?: in this (?:section|part))? is worth\s*\[\s*(\d+)\s*marks?\s*\]", re.I)
MAXIMUM = re.compile(r"maximum mark for this (?:examination )?paper is\s*\[\s*(\d+)\s*marks?\s*\]", re.I)
ONE = re.compile(r"\banswer (?:one|1) (?:essay )?question\b", re.I)
# "Answer one question" inside a sectioned paper is Section B's instruction on a
# structured paper (Biology/Economics/Business Paper 2, Psychology Paper 1):
# its maximum is the whole paper's, not one question's.
STRUCTURED = re.compile(r"\bsection\b|\banswer all\b", re.I)
COVER_PAGES = 2


def cover_marks(path: str) -> tuple[int | None, str]:
    try:
        doc = pymupdf.open(path)
    except Exception:
        return None, "unreadable"
    with doc:
        text = re.sub(r"\s+", " ", " ".join(doc[i].get_text() for i in range(min(COVER_PAGES, len(doc)))))
    each = {int(v) for v in EACH.findall(text)}
    if len(each) == 1:
        return each.pop(), "each"
    if len(each) > 1:
        return None, "sections differ"
    maximum = MAXIMUM.search(text)
    if maximum and ONE.search(text) and not STRUCTURED.search(text):
        return int(maximum.group(1)), "answer-one"
    return None, "no rule"


def main() -> None:
    papers = json.loads(SRC.read_text())
    out, why, questions = [], Counter(), 0
    for row in papers:
        marks, reason = cover_marks(row["path"])
        why[reason] += 1
        if marks and 1 <= marks <= 60:
            out.append([row["path"], marks])
            questions += row["n"]
    OUT.write_text(json.dumps(out))
    print(f"{len(papers)} papers: {dict(why)}; {len(out)} papers / {questions} questions get a mark -> {OUT}")


if __name__ == "__main__":
    main()
