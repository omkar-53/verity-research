"""Inspect live discovery and passage retrieval without paid model calls."""
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.processing import make_passages
from app.reranking import rerank_diverse
from app.retrieval import rank_passages
from app.search import search_papers

CLAIMS = [
    "Spaced practice improves long-term recall compared with cramming.",
    "Sleep deprivation impairs memory consolidation.",
    "Larger neural network batch sizes always improve generalization.",
]


def main():
    results = []
    for claim in CLAIMS:
        start = time.perf_counter()
        try:
            papers = search_papers(claim, os.getenv("OPENALEX_API_KEY", ""))
            passages = make_passages(papers)
            ranked = rerank_diverse(rank_passages(passages, claim, limit=30), limit=5)
            result = {"claim": claim, "papers": len(papers), "abstracts": sum(bool(p.get("abstract")) for p in papers),
                      "passages": len(passages),
                      "top_passages": [{"title": p["title"], "text": p["text"],
                                        "source_id": p["source_id"]} for p in ranked],
                      "sources": [{"id": p["id"], "url": p.get("url"), "title": p["title"]} for p in papers],
                      "verdict": "NOT_EVALUATED"}
        except (RuntimeError, ValueError) as error:
            result = {"claim": claim, "error": str(error)}
        result["elapsed_ms"] = round((time.perf_counter() - start) * 1000)
        results.append(result)
    output = Path(__file__).with_name("live-claim-results.json")
    output.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")
    for result in results:
        print(result["claim"], "papers:", result.get("papers"), "abstracts:", result.get("abstracts"),
              "passages:", result.get("passages"), "error:", result.get("error"))
        for p in result.get("top_passages", [])[:2]:
            print("  ", p["title"], "\n  ", p["text"][:350])
    print("Saved", output)


if __name__ == "__main__":
    main()
