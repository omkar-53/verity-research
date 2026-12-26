"""Discover scholarly sources and normalize OpenAlex records."""
import json
import re
import ssl
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def tls_context():
    # Python installations on macOS may lack a configured CA bundle.
    try:
        import certifi
    except ImportError:
        return ssl.create_default_context()
    return ssl.create_default_context(cafile=certifi.where())


class ProviderTimeout(RuntimeError):
    """A provider did not respond within the request budget."""


def read_json(request, timeout=20, retry=True):
    attempts = 3 if retry else 1
    for attempt in range(attempts):
        try:
            with urlopen(request, timeout=timeout, context=tls_context()) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code not in (429, 500, 502, 503, 504) or attempt == attempts - 1:
                raise RuntimeError(f"Research provider returned HTTP {error.code}") from None
        except TimeoutError:
            if attempt == attempts - 1:
                raise ProviderTimeout("Research provider timed out") from None
        except URLError:
            if attempt == attempts - 1:
                raise RuntimeError("Research provider is unreachable") from None
        time.sleep(0.5 * 2 ** attempt)


def reconstruct_abstract(index):
    words = {}
    for word, positions in (index or {}).items():
        for position in positions:
            if isinstance(position, int) and 0 <= position < 10000:
                words[position] = word
    return " ".join(words[position] for position in sorted(words))[:12000]


def normalize_work(work):
    primary = work.get("primary_location") or {}
    doi = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", work.get("doi") or "", flags=re.I).lower()
    return {
        "id": work["id"],
        "title": work.get("title") or "Untitled publication",
        "authors": [a["author"]["display_name"] for a in (work.get("authorships") or [])[:12]
                    if (a.get("author") or {}).get("display_name")],
        "year": work.get("publication_year"),
        "venue": (primary.get("source") or {}).get("display_name"),
        "doi": doi or None,
        "url": primary.get("landing_page_url") or work.get("doi") or work["id"],
        "abstract": reconstruct_abstract(work.get("abstract_inverted_index")),
        "provider": "OpenAlex",
        "access": "abstract" if work.get("abstract_inverted_index") else "metadata",
    }


def search_papers(query, api_key="", limit=20):
    params = urlencode({"search": query, "per-page": min(max(limit, 1), 50),
                        "select": "id,title,doi,publication_year,authorships,primary_location,abstract_inverted_index"})
    headers = {"Accept": "application/json", "User-Agent": "VerityResearch/1.0"}
    if api_key:
        headers["Authorization"] = "Bearer " + api_key
    request = Request("https://api.openalex.org/works?" + params, headers=headers)
    return [normalize_work(work) for work in read_json(request).get("results", [])]


def deduplicate(papers):
    seen = set()
    unique = []
    for paper in papers:
        key = (paper.get("doi") or paper["id"]).lower()
        if key not in seen:
            seen.add(key)
            unique.append(paper)
    return unique
