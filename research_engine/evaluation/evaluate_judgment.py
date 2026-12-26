"""Optional paid model evaluation on retrieved SciFact abstracts.

Requires GEMINI_API_KEY and an explicit --allow-model-calls flag.
"""
import argparse
import hashlib
import json
import os
import sys
import tarfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.models import ModelClient
from app.retrieval import BM25Index
from app.synthesis import assess
from app.validation import validate_finding
from evaluation.run_scifact import load_rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive")
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--allow-model-calls", action="store_true")
    parser.add_argument("--output", default="evaluation/judgment-results.json")
    args = parser.parse_args()
    if not args.allow_model_calls or not os.getenv("GEMINI_API_KEY"):
        parser.error("Set GEMINI_API_KEY and pass --allow-model-calls. Model requests may incur charges.")
    if args.limit < 1:
        parser.error("--limit must be positive")
    with tarfile.open(args.archive, "r:gz") as archive:
        corpus = load_rows(archive, "corpus.jsonl")
        claims = load_rows(archive, "claims_dev.jsonl")
    docs = [{"id": str(d["doc_id"]), "text": d["title"] + " " + " ".join(d["abstract"])} for d in corpus]
    documents = {str(d["doc_id"]): d for d in corpus}
    index = BM25Index(docs)
    cases = []
    client = ModelClient()
    for claim in sorted(claims, key=lambda c: hashlib.sha256(str(c["id"]).encode()).digest()):
        labels = {a["label"] for group in (claim.get("evidence") or {}).values() for a in group}
        if len(labels) != 1 or not labels <= {"SUPPORT", "CONTRADICT"}:
            continue
        expected = "SUPPORTED" if labels == {"SUPPORT"} else "CONTRADICTED"
        started = time.perf_counter()
        passages = [{"id": d["id"], "source_id": d["id"], "title": "SciFact abstract",
                     "location": "Abstract", "text": d["text"]} for d in index.rank(claim["claim"], 5)]
        by_id = {p["id"]: p for p in passages}
        proposed = client.extract(claim["claim"], passages)
        candidates = [f for f in proposed if isinstance(f, dict) and validate_finding(f, by_id)]
        accepted = client.review(claim["claim"], candidates) if candidates else []
        valid = [candidates[i] for i in set(i for i in accepted if type(i) is int and 0 <= i < len(candidates))]
        # Compare accepted citations to the dataset's annotated rationale sentences.
        # This strict proxy can miss valid alternative wording or evidence.
        gold = claim.get("evidence") or {}
        citation_matches = 0
        for finding in valid:
            source_id = finding["passage_id"]
            quote = " ".join(finding["quote"].split())
            sentences = documents[source_id]["abstract"]
            indices = {i for row in gold.get(source_id, []) for i in row["sentences"]}
            if any(0 <= i < len(sentences) and quote in " ".join(sentences[i].split()) for i in indices):
                citation_matches += 1
        cases.append({"claim_id": claim["id"], "gold_sentence_quote_matches": citation_matches,
                      "claim": claim["claim"], "expected": expected, "predicted": assess(valid),
                      "proposed": len(proposed), "exact_quote_candidates": len(candidates),
                      "accepted": len(valid), "elapsed_ms": round((time.perf_counter() - started) * 1000)})
        # Save completed cases even if a later request times out or hits quota.
        Path(args.output).write_text(json.dumps({"cases": cases, "usage": client.usage}, indent=2) + "\n")
        print(f"Completed claim {len(cases)}: {cases[-1]['predicted']} in {cases[-1]['elapsed_ms']} ms", flush=True)
        if len(cases) >= args.limit:
            break
    accepted_count = sum(c["accepted"] for c in cases)
    result = {"dataset": "SciFact dev, first claims by SHA256 ID", "cases": cases,
              "accuracy": sum(c["expected"] == c["predicted"] for c in cases) / len(cases),
              "accepted_citations": accepted_count,
              "gold_sentence_quote_match_rate": (sum(c["gold_sentence_quote_matches"] for c in cases)
                                                  / accepted_count if accepted_count else None),
              "usage": client.usage,
              "limitation": "Only SUPPORT and CONTRADICT claims; abstention calibration requires negative examples."}
    Path(args.output).write_text(json.dumps(result, indent=2) + "\n")
    print(f"Evaluated {len(cases)} claims, accuracy {result['accuracy']:.3f}. Results: {args.output}")


if __name__ == "__main__":
    main()
