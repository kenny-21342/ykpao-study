"""Cambridge's published grade thresholds for the CAIE syllabuses in the bank.

    .venv-bank/bin/python scripts/fetch_caie_grade_thresholds.py            # fetch + parse
    .venv-bank/bin/python scripts/fetch_caie_grade_thresholds.py --offline  # parse the cache only

Cambridge publishes a threshold table per syllabus per series (March, June,
November) on its "grade threshold tables" pages, as plain PDFs: no login, and
unlike ibo.org they download with an ordinary HTTP client. Each table has
per-component thresholds and, at the end, the overall thresholds for every
combination of components a candidate can sit ("options"), out of a weighted
maximum (200 for IGCSE, 250 for A Level Mathematics, ...).

A generated mock is not a real component, and `gradeFromBoundaries` compares
proportionally (marks/totalMarks against minMark/totalMarks), so the overall
option is what a mock percentage is matched against -- the same reasoning the
IB loader uses for FINAL (scripts/parse_ib_grade_boundaries.py). Only options
that award A* are taken: the IGCSE extended tier and the full A Level (core and
AS-only options cap lower and would read a strong mock as a C).

Options differ by variant (time zone). As in the IB loader, one real option is
CHOSEN rather than averaged -- an average is a threshold Cambridge never
issued: the option whose grade-C fraction is the median among the A* options
with the most common maximum. Rows are written with paperNumber NULL (whole
subject) and source 'published'.

Output: backups/caie-grade-thresholds.csv in the admin upload format, applied
with scripts/apply-grade-boundaries.mjs (verify -> --trial -> --apply).
"""
from __future__ import annotations

import argparse
import csv
import re
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tmp" / "caie-gt"
OUT = ROOT / "backups" / "caie-grade-thresholds.csv"
SITE = "https://www.cambridgeinternational.org"
INDEXES = {
    "igcse": "/programmes-and-qualifications/cambridge-upper-secondary/cambridge-igcse/grade-threshold-tables/",
    "a-level": "/programmes-and-qualifications/cambridge-advanced/cambridge-international-as-and-a-levels/grade-threshold-tables/",
}
# The CAIE syllabuses in the bank (bank_subjects, board CAIE) and their level.
CODES = {
    "0400": "igcse", "0410": "igcse", "0411": "igcse", "0413": "igcse", "0450": "igcse", "0455": "igcse",
    "0460": "igcse", "0470": "igcse", "0475": "igcse", "0478": "igcse", "0500": "igcse", "0509": "igcse",
    "0606": "igcse", "0607": "igcse", "0610": "igcse", "0620": "igcse", "0625": "igcse",
    "9231": "a-level", "9608": "a-level", "9618": "a-level", "9702": "a-level", "9708": "a-level", "9709": "a-level",
}
SESSIONS = {"march": "March", "june": "June", "november": "November"}
GRADES = ["A*", "A", "B", "C", "D", "E"]
UA = {"User-Agent": "Mozilla/5.0 (study-site grade-threshold fetch)"}


def get(url: str) -> bytes:
    # curl, not urllib: a python.org build has no CA bundle until its
    # "Install Certificates" step is run, and fails every HTTPS fetch.
    for attempt in range(4):
        done = subprocess.run(["curl", "-sSLf", "--max-time", "60", "-A", UA["User-Agent"], url], capture_output=True)
        if done.returncode == 0:
            return done.stdout
        time.sleep(2 + attempt * 3)  # a dropped connection (exit 56) is usually transient
    raise RuntimeError(f"curl failed ({done.returncode}) for {url}")


def fetch() -> None:
    CACHE.mkdir(parents=True, exist_ok=True)
    for level, index in INDEXES.items():
        html = get(SITE + index).decode("utf-8", "replace")
        series = sorted(set(re.findall(re.escape(index) + r"((?:march|june|november)-20\d\d)", html)))
        print(f"{level}: {len(series)} series {series[0]}..{series[-1]}")
        for name in series:
            try:
                page = get(f"{SITE}{index}{name}/").decode("utf-8", "replace")
            except RuntimeError as error:
                print(f"  skipped {level} {name}: {error}")
                continue
            for href in sorted(set(re.findall(r'href="(/Images/[^"]+\.pdf)"', page))):
                code = next((c for c in re.findall(r"-(\d{4})-", href) if c in CODES), None)
                if not code:
                    continue
                target = CACHE / f"{code}-{name}.pdf"
                if target.exists():
                    continue
                target.write_bytes(get(SITE + href))
                time.sleep(0.3)  # polite


def parse(path: Path) -> tuple[int, list[dict]] | None:
    """(maximum, chosen option's thresholds) for one table, or None."""
    with pymupdf.open(path) as doc:
        text = re.sub(r"\s+", " ", " ".join(page.get_text() for page in doc))
    # Two layouts. To 2025: "AX 250 11, 31, 41, 51 224 198 171 133 95 57"
    # (option name, maximum, components, grades; names may be "X" or
    # "AR (A1)"; IGCSE adds F G after E). From 2026: "21, 41, 51 200 162 137 ..."
    # (components, maximum, grades -- no option name). Grade cells may be "–".
    grades = r"((?:(?:\d{1,3}|–) ){5,7}(?:\d{1,3}|–))"
    old_layout = re.compile(r"\b([A-Z][A-Z0-9]?(?: \([A-Z0-9]+\))?) (\d{2,3}) ((?:\d{2}, )*\d{2}) " + grades)
    new_layout = re.compile(r"((?:\d{2}, )+\d{2}) (\d{2,3}) " + grades)
    # Both are tried: a 2026 table's header ("... F G 11, 31, 51 200 ...")
    # looks enough like an old row to match it, and only validation below
    # tells the real rows from that.
    found = [(m.group(1), int(m.group(2)), m.group(4)) for m in old_layout.finditer(text)]
    found += [(m.group(1), int(m.group(2)), m.group(3)) for m in new_layout.finditer(text)]
    options = []
    for name, maximum, cells in found:
        marks = cells.split(" ")[:6]
        if "–" in marks:
            continue  # no A*: a core / AS-only option
        values = [int(v) for v in marks]
        if values != sorted(values, reverse=True) or values[0] > maximum:
            continue  # not a threshold row (a stray match)
        options.append((name, maximum, values))
    if not options:
        return None
    modal = Counter(o[1] for o in options).most_common(1)[0][0]
    pool = sorted((o for o in options if o[1] == modal), key=lambda o: o[2][3])  # by grade C
    name, maximum, values = pool[(len(pool) - 1) // 2]
    return maximum, [{"grade": g, "minMark": v, "option": name} for g, v in zip(GRADES, values)]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--offline", action="store_true", help="parse the cache without fetching")
    args = parser.parse_args()
    if not args.offline:
        fetch()
    rows, failed, per_code = [], [], Counter()
    for path in sorted(CACHE.glob("*-*-20*.pdf")):
        m = re.match(r"(\d{4})-(march|june|november)-(20\d\d)\.pdf$", path.name)
        if not m or m.group(1) not in CODES:
            continue
        code, session, year = m.group(1), SESSIONS[m.group(2)], int(m.group(3))
        found = parse(path)
        if not found:
            failed.append(path.name)
            continue
        maximum, thresholds = found
        per_code[code] += 1
        for t in thresholds:
            rows.append({"board": "CAIE", "subjectCode": code, "level": CODES[code], "year": year, "session": session,
                         "paperNumber": "", "grade": t["grade"], "minMark": t["minMark"], "totalMarks": maximum})
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["board", "subjectCode", "level", "year", "session", "paperNumber",
                                                    "grade", "minMark", "totalMarks"])
        writer.writeheader()
        writer.writerows(rows)
    print(f"{len(rows)} rows from {sum(per_code.values())} tables -> {OUT}")
    for code in sorted(CODES):
        print(f"  {code} {CODES[code]:<8} {per_code[code]:>2} series")
    if failed:
        print(f"{len(failed)} tables had no A* option (check by hand): {', '.join(failed)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
