"""Choose sources with usable text before passage processing."""
from app.retrieval import bm25_rank


def screen_sources(sources, claim, limit=40):
    documents = []
    for source in sources:
        sections = source.get("sections") or []
        text = source.get("abstract") or ""
        if sections:
            text += " " + " ".join(section.get("text", "")[:2000] for section in sections[:5])
        if text.strip():
            documents.append({"id": source["id"], "text": source["title"] + " " + text[:12000]})
    ranked = bm25_rank(documents, claim)
    # Preserve user uploads before filling the remaining slots by relevance.
    uploads = [s["id"] for s in sources if s.get("provider") == "Local upload" and any(d["id"] == s["id"] for d in documents)]
    ids = uploads + [d["id"] for d in ranked if d["id"] not in uploads]
    ids.extend(d["id"] for d in documents if d["id"] not in ids)
    by_id = {source["id"]: source for source in sources}
    return [by_id[identifier] for identifier in ids[:limit]]
