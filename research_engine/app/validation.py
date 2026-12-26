"""Validate provenance before accepting a model's proposed finding."""


def validate_finding(finding, passages):
    if not isinstance(finding.get("passage_id"), str) or not isinstance(finding.get("quote"), str):
        return False
    if not isinstance(finding.get("finding"), str) or not isinstance(finding.get("limitation"), str):
        return False
    passage = passages.get(finding.get("passage_id"))
    quote = (finding.get("quote") or "").strip()
    if not passage or len(quote) < 15 or quote not in passage["text"]:
        return False
    if finding.get("stance") not in {"supports", "contradicts", "inconclusive"}:
        return False
    return bool(finding.get("finding") and finding.get("limitation"))
