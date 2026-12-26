"""Measure citation passage coverage against SciFact's annotated sentences."""
import argparse
import hashlib
import json
import sys
import tarfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.processing import make_passages
from app.retrieval import BM25Index, bm25_rank
from evaluation.run_scifact import load_rows


def evaluate(archive_path, limit, sentence_aware=True, split="dev"):
    with tarfile.open(archive_path, "r:gz") as archive:
        corpus = load_rows(archive, "corpus.jsonl")
        claims = load_rows(archive, f"claims_{split}.jsonl")
    documents = {str(d["doc_id"]): d for d in corpus}
    index = BM25Index([{"id": key, "text": d["title"] + " " + " ".join(d["abstract"])}
                       for key, d in documents.items()])
    cases = []
    for claim in sorted(claims, key=lambda c: hashlib.sha256(str(c["id"]).encode()).digest()):
        annotations = claim.get("evidence") or {}
        if not annotations:
            continue
        gold = {(doc_id, i) for doc_id, rows in annotations.items()
                if doc_id in documents for row in rows for i in row["sentences"]
                if 0 <= i < len(documents[doc_id]["abstract"])}
        if not gold:
            continue
        ranked_docs = [d["id"] for d in index.rank(claim["claim"], 5)]
        sources = [{"id": key, "title": documents[key]["title"],
                    "abstract": " ".join(documents[key]["abstract"])} for key in ranked_docs]
        passages = make_passages(sources, sentence_aware=sentence_aware)
        ranked = bm25_rank(passages, claim["claim"])[:5]
        # A sentence counts only if its entire normalized text survives in a selected chunk.
        covered = set()
        for passage in ranked:
            doc_id = passage["source_id"]
            for key, sentence_id in gold:
                if key != doc_id:
                    continue
                sentence = " ".join(documents[key]["abstract"][sentence_id].split())
                if sentence and sentence in passage["text"]:
                    covered.add((key, sentence_id))
        cases.append({"claim_id": claim["id"], "retrieved_documents": ranked_docs,
                      "gold_sentences": len(gold), "covered_sentences": len(covered),
                      "sentence_recall_at_5": len(covered) / len(gold),
                      "any_gold_sentence_at_5": bool(covered)})
        if len(cases) >= limit:
            break
    if not cases:
        raise ValueError("No annotated claims found")
    return {"dataset": f"SciFact {split}", "sample_size": len(cases),
            "method": "BM25 top 5 documents, " + ("sentence-aware" if sentence_aware else "fixed-word") +
                      " chunks up to 120 words, BM25 top 5 passages",
            "mean_sentence_recall_at_5": sum(c["sentence_recall_at_5"] for c in cases) / len(cases),
            "any_gold_sentence_rate": sum(c["any_gold_sentence_at_5"] for c in cases) / len(cases),
            "cases": cases,
            "limitation": "Measures gold sentence coverage, not whether generated citations entail findings. Partial sentences crossing chunk boundaries do not count."}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("archive")
    parser.add_argument("--limit", type=int, default=50)
    parser.add_argument("--output", default="evaluation/passage-results.json")
    parser.add_argument("--fixed-words", action="store_true")
    parser.add_argument("--split", choices=("dev", "train"), default="dev")
    args = parser.parse_args()
    if args.limit < 1:
        parser.error("limit must be positive")
    result = evaluate(args.archive, args.limit, not args.fixed_words, args.split)
    Path(args.output).write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: v for k, v in result.items() if k != "cases"}, indent=2))
