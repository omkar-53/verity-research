"""Rank source passages with BM25 and optional semantic similarity."""
import math
import re
from collections import Counter

STOP_WORDS = set("a an the and or of in to for on is are was were does do with from that this".split())


def tokenize(text):
    return [word for word in re.findall(r"[^\W_]+", text.lower()) if word not in STOP_WORDS]


def bm25_rank(passages, query):
    if not passages:
        return []
    counts = [Counter(tokenize(p["text"])) for p in passages]
    lengths = [sum(count.values()) for count in counts]
    average = sum(lengths) / len(lengths) or 1
    terms = set(tokenize(query))
    frequencies = Counter(term for count in counts for term in count)
    ranked = []
    for passage, count, length in zip(passages, counts, lengths):
        score = 0.0
        for term in terms:
            frequency = count[term]
            if frequency:
                inverse = math.log(1 + (len(counts) - frequencies[term] + 0.5) / (frequencies[term] + 0.5))
                score += inverse * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * length / average))
        if score > 0:
            ranked.append({**passage, "score": score})
    return sorted(ranked, key=lambda p: (-p["score"], p["id"]))


def cosine(a, b):
    if not a or len(a) != len(b):
        raise ValueError("Embedding dimensions must match")
    denominator = math.sqrt(sum(x*x for x in a) * sum(x*x for x in b))
    return sum(x*y for x, y in zip(a, b)) / denominator if denominator else 0.0


def fuse_rankings(rankings, limit=20):
    scores = {}
    items = {}
    for ranking in rankings:
        for position, item in enumerate(ranking, start=1):
            key = item["id"]
            items[key] = item
            scores[key] = scores.get(key, 0) + 1 / (60 + position)
    ordered = sorted(scores, key=lambda key: (-scores[key], key))
    return [{**items[key], "score": scores[key]} for key in ordered[:limit]]


def rank_passages(passages, query, vectors=None, query_vector=None, limit=20):
    lexical = bm25_rank(passages, query)
    if vectors is None or query_vector is None:
        return lexical[:limit]
    semantic = sorted(
        [{**p, "score": cosine(vectors[p["id"]], query_vector)} for p in passages if p["id"] in vectors],
        key=lambda p: (-p["score"], p["id"]),
    )
    return fuse_rankings([lexical, semantic], limit)


class BM25Index:
    """Reuse document statistics when evaluating many queries against one corpus."""
    def __init__(self, passages):
        from collections import defaultdict
        self.postings = defaultdict(list)
        self.lengths = {}
        self.items = {}
        for passage in passages:
            identifier = passage["id"]
            counts = Counter(tokenize(passage["text"]))
            self.items[identifier] = passage
            self.lengths[identifier] = sum(counts.values())
            for term, frequency in counts.items():
                self.postings[term].append((identifier, frequency))
        self.average = sum(self.lengths.values()) / max(len(self.lengths), 1) or 1

    def rank(self, query, limit=10):
        scores = {}
        size = len(self.items)
        for term in set(tokenize(query)):
            postings = self.postings.get(term, [])
            inverse = math.log(1 + (size - len(postings) + 0.5) / (len(postings) + 0.5))
            for identifier, frequency in postings:
                length = self.lengths[identifier]
                score = inverse * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * length / self.average))
                scores[identifier] = scores.get(identifier, 0) + score
        return [self.items[key] for key in sorted(scores, key=lambda key: (-scores[key], key))[:limit]]
