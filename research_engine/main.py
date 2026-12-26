"""Run a claim through the preparation stage from the terminal."""
from app.claim import prepare_claim
from app.planning import plan_claim


def main():
    print("Verity Research Engine")
    claim = input("Enter a claim: ")
    try:
        prepared = prepare_claim(claim)
        print("Research plan:", plan_claim(prepared))
    except ValueError as error:
        print("Invalid claim:", error)


if __name__ == "__main__":
    main()
