"""Syllabus topic lists, keyed by the subject a run is narrowed to.

Stage 4 constrains the tagger to a supplied list and discards anything outside
it, so that a hallucinated topic can never reach the database
(`tag.py::_parse_tagging_response`). The list is a hard whitelist with no
fallback: supply nothing and *every* topic the model returns is dropped.

Nothing in the production path ever supplied one. `corpus_run.py` called
`run_corpus` without `subject_topics`, so the tagging pass ran on the whole
corpus, was billed for every question, and wrote zero topics -- which is
exactly what the store shows: 85,611 questions, 0 rows in
`bank_question_topics`. Downstream, the mock-exam Topics filter is hidden
because that table is empty.

So the list has to come from somewhere, and it has to be honest about what it
does not have. `topics_for` returns None rather than an empty list when a
subject is unknown, so the runner can tell "no topics configured" from "this
subject genuinely has none" and say so before spending anything.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import NamedTuple

_REGISTRY = Path(__file__).resolve().parent / "syllabus_topics.json"

_SEPARATORS = re.compile(r"[-_\s]+")


def _slug(text: str) -> str:
    return _SEPARATORS.sub("-", str(text).strip().lower()).strip("-")


def _load() -> dict[str, dict]:
    if not _REGISTRY.is_file():
        return {}
    try:
        raw = json.loads(_REGISTRY.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {}
    return {_slug(key): value for key, value in raw.items()}


def topics_for(subject: str | None) -> tuple[list[str], str] | None:
    """The syllabus topics and context for a subject, or None if unconfigured.

    `subject` is what `corpus_run --subject` accepts: a syllabus code (0625) or
    an IB subject slug (biology).
    """
    if not subject:
        return None
    entry = _load().get(_slug(subject))
    if not entry:
        return None
    topics = [str(topic) for topic in entry.get("topics", []) if str(topic).strip()]
    if not topics:
        return None
    return topics, str(entry.get("context") or subject)


class Syllabus(NamedTuple):
    topics: list[str]
    context: str
    #: "" for the subject's base list; otherwise names the era/level it was
    #: narrowed to, so a re-tag under a different list gets its own ledger key.
    variant: str
    #: First exam year of the guide the list came from, when known.
    first_exam_year: int | None = None


def syllabus_for(subject: str | None, year: int | None = None, level: str | None = None) -> Syllabus | None:
    """The topic list that applies to one paper: its syllabus era and level.

    A subject's syllabus changes (IB Physics was rewritten for first assessment
    in 2025: 2016-style "Mechanics" became "A.1 Kinematics" ...), and Standard
    level students do not study the Higher-level-only topics. Tagging a 2025 SL
    paper with the 2016 flat list, or an SL question with an HL-only topic, is
    wrong however confident the model is. `eras` (newest `from_year` that is not
    after `year`) and `hl_only` in the registry say which list applies.

    `level` is the subject row's: 'SL' drops the HL-only topics; 'HL' and the
    combined 'HLSL' keep every topic.
    """
    if not subject:
        return None
    entry = _load().get(_slug(subject))
    if not entry:
        return None
    variant = ""
    source = entry
    if year is not None:
        eras = sorted((e for e in entry.get("eras", []) if int(e.get("from_year", 9999)) <= year),
                      key=lambda e: int(e["from_year"]))
        if eras:
            source = eras[-1]
            variant = f"era{source['from_year']}"
    topics = [str(topic) for topic in source.get("topics", []) if str(topic).strip()]
    if not topics:
        return None
    if (level or "").upper() == "SL":
        hl_only = {str(topic) for topic in source.get("hl_only", [])}
        if hl_only:
            topics = [topic for topic in topics if topic not in hl_only]
            variant = f"{variant}-SL" if variant else "SL"
    return Syllabus(topics, str(source.get("context") or entry.get("context") or subject), variant)


#: The one topic every current-guide tag may also use: content an older
#: syllabus examined that the current guide no longer covers (Kenny, 28 Nov:
#: "tag all past questions against current guide, or if not possible, tag it
#: as 'Retired syllabus content'").
RETIRED_TOPIC = "Retired syllabus content"

#: Subjects whose syllabus was replaced by another code or slug: their past
#: questions are tagged against the successor's current guide.
SUCCESSOR = {
    "9608": "9618",  # CAIE AS & A Level Computer Science, replaced for 2021
    "history-route-1": "history",
    "history-route-2": "history",
    # One IB guide covers every Language A: literature (and every language and
    # literature) course; only the language of the texts differs.
    "chinese-a-literature": "english-a-literature",
    "chinese-a-language-and-literature": "english-a-language-and-literature",
    "mathematics": "mathematics-analysis-and-approaches",
    "further-mathematics": "mathematics-analysis-and-approaches",
    "mathematical-studies": "mathematics-applications-and-interpretation",
}

#: IB subjects withdrawn with no successor course: every question is retired.
RETIRED_SUBJECTS = {"itgs", "nature-of-science"}


def current_syllabus_for(subject: str | None, level: str | None = None, year: int | None = None) -> Syllabus | None:
    """The CURRENT official guide's topics for a subject, plus RETIRED_TOPIC.

    Every past question, whatever its year, is tagged against the guide sat
    today, so a filter or a weakness means the same thing across years. Only a
    list taken from a document (one with a `source`) qualifies: the newest such
    era, or the base list when it is the sourced one. Returns None when the
    subject has no sourced current list yet (it waits for its guide), and a
    RETIRED_TOPIC-only list for a withdrawn subject.
    """
    if not subject:
        return None
    slug = _slug(subject)
    if slug in RETIRED_SUBJECTS:
        return Syllabus([RETIRED_TOPIC], f"Withdrawn IB subject {subject}", "retired")
    registry = _load()
    entry = registry.get(_slug(SUCCESSOR.get(slug, slug)))
    if not entry:
        return None
    candidates = [e for e in entry.get("eras", []) if e.get("source")]
    candidates.sort(key=lambda e: int(e.get("from_year", 0)))
    source = candidates[-1] if candidates else (entry if entry.get("source") else None)
    if source is None:
        return None
    topics = [str(topic) for topic in source.get("topics", []) if str(topic).strip()]
    if not topics:
        return None
    variant = f"current{source['from_year']}" if source is not entry else "current"
    if (level or "").upper() == "SL":
        hl_only = {str(topic) for topic in source.get("hl_only", [])}
        if hl_only:
            topics = [topic for topic in topics if topic not in hl_only]
            variant += "-SL"
    context = str(source.get("context") or entry.get("context") or subject)
    first = _first_exam_year(source)
    # A paper sat under this very guide cannot contain content the guide dropped,
    # so "retired" is not offered for it (3 Dec: a 2025 IGCSE History question on
    # Vietnam came back retired). Older sittings keep the option.
    if year is not None and first is not None and int(year) >= first:
        return Syllabus(topics, context, variant + "+sat-under-guide", first)
    return Syllabus([*topics, RETIRED_TOPIC], context, variant, first)


def _first_exam_year(source: dict) -> int | None:
    """An era's from_year, or the first year of a CAIE "2024-2026-syllabus" URL."""
    if source.get("from_year"):
        return int(source["from_year"])
    match = re.search(r"(20\d\d)-20\d\d-syllabus", str(source.get("source") or ""))
    return int(match.group(1)) if match else None


def configured_subjects() -> list[str]:
    """Every subject the registry has a list for, for error messages."""
    return sorted(_load())
