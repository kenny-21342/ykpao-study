"""
Read each question paper's own answer rules and section layout.

Mock exams used to copy a paper's *shape* (how many questions, of what marks)
from a median over every year we hold, and knew nothing of its *rules*: IB
Economics HL Paper 1 came out as three compulsory 25-mark essays, where the
real paper says "Answer one question" and is worth 25. The rules are printed on
every cover, per year, so this reads them -- the same official-source principle
as the topic lists (syllabus_topics.json):

    Cambridge, page 1:  INSTRUCTIONS ● Answer three questions in total, one from each section.
    IB, page 2:         Instructions to candidates ... Section A: answer all questions.
                                                       Section B: answer two questions.

It also finds the "Section A / Section B" headings inside each paper and works
out which section each extracted question sits in, by comparing the heading's
position with the question's first crop.

Outputs:
  ops/syllabus/paper-rules.json   per (subject, level, paper number): eras of
                                  consecutive years sharing one rule set
  backups/question-sections.json  [source_path, root_number, section] for
                                  scripts/apply-question-sections.mjs

Usage (PyMuPDF lives in .venv-bank):
    .venv-bank/bin/python scripts/read_paper_rules.py            # all papers
    .venv-bank/bin/python scripts/read_paper_rules.py economics  # one subject, printed
"""
from __future__ import annotations

import json
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path

import fitz  # PyMuPDF

ROOT = Path(__file__).resolve().parent.parent
STORE = ROOT / "pdf_extraction" / "bank" / "extract.db"
OUT = ROOT / "ops" / "syllabus" / "paper-rules.json"
SECTIONS_OUT = ROOT / "backups" / "question-sections.json"

NUMBERS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
NUM = r"(\d+|one|two|three|four|five|six|seven|eight|nine|ten)"

# A sentence that tells the candidate what to answer, not one that merely uses the word.
RULE_START = re.compile(r"^(?:section\s+[a-d]\b(?:\s*\([^)]*\))?\s*[:\-–—]?\s*)?answer\s+(?!sheet|booklet|paper|box|space|grid|line|in\b)", re.I)

# A bare heading line: "SECTION A", "Section B", "Section A: Short answer", "SECTION B (continued)" is skipped.
HEADING = re.compile(r"^\s*section\s+([a-d])\b\s*(?:[:\-–—]\s*(.{0,60}))?$", re.I)


def instruction_sentences(doc: fitz.Document) -> list[str]:
    """The cover's instructions, as sentences that tell the candidate what to answer."""
    # Up to four pages: IB papers from 2024 open with one or more copyright
    # pages, which pushed the cover (and its instructions) past page two.
    text = ""
    for page in range(min(4, len(doc))):
        text += "\n" + doc[page].get_text()
    # Some IB covers carry a stray control character ("Section A: \x07answer"),
    # which stops "answer" being read as the start of a rule.
    flat = re.sub(r"\s+", " ", re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text))
    start = None
    for marker in ("Instructions to candidates", "INSTRUCTIONS", "READ THESE INSTRUCTIONS FIRST"):
        i = flat.find(marker)
        if i >= 0:
            start = i + len(marker)
            break
    if start is None:
        return []
    end = len(flat)
    for marker in ("INFORMATION", "maximum mark for", "The total mark", "At the end of the examination", "©"):
        j = flat.find(marker, start)
        if 0 <= j < end:
            end = j
    block = flat[start:end]
    # Bullets: "●" on Cambridge covers, a lone "y" glyph on IB ones -- only as a
    # standalone token, or "Answer any" would split into "Answer an" + "y".
    parts = re.split(r"(?:^|\s)[●•y](?=\s)|(?<=\.)\s+|(?<=:)\s+(?=Section\b)", block)
    out = []
    for part in parts:
        part = re.sub(r"^[^A-Za-z]+", "", part).strip(" .●•")
        if RULE_START.match(part) and len(part) < 200:
            out.append(part + ".")
    return out


def parse_rules(sentences: list[str]) -> list[dict] | None:
    """Rule sentences -> [{section, answer, note}], or None when one is not understood."""
    rules: list[dict] = []
    summary = None  # "Answer four questions in total:" -- a restatement when sections follow
    for s in sentences:
        low = re.sub(r"\s+", " ", s.lower()).strip(" .")
        m = re.match(r"^(?:section\s+([a-d])\b(?:\s*\([^)]*\))?\s*[:\-–—]?\s*)?answer\s+(.*)$", low)
        if not m:
            return None
        section = (m.group(1) or "").upper() or None
        body = m.group(2).strip(" .:")
        trailing = re.search(r"(?:in|from)\s+(?:this\s+)?section\s+([a-d])\b", body)
        if trailing and not section:
            section = trailing.group(1).upper()
        if re.match(r"^(?:this question|all|both|every)\b(?:\s+(?:the|of the))?\s*(?:questions?|parts?)?\b", body) or re.match(r"^question\s+\d+\b", body):
            rules.append({"section": section, "answer": "all", "note": None})
            continue
        n = re.match(rf"^(?:any\s+)?{NUM}\s+(?:questions?|essays?)?\b\s*(.*)$", body)
        if not n:
            return None
        count = NUMBERS.get(n.group(1)) or int(n.group(1))
        tail = n.group(2).strip(" ,.:")
        tail = re.sub(r"^(?:from|in)\s+(?:this\s+)?section\s+[a-d]\b", "", tail).strip(" ,.:")
        tail = re.sub(r"^in total\b", "", tail).strip(" ,.:") if tail.startswith("in total") else tail
        if low.rstrip(" .:").endswith("in total") or (s.rstrip().endswith(":") and not section):
            summary = count
            continue
        note = None
        if tail:
            if re.search(r"one (?:question )?from each section", tail):
                note = "one-per-section"
            elif re.search(r"different topic", tail):
                note = "different-topics"
            elif re.match(r"^either\b", tail):
                note = None
            else:
                note = tail[:120]
        rules.append({"section": section, "answer": count, "note": note})
    # "Answer three questions." before per-section rules is a restatement of their sum.
    if any(rule["section"] for rule in rules):
        rules = [rule for rule in rules if rule["section"] or rule["note"] or rule["answer"] == "all"]
    if not rules and summary:
        rules.append({"section": None, "answer": summary, "note": None})
    return rules or None


def headings(doc: fitz.Document) -> list[tuple[int, float, str]]:
    """(page number from 1, y of the heading, letter) for every bare Section heading after the cover."""
    found = []
    for pno in range(1, len(doc)):
        for block in doc[pno].get_text("dict")["blocks"]:
            for line in block.get("lines", []):
                text = "".join(span["text"] for span in line["spans"]).strip()
                m = HEADING.match(text)
                if m and "answer" not in text.lower() and "continued" not in text.lower():
                    found.append((pno + 1, line["bbox"][1], m.group(1).upper()))
    # Keep the first heading of each letter, in order of appearance.
    seen, out = set(), []
    for h in sorted(found):
        if h[2] not in seen:
            seen.add(h[2])
            out.append(h)
    return out


def main() -> None:
    only = next((a for a in sys.argv[1:] if not a.startswith("--")), None)
    con = sqlite3.connect(f"file:{STORE}?mode=ro", uri=True)
    papers = con.execute(
        """SELECT p.id, s.code, s.level, p.year, p.paper_number, p.source_path
             FROM bank_papers p JOIN bank_subjects s ON s.id = p.subject_id
            WHERE p.doc_type = 'qp' AND p.paper_number > 0 """ + ("AND s.code = ?" if only else "")
        + " ORDER BY s.code, p.year", (only,) if only else (),
    ).fetchall()
    starts = defaultdict(dict)  # paper_id -> root -> (page, y)
    for qid_paper, root, page, bbox in con.execute(
        """SELECT q.paper_id, q.root_number, st.page, a.bbox
             FROM bank_questions q
             JOIN bank_question_strips st ON st.question_id = q.id AND st.ordering = 0
             JOIN bank_assets a ON a.id = st.asset_id"""):
        try:
            y = json.loads(bbox)[1] if bbox else 0.0
        except ValueError:
            y = 0.0
        starts[qid_paper][root] = (page, y)

    per_year: dict[tuple, list] = defaultdict(list)
    sections_out = []
    unparsed = Counter()
    # Reading every page for headings takes ~15 minutes; the raw reading is kept
    # so a change to the rule parser can be re-run without it (--reuse).
    cache_path = ROOT / "backups" / "paper-covers-raw.json"
    cache = json.loads(cache_path.read_text()) if "--reuse" in sys.argv and cache_path.exists() else {}
    fresh = {}
    for pid, code, level, year, pn, path in papers:
        if path in cache:
            sentences, heads = cache[path]
            heads = [tuple(h) for h in heads]
            if not sentences and Path(path).is_file():
                # An empty reading may predate a fix to the cover reader; it is
                # cheap to retry, unlike the page-by-page heading scan.
                with fitz.open(path) as doc:
                    sentences = instruction_sentences(doc)
        else:
            try:
                doc = fitz.open(path)
            except Exception:
                continue
            sentences = instruction_sentences(doc)
            heads = headings(doc)
            doc.close()
        fresh[path] = [sentences, heads]
        rules = parse_rules(sentences)
        if rules is None and sentences:
            unparsed[" | ".join(sentences)] += 1
        # Crop boxes are in PDF points, like the headings. A crop starts a little
        # above its first line, so it may begin just above the heading it sits under.
        slack = 20
        if heads:
            for root, (page, y) in starts.get(pid, {}).items():
                section = None
                for hp, hy, letter in heads:
                    if (page, y) >= (hp, hy - slack):
                        section = letter
                sections_out.append([path, root, section])
        per_year[(code, level, pn, year)].append({"rules": rules, "sentences": sentences, "sections": [h[2] for h in heads]})
    if not only:
        cache_path.write_text(json.dumps(fresh))

    # One signature per (subject, level, paper, year): the commonest across time zones and variants.
    eras: dict = defaultdict(lambda: defaultdict(dict))
    grouped: dict[tuple, list] = defaultdict(list)
    for (code, level, pn, year), items in per_year.items():
        # The signature is what a paper asks for -- sections and counts -- not the
        # wording: "each chosen from a different topic" said two ways is one rule.
        sig_of = lambda rules: json.dumps([[r["section"], r["answer"]] for r in rules], sort_keys=True)
        sigs = Counter(sig_of(i["rules"]) for i in items if i["rules"])
        if not sigs:
            continue
        sig, n = sigs.most_common(1)[0]
        example = next(i for i in items if i["rules"] and sig_of(i["rules"]) == sig)
        letters = Counter(tuple(i["sections"]) for i in items).most_common(1)[0][0]
        grouped[(code, level, pn)].append((year, sig, n, example["sentences"], list(letters), example["rules"]))
    for (code, level, pn), years in grouped.items():
        years.sort()
        runs: list[dict] = []
        for year, sig, n, sentences, letters, rules in years:
            if runs and runs[-1]["_sig"] == sig:
                # Keep the latest year's wording: it is what the paper says now.
                runs[-1].update({"toYear": year, "instructions": sentences, "rules": rules, "sectionHeadings": letters})
                runs[-1]["papers"] += n
            else:
                runs.append({"_sig": sig, "fromYear": year, "toYear": year, "papers": n,
                             "rules": rules, "instructions": sentences, "sectionHeadings": letters})
        for run in runs:
            run.pop("_sig")
        eras[code][level][str(pn)] = runs

    if only:
        print(json.dumps(eras, indent=1))
        print("unparsed:", unparsed.most_common(15))
        return
    OUT.write_text(json.dumps(eras, indent=1, sort_keys=True) + "\n")
    SECTIONS_OUT.write_text(json.dumps(sections_out))
    print(f"{len(papers)} papers; {sum(len(v) for c in eras.values() for v in c.values())} (subject, level) groups; "
          f"{len(sections_out)} question sections ({sum(1 for s in sections_out if s[2])} placed)")
    print("most common unparsed instruction sets:")
    for text, n in unparsed.most_common(25):
        print(f"  {n:4}  {text[:200]}")


if __name__ == "__main__":
    main()
