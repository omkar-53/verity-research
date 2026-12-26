"""Evaluate document retrieval on a fixed, balanced SciFact dev sample.

Usage from research_engine: python3 evaluation/run_scifact.py /path/data.tar.gz
"""
import argparse
import hashlib
import json
import sys
import tarfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.retrieval import BM25Index, tokenize


def load_rows(archive, name):
    return [json.loads(line) for line in archive.extractfile("data/" + name)]


def metrics(results):
    return {
        "recall_at_5": round(sum(r["recall"] for r in results) / len(results), 4),
        "hit_at_5": round(sum(r["hit"] for r in results) / len(results), 4),
        "mrr_at_5": round(sum(r["rr"] for r in results) / len(results), 4),
        "mean_ms": round(sum(r["ms"] for r in results) / len(results), 3),
    }


def evaluate(path, split="dev"):
    with tarfile.open(path, "r:gz") as archive:
        corpus = load_rows(archive, "corpus.jsonl")
        claims = load_rows(archive, f"claims_{split}.jsonl")
    documents = [{"id": str(d["doc_id"]), "text": d["title"] + " " + " ".join(d["abstract"])}
                 for d in corpus]
    ids = {d["id"] for d in documents}
    groups = {"SUPPORT": [], "CONTRADICT": []}
    ordered = sorted(claims, key=lambda c: hashlib.sha256(str(c["id"]).encode()).digest())
    for claim in ordered:
        evidence = claim.get("evidence") or {}
        labels = {a["label"] for annotations in evidence.values() for a in annotations}
        if len(labels) != 1:
            continue
        label = next(iter(labels))
        relevant = set(evidence) & ids
        if label in groups and relevant and len(groups[label]) < 25:
            groups[label].append((claim, relevant))
    if any(len(group) != 25 for group in groups.values()):
        raise ValueError("Could not select 25 claims per label.")
    sample = [item for pair in zip(*groups.values()) for item in pair]
    index = BM25Index(documents)
    # A simple keyword overlap baseline with the same tokenization.
    token_sets = [(d, set(tokenize(d["text"]))) for d in documents]
    results = {"overlap": [], "bm25": []}
    for claim, relevant in sample:
        query = claim["claim"]
        for method in results:
            start = time.perf_counter()
            if method == "bm25":
                ranked = index.rank(query, 5)
            else:
                terms = set(tokenize(query))
                ranked = [d for d, words in sorted(token_sets, key=lambda pair: (-len(pair[1] & terms), pair[0]["id"]))[:5]]
            elapsed = (time.perf_counter() - start) * 1000
            found = [d["id"] for d in ranked]
            positions = [i for i, identifier in enumerate(found, 1) if identifier in relevant]
            results[method].append({"claim_id": claim["id"], "retrieved": found,
                                    "relevant": sorted(relevant), "recall": len(positions) / len(relevant),
                                    "hit": bool(positions), "rr": 1 / positions[0] if positions else 0,
                                    "ms": elapsed})
    return {"dataset": f"SciFact {split}", "corpus_documents": len(documents), "sample_size": len(sample),
            "sampling": "25 SUPPORT and 25 CONTRADICT, ordered by SHA256 of claim ID",
            "metrics": {method: metrics(rows) for method, rows in results.items()}, "cases": results}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive")
    parser.add_argument("--output", default="evaluation/scifact-retrieval.json")
    parser.add_argument("--split", choices=("dev", "train"), default="dev")
    args = parser.parse_args()
    result = evaluate(args.archive, args.split)
    Path(args.output).write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: v for k, v in result.items() if k != "cases"}, indent=2))
