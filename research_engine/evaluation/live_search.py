"""Inspect live discovery coverage. Run from the research_engine directory."""
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.search import search_papers

CLAIMS = [
    "sleep deprivation memory recall",
    "remote work employee productivity",
    "electric vehicle lifecycle greenhouse gas emissions",
]


def main():
    results = []
    for query in CLAIMS:
        started = time.perf_counter()
        try:
            papers = search_papers(query, os.getenv("OPENALEX_API_KEY", ""))
            result = {"query": query, "returned": len(papers),
                      "with_abstract": sum(bool(p["abstract"]) for p in papers),
                      "titles": [p["title"] for p in papers[:3]]}
        except RuntimeError as error:
            result = {"query": query, "error": str(error)}
        result["elapsed_ms"] = round((time.perf_counter() - started) * 1000)
        results.append(result)
    output = Path(__file__).with_name("live-search-results.json")
    output.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n")
    print(json.dumps(results, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
