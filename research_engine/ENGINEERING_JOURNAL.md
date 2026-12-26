# Verity research engine engineering journal

## Goal

Build a claim research engine that finds relevant sources, checks proposed findings against quoted passages, and reports what the retrieved evidence suggests. Claims may come from different domains. Coverage depends on accessible source text and configured search providers.

## Current architecture

React sends requests to Node and Express. Node owns accounts, sessions, job leases and report persistence. When `PYTHON_ENGINE_URL` is set, the Node worker calls the private FastAPI service for planning and research. The existing Node pipeline remains available when the URL is unset.

The Python service runs these stages.

1. Validate and interpret the claim. A configured language model produces a scope, search query and research questions. Without a model, the planner uses a basic template.
2. Search OpenAlex, deduplicate by DOI or record ID, and optionally discover web pages through SerpApi.
3. Screen sources with available text. Rank source descriptions using BM25 and preserve uploads.
4. Split abstracts, web text and uploaded sections into passages with source locations.
5. Rank passages with BM25. Optional Gemini embeddings add cosine similarity and reciprocal rank fusion.
6. Rerank for relevance and source diversity.
7. Ask the configured model for findings and exact quotations. Check that each quote occurs in its passage, then request a separate model review.
8. Summarize checked findings with citations and preserve disagreements.

## Decisions

### Keep Node for application infrastructure

The existing authentication and durable queue already serve the application. The Python boundary uses JSON over a private HTTP connection. A shared bearer token protects the service. Model keys travel inside the authenticated request, so use TLS when crossing a host boundary and keep the service private.

### Start with plain Python

BM25, cosine similarity and rank fusion are small enough to inspect. FastAPI and Pydantic define the service boundary. LangChain can be reconsidered if integration code becomes difficult to maintain. It is not required for these stages.

### Preserve evidence provenance

A source ID and passage location accompany each finding. Exact text matching catches invented quotes. A model review checks whether the quote supports the finding. Both checks can still miss errors of interpretation.

### Limit cost and preserve coverage

Semantic embeddings are optional. Up to 160 passages are embedded when the corpus is larger, while all screened passages remain available to BM25. If embedding fails, text retrieval continues and the report records a warning. Web search is opt-in because it uses SerpApi quota.

### Current limitations

OpenAlex abstracts and uploaded text are the main inputs. Optional web fetching handles public HTTPS HTML or plain text and skips inaccessible pages. Source credibility and study design are not yet independently scored. The verdict uses the presence of reviewed stances and can overstate weak evidence. It needs calibrated evaluation before being treated as authoritative. The summary selects checked findings directly. This is not a comprehensive systematic review.

## Results

### Automated checks

- Python: 9 checks passed, including a real local FastAPI server, authorization, claim validation, retrieval, source attribution, rejection of unsupported quotes and private address filtering.
- Node: 36 checks passed.
- Node to FastAPI: planning and rejection of an unauthenticated request passed.
- React production build passed.
- Live Gemini extraction, live web search and a complete database-backed investigation have not been verified in this environment. No Gemini key was available locally for a live model run.

### SciFact document retrieval

The benchmark uses the full 5,183 document corpus. Each sample contains 25 SUPPORT and 25 CONTRADICT claims selected by a deterministic hash of claim ID. The development sample informed the baseline. A separate train sample provides a second check and is not an official test split.

| Sample | Method | Recall@5 | Hit@5 | MRR@5 |
|---|---|---:|---:|---:|
| Dev, 50 | Keyword overlap | 0.6800 | 0.6800 | 0.5967 |
| Dev, 50 | BM25 | 0.8200 | 0.8200 | 0.7547 |
| Train, 50 | Keyword overlap | 0.7767 | 0.8000 | 0.6580 |
| Train, 50 | BM25 | 0.8700 | 0.8800 | 0.8023 |

Recall@5 measures the fraction of annotated relevant documents retrieved in the top five. Hit@5 measures whether at least one was retrieved. MRR@5 rewards an earlier first relevant result. These are document retrieval measurements on a scientific corpus. They do not measure live search relevance, passage entailment, web coverage or final verdict accuracy. The benchmark indexes whole abstracts, while the pipeline uses passage chunks. Timing and per claim rankings are in the JSON outputs.

### Live OpenAlex discovery

| Query | Returned | With abstracts |
|---|---:|---:|
| Sleep deprivation and memory recall | 20 | 14 |
| Remote work and employee productivity | 20 | 18 |
| Electric vehicle lifecycle greenhouse gas emissions | 20 | 17 |

The query strings and titles are saved in `evaluation/live-search-results.json`. These counts measure availability. Manual relevance labels are still needed to measure precision.

### Reproduce

From `research_engine` with the virtual environment active

```sh
python -m unittest discover -s tests -v
python evaluation/live_search.py
python evaluation/run_scifact.py /path/to/data.tar.gz
python evaluation/run_scifact.py /path/to/data.tar.gz --split train --output evaluation/scifact-reserved.json
```

Download the [SciFact dataset](https://scifact.s3-us-west-2.amazonaws.com/release/latest/data.tar.gz) to a local path. The archive is not committed. The official test split has no evidence labels in the downloaded archive, so these results use labelled development and train samples.

The optional judgment evaluation calls the configured Gemini API and may incur charges. Set `GEMINI_API_KEY` privately in the environment and explicitly enable calls.

```sh
python evaluation/evaluate_judgment.py /path/to/data.tar.gz --limit 5 --allow-model-calls
```

This evaluates retrieval plus extraction and review on labelled directional claims. It does not establish abstention quality. Add independently labelled insufficient evidence cases and broader domain examples before making that claim.

From the repository root

```sh
npm test
npm run build
node scripts/check-python-bridge.mjs
```

## Next evaluation priorities

- Inspect failures in the saved SciFact rankings and label relevant passages.
- Compare lexical and semantic retrieval on the same fixed cases.
- Measure citation entailment and verdict accuracy with a human reviewed sample.
- Add claims with insufficient evidence and conflicting studies.
- Run a complete investigation against a local database and a configured model.
- Record each change and its measured effect before changing defaults.

## Passage and live claim evaluation

The passage benchmark uses the first 50 annotated claims ordered by SHA256 ID in each split. It retrieves five documents and then five passages. A gold sentence counts only when its full normalized text appears in a selected passage. The two methods use the same claims and corpus.

| Split | Chunking | Mean gold sentence recall@5 | Any gold sentence@5 |
|---|---|---:|---:|
| Dev | Fixed words | 55.9% | 66% |
| Dev | Sentence-aware | 71.9% | 80% |
| Train | Fixed words | 50.9% | 70% |
| Train | Sentence-aware | 63.0% | 78% |

Sentence-aware chunks are now the Python default. Long individual sentences may still be split. These figures measure retrieval coverage, not citation entailment or verdict accuracy. Train is a separate check, not the official test set. Results are saved under `evaluation/passage-*.json`.

### Live checks

Three public OpenAlex searches completed. The spaced-practice claim returned 20 abstracts, sleep deprivation returned 14 of 20, and the batch-size claim returned 20 of 20. Inspect `evaluation/live-claim-results.json` for ranked passages and source links. These are retrieval checks. The first spaced-practice result concerns retrieval practice, which is related but does not directly establish the requested spacing comparison. The batch-size results include evidence about potential benefits of smaller batches, which challenges the word “always.” No live model verdict was generated.

### Remaining gate before changing the main app default

Run the configured model on labelled claims and manually inspect accepted citations. Exact quote matching establishes that text occurs in a passage, and the optional gold sentence match is a strict proxy for annotated evidence. Neither establishes that the finding is entailed. Include insufficient-evidence and mixed cases in a separate human-reviewed set. Check the complete Node, Python, database and UI path with a private model key. Keep Python opt-in until those checks pass.

From `research_engine` run the passage comparison and live retrieval again

```sh
python evaluation/evaluate_passages.py /path/to/data.tar.gz --fixed-words --output evaluation/passage-results.json
python evaluation/evaluate_passages.py /path/to/data.tar.gz --output evaluation/passage-sentence-results.json
python evaluation/live_claims.py
```

The optional model evaluation requires `GEMINI_API_KEY` and `--allow-model-calls`. It may incur charges. Its verdict and gold citation metrics are not yet measured here.

## Gemini Flash live evaluation

The configured Gemini model successfully answered a minimal request. Billing tier was not independently verified. The API key was read privately from the root environment and was not saved in evaluation outputs.

Five deterministic SciFact development claims were evaluated with retrieval, extraction and review. Two of five verdicts matched the labels (40%). Three abstained, including two supported claims and one contradicted claim. Two accepted citations matched annotated sentences. This small sample does not establish general citation entailment. Eight successful model calls recorded 10,842 input tokens, 547 output tokens and 4,359 thinking tokens. Individual claim times ranged from 49.8 to 98.7 seconds. See `evaluation/gemini-flash-5.json`.

One live OpenAlex claim, “Sleep deprivation impairs memory consolidation,” produced a supported verdict with two exact-quote findings. Both studies concern mice, so the finding should be qualified by population. The run took 221 seconds and recorded 1,628 input, 284 output and 1,379 thinking tokens across two model calls. See `evaluation/gemini-live-claim.json`.

### Decision

Keep Python opt-in. Investigate extraction failures, model latency and overly broad verdicts before making it the default. Benchmark a bounded thinking configuration and inspect the same labelled claims after changes. Add human-reviewed population and comparison checks. A successful API response confirms access for these requests and does not establish free-tier billing status.

## Initial release safeguards

The public site can run the existing Node engine from its Render configuration. The Python engine remains an opt-in service while the evaluation covers only five labelled claims. Configure it on a private network with a matching `PYTHON_ENGINE_TOKEN` and `PYTHON_ENGINE_URL`. Use HTTPS when the private connection crosses hosts without network encryption. The Python health check requires a configured token, and its validation responses omit submitted values.

Python model calls use a 90-second socket timeout and share a five-minute generation budget within each request. The Node bridge also sets a request deadline. A timed-out Python investigation becomes retryable from its report without an automatic second attempt. Other transient failures retain the queue's retry. Expired queue attempts cannot overwrite a report after another worker takes over.

For a release smoke test, check `/api/health`, register or sign in, submit a claim, and confirm its final status and citations after refreshing. Check an investigation with no source text and a retry after a provider failure. For local verification run `npm test`, `npm run build`, `node scripts/check-python-bridge.mjs`, and the Python test suite. The bridge check uses a local service and makes no model calls.

Local release checks passed with 36 Node tests and 12 Python tests, a production frontend build, and the Node-to-FastAPI bridge. A disposable pgvector PostgreSQL container also passed registration, queue processing through FastAPI, persistence of an insufficient-evidence report, and cross-session access isolation. The smoke test used an attachment with no readable text and made no provider calls. Hosted deployment verification is separate.

## Render release verification

Release `cd32d69` made Python the default on the Oregon Render service. The public health endpoint returned `researchEngine: python`. The live spaced-practice investigation `183f2b6c-444b-4c93-8729-3c8d84708831` completed in 19 seconds. The report stored 37 sources, 33 abstracts, 40 reviewed passages, and four checked findings. It returned a supported verdict and disclosed abstract coverage limits. This is one production workflow check. The paired Node/Python accuracy comparison produced no reliable ranking before it was stopped.
