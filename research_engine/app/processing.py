"""Split source text into passages with stable source references."""
import re


def make_passages(sources, max_words=120, sentence_aware=True):
    if max_words < 1:
        raise ValueError("max_words must be positive")
    passages = []
    for source in sources:
        sections = source.get("sections") or [{"text": source.get("abstract") or "", "location": "Abstract"}]
        for section_index, section in enumerate(sections):
            # Keep sentences together so a finding retains its surrounding context.
            normalized = " ".join(section["text"].split())
            if not sentence_aware:
                words = normalized.split()
                sentences = [" ".join(words[i:i + max_words]) for i in range(0, len(words), max_words)]
            else:
                sentences = re.split(r"(?<=[.!?])\s+(?=[A-Z0-9])", normalized)
            chunks = []
            current = []
            for sentence in sentences:
                words = sentence.split()
                if current and len(current) + len(words) > max_words:
                    chunks.append(" ".join(current))
                    current = []
                while len(words) > max_words:
                    chunks.append(" ".join(words[:max_words]))
                    words = words[max_words:]
                current.extend(words)
            if current:
                chunks.append(" ".join(current))
            for start, text in enumerate(chunks):
                if len(text) < 20:
                    continue
                passages.append({
                    "id": f"{source['id']}:{section_index}:{start}",
                    "source_id": source["id"],
                    "title": source["title"],
                    "location": section["location"],
                    "text": text,
                })
    return passages
