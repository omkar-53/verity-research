"""Reduce redundant passages while preserving relevance and source diversity."""
from app.retrieval import tokenize


def rerank_diverse(passages, limit=20):
    remaining = list(passages)
    positions = {p["id"]: i for i, p in enumerate(remaining)}
    selected = []
    source_counts = {}
    selected_terms = []
    while remaining and len(selected) < limit:
        def utility(p):
            terms = set(tokenize(p["text"]))
            overlap = max((len(terms & previous) / max(len(terms | previous), 1)
                           for previous in selected_terms), default=0)
            source_penalty = source_counts.get(p["source_id"], 0) * 0.15
            # Rank position is comparable across BM25 and fused scores.
            return 1 / (1 + positions[p["id"]]) - 0.2 * overlap - source_penalty
        best = max(remaining, key=utility)
        remaining.remove(best)
        selected.append(best)
        selected_terms.append(set(tokenize(best["text"])))
        source_counts[best["source_id"]] = source_counts.get(best["source_id"], 0) + 1
    return selected
