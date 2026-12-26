import unittest

from app.processing import make_passages
from app.validation import validate_finding


class PassageTests(unittest.TestCase):
    def test_sentences_stay_together(self):
        source = {"id": "paper", "title": "Paper",
                  "abstract": "First sentence has four words. Second sentence has four words."}
        passages = make_passages([source], max_words=7)
        self.assertEqual(len(passages), 2)
        self.assertEqual(passages[0]["text"], "First sentence has four words.")
        self.assertEqual(passages[1]["source_id"], "paper")

    def test_quotes_must_appear_in_the_referenced_passage(self):
        passages = {"p": {"text": "The intervention improved recall in adults."}}
        finding = {"passage_id": "p", "quote": "improved recall in adults.",
                   "finding": "Recall improved in adults.", "stance": "supports",
                   "limitation": "Adults only."}
        self.assertTrue(validate_finding(finding, passages))
        self.assertFalse(validate_finding({**finding, "quote": "improved recall in children."}, passages))
        self.assertFalse(validate_finding({**finding, "passage_id": "other"}, passages))
