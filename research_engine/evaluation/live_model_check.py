"""Run a small live OpenAlex-to-model check. API calls may incur charges."""
import argparse
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.models import ModelClient
from app.processing import make_passages
from app.reranking import rerank_diverse
from app.retrieval import rank_passages
from app.search import search_papers
from app.synthesis import assess
from app.validation import validate_finding


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-model-calls", action="store_true")
    args = parser.parse_args()
    if not args.allow_model_calls or not os.getenv("GEMINI_API_KEY"):
        parser.error("Configure GEMINI_API_KEY and explicitly allow model calls.")
    claim = "Sleep deprivation impairs memory consolidation."
    start = time.perf_counter()
    papers = search_papers(claim, os.getenv("OPENALEX_API_KEY", ""))
    passages = rerank_diverse(rank_passages(make_passages(papers), claim, limit=20), limit=5)
    by_id = {p["id"]: p for p in passages}
    client = ModelClient()
    proposed = client.extract(claim, passages)
    candidates = [f for f in proposed if isinstance(f, dict) and validate_finding(f, by_id)]
    indices = client.review(claim, candidates) if candidates else []
    accepted = [candidates[i] for i in sorted(set(i for i in indices if type(i) is int and 0 <= i < len(candidates)))]
    urls = {p["id"]: p["url"] for p in papers}
    findings = [{**f, "source_url": urls[by_id[f["passage_id"]]["source_id"]]} for f in accepted]
    result = {"claim": claim, "model": client.model, "papers": len(papers), "passages_reviewed": len(passages),
              "proposed": len(proposed), "exact_quote_candidates": len(candidates), "accepted": findings,
              "verdict": assess(accepted), "usage": client.usage,
              "elapsed_ms": round((time.perf_counter() - start) * 1000),
              "limitation": "Small live sample without independently labelled verdict or citation entailment."}
    output = Path(__file__).with_name("gemini-live-claim.json")
    output.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    print("Live verdict:", result["verdict"], "accepted:", len(findings), "elapsed_ms:", result["elapsed_ms"])


if __name__ == "__main__":
    main()
