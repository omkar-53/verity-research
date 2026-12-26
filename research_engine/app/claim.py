def prepare_claim(claim: str) -> str:
    """Clean up a claim before the research pipeline uses it."""
    cleaned = " ".join(claim.split())

    if len(cleaned) < 12:
        raise ValueError("Enter a claim with at least 12 characters.")
    if len(cleaned) > 500:
        raise ValueError("Keep the claim under 501 characters.")

    return cleaned
