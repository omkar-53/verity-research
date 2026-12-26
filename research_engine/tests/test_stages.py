import unittest
from app.claim import prepare_claim
from app.planning import plan_claim
from app.processing import make_passages
from app.retrieval import bm25_rank, cosine, rank_passages
from app.search import deduplicate, reconstruct_abstract
from app.synthesis import assess
from app.validation import validate_finding


class StageTests(unittest.TestCase):
    def test_claim_validation(self):
        self.assertEqual(prepare_claim("  Remote   work improves productivity "), "Remote work improves productivity")
        with self.assertRaises(ValueError):
            prepare_claim("short")
        self.assertEqual(len(plan_claim("Remote work improves productivity")["questions"]), 3)

    def test_abstract_and_deduplication(self):
        self.assertEqual(reconstruct_abstract({"memory": [1], "Sleep": [0]}), "Sleep memory")
        papers = [{"id": "1", "doi": "abc"}, {"id": "2", "doi": "abc"}, {"id": "3"}]
        self.assertEqual(len(deduplicate(papers)), 2)

    def test_retrieval_and_grounding(self):
        passages = make_passages([
            {"id": "a", "title": "Sleep", "abstract": "Sleep deprivation impaired memory recall in adults."},
            {"id": "b", "title": "Ocean", "abstract": "Ocean currents transport heat across regions."},
        ])
        self.assertEqual(bm25_rank(passages, "sleep memory")[0]["source_id"], "a")
        self.assertEqual(rank_passages(passages, "ocean")[0]["source_id"], "b")
        self.assertAlmostEqual(cosine([1, 0], [1, 0]), 1)
        finding = {"passage_id": passages[0]["id"], "quote": "impaired memory recall in adults.",
                   "finding": "Recall was impaired in adults.", "stance": "supports", "limitation": "Adults only."}
        by_id = {p["id"]: p for p in passages}
        self.assertTrue(validate_finding(finding, by_id))
        self.assertFalse(validate_finding({**finding, "quote": "A fabricated quotation."}, by_id))
        self.assertEqual(assess([finding]), "SUPPORTED")
        self.assertEqual(assess([finding, {"stance": "contradicts"}]), "MIXED")
        self.assertEqual(assess([]), "INSUFFICIENT_EVIDENCE")


if __name__ == "__main__":
    unittest.main()
