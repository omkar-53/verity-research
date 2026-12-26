"""Create a baseline search plan without a model dependency."""
from app.claim import prepare_claim


def plan_claim(claim):
    claim = prepare_claim(claim)
    topic = claim.rstrip(".?!")
    return {
        "claim": claim,
        "query": topic[:240],
        "questions": [
            "What evidence directly addresses the claim?",
            "What findings disagree or limit the claim?",
            "Which populations and conditions were studied?",
        ],
        "scope": {"subject": topic, "comparison": "Unspecified", "outcome": "Unspecified",
                  "population": "Unspecified", "claimType": "Unspecified"},
    }
