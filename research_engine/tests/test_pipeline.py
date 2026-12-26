import unittest
from unittest.mock import patch

from app.pipeline import run_research
from app.planning import plan_claim
from app.web_search import PageText, public_address


class FakeModel:
    model = "fixture-model"
    provider = "gemini"
    key = ""
    usage = []

    def extract(self, claim, passages):
        p = passages[0]
        return [{"passage_id": p["id"], "quote": p["text"],
                 "finding": "Sleep loss impaired recall in the study.",
                 "stance": "supports", "limitation": "One study."}]

    def review(self, claim, candidates):
        return list(range(len(candidates)))


class PipelineTests(unittest.TestCase):
    @patch("app.pipeline.search_papers")
    def test_report_preserves_source_and_quote(self, search):
        search.return_value = [{"id": "W1", "title": "Sleep and recall", "provider": "OpenAlex",
                                "access": "abstract", "abstract": "Sleep loss impaired recall in the study."}]
        report = run_research(plan_claim("Sleep loss impairs recall"), model=FakeModel())
        self.assertEqual(report["analysis"]["verdict"], "SUPPORTED")
        self.assertEqual(report["analysis"]["candidates"], 1)
        self.assertEqual(report["evidence"][0]["sourceId"], report["sources"][0]["id"])
        self.assertIn(report["evidence"][0]["passage"]["text"], report["sources"][0]["abstract"])

    @patch("app.pipeline.search_papers")
    def test_rejected_findings_do_not_enter_report(self, search):
        search.return_value = [{"id": "W1", "title": "Sleep", "access": "abstract",
                                "abstract": "Sleep loss impaired recall in the study."}]
        model = FakeModel()
        model.review = lambda claim, candidates: []
        report = run_research(plan_claim("Sleep loss impairs recall"), model=model)
        self.assertEqual(report["evidence"], [])
        self.assertEqual(report["analysis"]["verdict"], "INSUFFICIENT_EVIDENCE")

    @patch("app.pipeline.search_papers")
    def test_model_failure_preserves_collected_sources(self, search):
        search.return_value = [{"id": "W1", "title": "Sleep", "access": "abstract",
                                "abstract": "Sleep loss impaired recall in the study."}]
        model = FakeModel()
        with patch.object(model, "extract", side_effect=RuntimeError("Provider unavailable")):
            report = run_research(plan_claim("Sleep loss impairs recall"), model=model)
        self.assertEqual(len(report["sources"]), 1)
        self.assertEqual(report["analysis"]["verdict"], "INSUFFICIENT_EVIDENCE")
        self.assertTrue(any("ended early" in warning for warning in report["warnings"]))

    def test_private_web_addresses_are_rejected(self):
        with self.assertRaises(ValueError):
            public_address("https://127.0.0.1/private")
        with self.assertRaises(ValueError):
            public_address("http://example.com")

    def test_html_ignores_scripts(self):
        parser = PageText()
        parser.feed("<script>bad()</script><p>Useful source text</p>")
        self.assertNotIn("bad()", "".join(parser.parts))
        self.assertIn("Useful source text", "".join(parser.parts))


if __name__ == "__main__":
    unittest.main()
