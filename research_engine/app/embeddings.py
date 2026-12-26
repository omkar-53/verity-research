"""Optional Gemini embeddings. Failures leave lexical retrieval available."""
import json
import os
from urllib.parse import quote
from urllib.request import Request

from app.search import read_json


def embed_texts(texts, key):
    model = os.getenv("ENGINE_EMBEDDING_MODEL", "gemini-embedding-001")
    if not key:
        raise RuntimeError("No key configured for embeddings.")
    if not all(c.isalnum() or c in "-._" for c in model):
        raise ValueError("Invalid embedding model name")
    url = "https://generativelanguage.googleapis.com/v1beta/models/" + quote(model) + ":batchEmbedContents"
    vectors = []
    for start in range(0, len(texts), 24):
        batch = texts[start:start + 24]
        body = {"requests": [{"model": "models/" + model, "content": {"parts": [{"text": text}]},
                              "outputDimensionality": 768} for text in batch]}
        request = Request(url, data=json.dumps(body).encode(), method="POST",
                          headers={"Content-Type": "application/json", "x-goog-api-key": key})
        result = read_json(request, timeout=90)
        values = [item["values"] for item in result.get("embeddings", [])]
        if len(values) != len(batch) or any(len(v) != 768 for v in values):
            raise RuntimeError("Embedding provider returned invalid vectors.")
        vectors.extend(values)
    return vectors, model
