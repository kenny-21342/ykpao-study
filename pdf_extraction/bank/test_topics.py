"""Era- and level-aware syllabus topic lists."""
import unittest

from .topics import RETIRED_TOPIC, current_syllabus_for, syllabus_for, topics_for


class SyllabusFor(unittest.TestCase):
    def test_physics_before_2025_uses_the_2016_list(self):
        found = syllabus_for("physics", 2023, "HL")
        self.assertEqual(found.variant, "")
        self.assertIn("Mechanics", found.topics)
        self.assertNotIn("A.1 Kinematics", found.topics)

    def test_physics_from_2025_uses_the_new_themes(self):
        found = syllabus_for("physics", 2025, "HL")
        self.assertEqual(found.variant, "era2025")
        self.assertEqual(len(found.topics), 24)
        self.assertIn("A.4 Rigid body mechanics", found.topics)
        self.assertNotIn("Mechanics", found.topics)

    def test_sl_never_gets_hl_only_topics(self):
        old = syllabus_for("physics", 2019, "SL")
        self.assertNotIn("Wave phenomena", old.topics)
        self.assertNotIn("Fields", old.topics)
        self.assertIn("Waves", old.topics)
        new = syllabus_for("physics", 2025, "SL")
        for hl_only in ("A.4 Rigid body mechanics", "A.5 Galilean and special relativity",
                        "B.4 Thermodynamics", "D.4 Induction", "E.2 Quantum physics"):
            self.assertNotIn(hl_only, new.topics)
        self.assertEqual(new.variant, "era2025-SL")

    def test_combined_level_keeps_everything(self):
        self.assertEqual(len(syllabus_for("physics", 2025, "HLSL").topics), 24)

    def test_year_and_level_are_optional_and_other_subjects_are_unchanged(self):
        self.assertEqual(syllabus_for("physics").topics, topics_for("physics")[0])
        self.assertEqual(syllabus_for("0625", 2022, "").topics, topics_for("0625")[0])
        self.assertIsNone(syllabus_for("no-such-subject", 2025, "HL"))


class CurrentSyllabusFor(unittest.TestCase):
    """Every past question is tagged against the guide sat today (Kenny, 28 Nov)."""

    def test_uses_the_newest_sourced_era_whatever_the_year(self):
        current = current_syllabus_for("biology", "HL")
        self.assertEqual(current.variant, "current2025")
        self.assertIn("A2.3 Viruses", current.topics)
        self.assertEqual(current.topics[-1], RETIRED_TOPIC)

    def test_sl_drops_hl_only_topics(self):
        self.assertNotIn("A.4 Rigid body mechanics", current_syllabus_for("physics", "SL").topics)

    def test_replaced_syllabus_uses_its_successor(self):
        self.assertIn("1.1 Data Representation", current_syllabus_for("9608").topics)
        self.assertEqual(current_syllabus_for("history-route-2", "HL").variant, "current2020")

    def test_withdrawn_subject_is_all_retired(self):
        self.assertEqual(current_syllabus_for("itgs").topics, [RETIRED_TOPIC])

    def test_unsourced_list_waits_for_its_guide(self):
        # Every configured subject had a sourced list by 30 Nov, so only an unknown code waits now.
        self.assertIsNone(current_syllabus_for("no-such-subject", "SL"))

    def test_paper_sat_under_the_guide_cannot_be_retired(self):
        self.assertNotIn(RETIRED_TOPIC, current_syllabus_for("0470", None, 2025).topics)
        self.assertNotIn(RETIRED_TOPIC, current_syllabus_for("chemistry", "HL", 2025).topics)

    def test_older_sitting_keeps_retired(self):
        self.assertIn(RETIRED_TOPIC, current_syllabus_for("0470", None, 2019).topics)
        self.assertIn(RETIRED_TOPIC, current_syllabus_for("chemistry", "HL", 2024).topics)
        self.assertIn(RETIRED_TOPIC, current_syllabus_for("chemistry", "HL").topics)


if __name__ == "__main__":
    unittest.main()
