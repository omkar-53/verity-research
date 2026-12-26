"""Run the research stages and produce a report compatible with Verity."""
import hashlib
import os
import time

from app.claim import prepare_claim
from app.embeddings import embed_texts
from app.models import ModelClient
from app.planning import plan_claim
from app.processing import make_passages
from app.reranking import rerank_diverse
from app.retrieval import bm25_rank, rank_passages
from app.search import deduplicate, search_papers
from app.screening import screen_sources
from app.synthesis import assess, summarize
from app.validation import validate_finding
from app.web_search import search_web


def source_id(value):
    return hashlib.sha256(value.encode()).hexdigest()[:18]


def run_research(plan, uploads=(), settings=None, openalex_key="", model=None, serpapi_key=""):
    started = time.monotonic()
    claim = prepare_claim(plan["claim"])
    client = model or ModelClient(settings)
    warnings = []
    sources = []
    found = []
    queries = []
    if plan.get("searchOnline", True):
        queries = list(dict.fromkeys([plan.get("query") or claim, claim]))
        for query in queries:
            try:
                found.extend(search_papers(query, openalex_key))
            except RuntimeError as error:
                warnings.append(str(error))
        if len(warnings) == len(queries) and not uploads and not serpapi_key:
            raise RuntimeError("OpenAlex search is unavailable. Retry later or attach a document.")
    for paper in deduplicate(found):
        paper = dict(paper)
        paper["id"] = source_id(paper.get("doi") or paper["id"])
        sources.append(paper)
    web_sources = []
    if plan.get("searchOnline", True) and serpapi_key:
        try:
            web_sources = search_web(plan.get("query") or claim, serpapi_key)
        except RuntimeError as error:
            warnings.append(str(error))
        for web_source in web_sources:
            web_source["id"] = source_id(web_source["id"])
            sources.append(web_source)
    # Existing uploads already contain extracted sections from the React app.
    for upload in uploads:
        source = dict(upload["source"])
        if any(s["id"] == source["id"] for s in sources):
            continue
        source["sections"] = upload["passages"]
        sources.append(source)
        if upload.get("warning"):
            warnings.append(upload["warning"])
    screened = screen_sources(sources, claim)
    passages = make_passages(screened)
    if len(screened) < len(sources):
        warnings.append("Some sources had no usable text or fell outside the source limit.")
    query = " ".join([claim, *plan.get("questions", [])])
    vectors = query_vector = None
    embedding_model = "none"
    embedding_status = "not-needed"
    embedding_usage = []
    if passages and os.getenv("ENGINE_EMBEDDINGS") == "gemini":
        key = os.getenv("GEMINI_API_KEY") or (client.key if client.provider == "gemini" else "")
        try:
            selected = bm25_rank(passages, query)[:160] if len(passages) > 160 else passages
            values, embedding_model = embed_texts([p["text"] for p in selected] + [query], key)
            vectors = {p["id"]: vector for p, vector in zip(selected, values)}
            query_vector = values[-1]
            embedding_status = "active"
            embedding_usage = [{"kind": "embedding", "provider": "gemini", "model": embedding_model,
                                "inputTokens": 0}]
        except (RuntimeError, ValueError, KeyError):
            embedding_status = "text-fallback"
            warnings.append("Semantic search was unavailable. Text search was used.")
    candidates = rank_passages(passages, query, vectors, query_vector, limit=60)
    ranked = rerank_diverse(candidates, limit=40)
    by_id = {p["id"]: p for p in ranked}
    evidence = []
    proposed = 0
    reviewed_passages = 0
    # Preserve source coverage and completed findings on provider failures.
    for start in range(0, len(ranked), 10):
        batch = ranked[start:start + 10]
        try:
            findings = client.extract(claim, batch)
            if not isinstance(findings, list):
                raise ValueError("Invalid model findings")
            proposed += len(findings)
            batch_ids = {p["id"] for p in batch}
            review_candidates = [
                f for f in findings if isinstance(f, dict)
                and validate_finding(f, by_id) and f["passage_id"] in batch_ids
            ]
            accepted = client.review(claim, [{**f, "index": i} for i, f in enumerate(review_candidates)]) if review_candidates else []
            if not isinstance(accepted, list):
                raise ValueError("Invalid model review")
        except (RuntimeError, ValueError, TypeError, KeyError, IndexError):
            warnings.append("Evidence review ended early because the model did not complete. The collected sources and any checked findings are available.")
            break
        reviewed_passages += len(batch)
        for index in set(i for i in accepted if type(i) is int and 0 <= i < len(review_candidates)):
            finding = review_candidates[index]
            passage = by_id[finding["passage_id"]]
            quote = finding["quote"].strip()
            identifier = hashlib.sha256((passage["source_id"] + quote).encode()).hexdigest()[:24]
            if any(e["id"] == identifier for e in evidence):
                continue
            evidence.append({
                "id": identifier, "sourceId": passage["source_id"], "title": finding["finding"],
                "finding": finding["finding"], "stance": finding["stance"],
                "passage": {"text": quote, "location": passage["location"]},
                "question": (plan.get("questions") or ["What evidence addresses the claim?"])[0],
                "explanation": "The quoted passage was checked against this finding.",
                "limitations": [finding["limitation"]], "reviewed": False, "aiVerified": True,
            })
    if not evidence:
        warnings.append("No finding passed citation review. The available evidence is insufficient.")
    if any(s.get("access") == "abstract" for s in sources):
        warnings.append("Some findings use abstracts. Consult the full publications for context.")
    summary = summarize(evidence)
    screened_ids = {source["id"] for source in screened}
    ordered_sources = screened + [source for source in sources if source["id"] not in screened_ids]
    public_sources = [{k: v for k, v in source.items() if k != "sections"} for source in ordered_sources]
    return {
        "sources": public_sources, "evidence": evidence, "summary": summary, "warnings": warnings,
        "analysis": {
            "version": "python-research-1", "verdict": assess(evidence), "model": client.model,
            "provider": client.provider, "embeddingModel": embedding_model,
            "embeddingProvider": "gemini" if embedding_model != "none" else "none",
            "embeddingStatus": embedding_status, "indexed": len(passages), "lexicallySearchable": len(passages),
            "embedded": len(vectors) if vectors else 0, "recordsReturned": len(found) + len(web_sources), "uniqueSourcesAfterDeduplication": len(sources),
            "providerCounts": {"OpenAlex": len(found), "Web": len(web_sources)}, "searchQueries": queries,
            "screenedSources": len(screened),
            "abstractSources": sum(s.get("access") == "abstract" for s in sources),
            "fullTextSources": sum(s.get("access") == "full" for s in sources),
            "metadataOnlySources": sum(s.get("access") == "metadata" for s in sources),
            "passagesBeforeCap": len(passages), "passagesAfterCap": len(passages),
            "candidates": len(candidates), "ranking": "hybrid" if vectors else "lexical",
            "retrieved": list(range(1, len(ranked) + 1)), "reviewedPassages": reviewed_passages,
            "discoveredSources": len(sources),
            "proposed": proposed, "verified": len(evidence),
            "elapsedMs": round((time.monotonic() - started) * 1000),
            "calls": len(client.usage), "inputTokens": sum(u["inputTokens"] for u in client.usage),
            "outputTokens": sum(u["outputTokens"] for u in client.usage),
        },
        "usage": client.usage + embedding_usage,
    }
