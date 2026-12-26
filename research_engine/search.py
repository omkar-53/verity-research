"""Convenience entry point for trying OpenAlex from the terminal."""
import argparse
import os
from app.search import search_papers


def main():
    parser = argparse.ArgumentParser(description="Search OpenAlex papers")
    parser.add_argument("query")
    args = parser.parse_args()
    for paper in search_papers(args.query, os.getenv("OPENALEX_API_KEY", "")):
        print(paper["title"], paper.get("year") or "", paper["url"], sep=" | ")
        print((paper["abstract"] or "No abstract available")[:250], "\n")


if __name__ == "__main__":
    main()
