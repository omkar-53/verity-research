# Verity · Claim Research Assistant

Verity turns a claim into an evidence report. It finds scholarly papers, ranks passages from available text, and links each checked finding to its source. Readers can inspect the quotations, compare findings, and see where source coverage is limited.

[Live app](https://verity-research-us.onrender.com/) · [Python setup](research_engine/README.md) · [Engineering journal](research_engine/ENGINEERING_JOURNAL.md)

## How it works

1. **Discover sources.** FastAPI searches OpenAlex, deduplicates papers, and collects available abstracts. Users can also attach PDFs. Optional SerpApi search adds web sources.
2. **Retrieve evidence.** Python groups text into sentence-aware passages, ranks them with BM25, and reranks the results to cover multiple sources. Gemini embeddings are optional.
3. **Check findings.** Gemini proposes findings from the ranked passages. Python verifies that each quotation occurs in its referenced passage, and a separate model review checks whether it supports the finding.
4. **Save the report.** Express manages accounts and research jobs. PostgreSQL persists the investigation and its results. If model review ends early, Verity keeps the collected papers and any findings it already checked.

```text
React + TypeScript → Node.js / Express → Python / FastAPI → OpenAlex + Gemini
                             ↕
                      PostgreSQL queue
                        and reports
```

## Measured results

| Evaluation | Result |
|---|---|
| SciFact development sample, 50 labelled claims | Sentence-aware chunking improved evidence sentence recall@5 from **55.9% to 71.9%**. |
| Live Render investigation on spaced practice vs. cramming | **37 sources**, **33 abstracts**, **40 passages reviewed**, and **4 checked findings** in **19 seconds**. |
| Early Gemini verdict check, 5 SciFact claims | **2 of 5** verdicts matched the labels. |

Recall@5 measures how much annotated evidence appears in the top five retrieved passages. The live measurement describes one investigation. Reports include coverage warnings and can return an insufficient-evidence verdict. See the [evaluation details](research_engine/ENGINEERING_JOURNAL.md).

## Run locally

Use Node.js 22.14 or newer, Python 3.12 or newer, and Docker Compose.

```sh
npm ci
npm run setup
docker compose up -d db
python3 -m venv research_engine/.venv
research_engine/.venv/bin/python -m pip install -r research_engine/requirements.txt
```

Set `GEMINI_API_KEY` in the private root `.env` file. You can also set `OPENALEX_API_KEY` for authenticated scholarly search. Then start the app and open the address printed by Vite.

```sh
npm run dev:python
```

## Tests and deployment

```sh
npm test
npm run build
node scripts/check-python-bridge.mjs
cd research_engine
.venv/bin/python -m unittest discover -s tests -v
```

The Render Docker image runs the Python engine on loopback alongside Express. The public health endpoint reports the active engine. See the [deployment notes](research_engine/README.md#render-deployment).
