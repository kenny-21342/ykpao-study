"""Run with: python3 -m unittest pdf_extraction.bank.test_parts"""
import json
import unittest

from .parts import parts_for_question, segment
from .tag_parts import build_user_text, parse_response


class SegmentTests(unittest.TestCase):
    def test_letters_and_romans(self):
        body = "**(a)**\nx\n\n**(b)**\ny\n\n**(i)**\nz\n\n**(ii)**\nw [2]"
        self.assertEqual([p["label"] for p in segment(body)], ["a", "b(i)", "b(ii)"])

    def test_compound_marker_and_container(self):
        body = "**(a)**\nintro\n**(a)(i)**\nq [1]\n**(a)(ii)**\nq [2]\n**(b)**\nlast [3]"
        parts = segment(body)
        self.assertEqual([p["label"] for p in parts], ["a(i)", "a(ii)", "b"])
        self.assertEqual([p["marks"] for p in parts], [1, 2, 3])

    def test_i_after_h_is_a_letter(self):
        body = "**(g)**\na\n**(h)**\nb\n**(i)**\nc"
        self.assertEqual([p["label"] for p in segment(body)], ["g", "h", "i"])

    def test_no_markers_means_no_parts(self):
        self.assertEqual(segment("Just a stem with no parts."), [])


class PartsForQuestionTests(unittest.TestCase):
    def test_stored_parts_win_and_keep_marks(self):
        stored = json.dumps([{"label": "a", "marks": 2}, {"label": "b", "marks": 3}])
        got = parts_for_question(stored, "**(a)**\nx\n**(b)**\ny\n**(c)**\nz")
        self.assertEqual(got, [{"label": "a", "marks": 2}, {"label": "b", "marks": 3}])

    def test_falls_back_to_the_text_when_nothing_is_stored(self):
        got = parts_for_question("[]", "**(a)**\nx [1]\n**(b)**\ny [2]")
        self.assertEqual([p["label"] for p in got], ["a", "b"])

    def test_one_part_is_a_single_part_question(self):
        self.assertEqual(parts_for_question(json.dumps([{"label": "a", "marks": 3}]), "plain"), [])

    def test_bad_json_is_tolerated(self):
        self.assertEqual(parts_for_question("not json", "plain"), [])


class ParseResponseTests(unittest.TestCase):
    parts = [{"label": "a", "marks": 1}, {"label": "b", "marks": 3}]

    def test_only_licensed_labels_topics_and_difficulties_survive(self):
        content = {"parts": [
            {"label": "a", "topic": "mechanics", "difficulty": 9, "rationale": "r"},
            {"label": "z", "topic": "Mechanics", "difficulty": 2},
            {"label": "b", "topic": "Invented", "difficulty": "3"},
        ]}
        got = parse_response(content, self.parts, ["Mechanics"])
        self.assertEqual([g["label"] for g in got], ["a", "b"])
        self.assertEqual(got[0]["topic"], "Mechanics")   # case-insensitive match, canonical spelling
        self.assertEqual(got[0]["difficulty"], 5)         # clamped
        self.assertIsNone(got[1]["topic"])                # not on the list
        self.assertEqual(got[1]["marks"], 3)

    def test_prompt_carries_labels_and_marks(self):
        text = json.loads(build_user_text("stem", self.parts, ["T"], "Physics"))
        self.assertEqual(text["parts"], [{"label": "a", "marks": 1}, {"label": "b", "marks": 3}])



class TopicMatchingTests(unittest.TestCase):
    TOPICS = ["Depth study C: Russia, 1905\u201341", "Option B: Who was to blame for the Cold War?", "Retired syllabus content"]

    def topic(self, answer):
        out = parse_response({"parts": [{"label": "a", "topic": answer, "difficulty": 3}]}, [{"label": "a"}], self.TOPICS)
        return out[0]["topic"]

    def test_plain_hyphen_matches_en_dash(self):
        self.assertEqual(self.topic("Depth study C: Russia, 1905-41"), self.TOPICS[0])

    def test_topic_survives_control_bytes_in_the_dash(self):
        topics = ["Depth study C: Russia, 1905\u201341", "Depth study D: The United States, 1919\u201341"]
        for answer, want in [("Depth study C: Russia, 1905\x1b[34m\u201341", topics[0]),
                             ("Depth study D: The United States, 1919\x1f41", topics[1]),
                             ("Depth study D: The United States, 1919\x0e1\x0341", topics[1]),
                             ("Depth study D: The United States, 1919\x131", topics[1])]:
            parts = parse_response({"parts": [{"label": "whole", "topic": answer, "difficulty": 3}]},
                                   [{"label": "whole"}], topics)
            self.assertEqual(parts[0]["topic"], want)

    def test_dropped_prefix_matches_one_topic(self):
        self.assertEqual(self.topic("russia, 1905-41"), self.TOPICS[0])

    def test_unlisted_topic_stays_empty(self):
        self.assertIsNone(self.topic("Depth study E: China, 1930-1990"))


if __name__ == "__main__":
    unittest.main()
