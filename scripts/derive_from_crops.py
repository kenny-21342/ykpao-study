"""Sections and missing marks for production's questions, read off the real PDF.

    node --env-file=.env scripts/export-prod-crops.mjs backups/prod-crops.json
    .venv-bank/bin/python scripts/derive_from_crops.py backups/prod-crops.json
    node --env-file=.env scripts/apply-crop-derived.mjs [--apply]

Both values come from production's own crops (see export-prod-crops.mjs for
why the local store's are not trusted for this):

* section -- the last "Section X" heading at or before the question's first
  crop, with the headings read_paper_rules.py cached in
  backups/paper-covers-raw.json and the same 20 pt slack.
* marks -- only for a question whose totalMarks is 0 or missing: the "[n]"
  allocations printed inside its crops, summed. Kept only when 1..40 (a larger
  sum means a crop swallowed a neighbour). A question whose transcription went
  wrong keeps its printed marks this way, since the PDF is read, not the text.

Writes backups/crop-derived.json: [{id, section, marks}] where either differs.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import fitz

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "backups" / "paper-covers-raw.json"
OUT = ROOT / "backups" / "crop-derived.json"
BRACKET = re.compile(r"\[\s*(\d{1,2})\s*\]")
SLACK = 20
MAX_MARKS = 40


def main() -> None:
    rows = json.loads(Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "backups" / "prod-crops.json").read_text())
    raw = json.loads(RAW.read_text())
    out = []
    moved = marked = 0
    docs: dict[str, fitz.Document | None] = {}
    for row in rows:
        strips = [(int(page), json.loads(bbox) if isinstance(bbox, str) else bbox) for page, bbox in row["strips"] if bbox]
        if not strips:
            continue
        change: dict = {}
        heads = (raw.get(row["path"]) or [None, []])[1]
        if heads:
            page, box = strips[0]
            start = (page, box[1])
            section = None
            for hp, hy, letter in heads:
                if start >= (hp, hy - SLACK):
                    section = letter
            if section != row["section"]:
                change["section"] = section
                moved += 1
        if not row["marks"]:
            path = row["path"]
            if path not in docs:
                docs[path] = fitz.open(path) if Path(path).is_file() else None
            doc = docs[path]
            if doc is not None:
                total = 0
                for page, box in strips:
                    if 1 <= page <= len(doc):
                        total += sum(int(v) for v in BRACKET.findall(doc[page - 1].get_text(clip=fitz.Rect(*box))))
                if 0 < total <= MAX_MARKS:
                    change["marks"] = total
                    marked += 1
        if change:
            out.append({"id": row["id"], **change})
        if len(docs) > 64:
            for doc in docs.values():
                if doc is not None:
                    doc.close()
            docs.clear()
    OUT.write_text(json.dumps(out))
    print(f"{len(rows)} questions: {moved} change section, {marked} gain marks -> {OUT}")


if __name__ == "__main__":
    main()
