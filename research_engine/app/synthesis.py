"""Summarize checked findings and keep disagreements visible."""


def assess(findings):
    stances = {finding["stance"] for finding in findings}
    if "supports" in stances and "contradicts" in stances:
        return "MIXED"
    if "supports" in stances:
        return "SUPPORTED"
    if "contradicts" in stances:
        return "CONTRADICTED"
    return "INSUFFICIENT_EVIDENCE"


def summarize(findings, limit=5):
    if not findings:
        return [{"text": "The available passages did not establish the claim."}]
    ordered = []
    # Include each available stance before filling the remaining slots.
    for stance in ("supports", "contradicts", "inconclusive"):
        match = next((f for f in findings if f["stance"] == stance), None)
        if match:
            ordered.append(match)
    ordered.extend(f for f in findings if f not in ordered)
    return [{"text": f["finding"], "evidenceId": f["id"]} for f in ordered[:limit]]
