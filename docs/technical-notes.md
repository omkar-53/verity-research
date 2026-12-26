# Verity: technical notes

[Live demo](https://verity-research-us.onrender.com/) · [Hosted verification](docs/hosted-verification-2026-12-08.md)

## Hosted student demo

The database is a Neon project with pgvector enabled. The service default uses Gemini for generation and `gemini-embedding-001` for retrieval embeddings. Each workspace can choose Gemini, OpenAI, Kimi, or OpenRouter for generation and save its own API key. Personal keys are encrypted with AES-256-GCM before they are stored in PostgreSQL. Set `AI_SETTINGS_ENCRYPTION_KEY` to 32 random bytes encoded as 64 hex characters on every server instance. Generate a value with `openssl rand -hex 32`, then store it as a private Render environment variable. Losing or changing this key makes saved personal keys unreadable. Provider keys are never returned to the browser. Embeddings still use the service-configured provider, so a workspace API key changes generation and evidence review while embeddings continue through the configured Gemini, OpenAI, or Ollama service. Set `EMBEDDING_PROVIDER=openai` and `OPENAI_API_KEY` to use OpenAI embeddings. When embedding requests fail, the report records the provider, model, HTTP status and safe provider error detail, then falls back to text ranking followed by model reranking and citation review. Research jobs use a leased PostgreSQL queue in the same Neon database.

[render.oregon.yaml](render.oregon.yaml) describes the replacement US deployment. The original [render.yaml](render.yaml) is retained for the existing Singapore Blueprint; Render cannot change a service's region in place.

The web service and worker run together in one container, which suits a small portfolio demo. PostgreSQL preserves investigations and pending jobs across restarts. Watch the API health check and Gemini quotas after deployment.

After setting `GEMINI_API_KEY` on Render, run `VERITY_TEST_URL=https://your-service.onrender.com VERITY_TEST_OUTCOME=supports node scripts/check-hosted.mjs`, then repeat with `contradicts` and `inconclusive`. Each check creates one clearly labeled synthetic guest investigation and requires a source-linked quote with the expected stance. Set `VERITY_TEST_ONLINE=1` for a separate live scholarly search check.

Verity investigates a claim using scholarly sources and optional PDFs. A model proposes editable research questions. A durable worker retrieves source material, builds a hybrid search index, classifies passages, checks citations, and writes a source-linked report. Open **New investigation** to run the pipeline. The introductory TypeScript example is curated.

## Local development

Use Node.js 22.14+, Docker Compose, and Ollama. On this Mac the installed generation model is `gemma4:12b-mlx`. Set `OLLAMA_MODEL` in `.env` to a locally supported instruction model on other platforms. Start Ollama and install the configured models before investigating.

```sh
npm ci
npm run setup
docker compose up -d db
ollama pull all-minilm
ollama list
npm run dev
```

Ollama listens on port 11434. PostgreSQL with pgvector uses 55439. Open the address printed by Vite. To serve a compiled build run `npm run build && npm start` and open port 4173. To containerize the app on a host where the container can reach Ollama, run `docker compose --profile app up -d --build`. Named volumes preserve research and queued work across restarts. Set `COOKIE_SECURE=true` behind HTTPS.

Check the container at [Verity](http://127.0.0.1:4173/) or poll `GET /api/health` for database and queue readiness.

## Providers and evidence

Local mode uses Ollama for generation and embedding. To use Google's hosted Gemini API for service-default generation and retrieval embeddings, set `AI_PROVIDER=gemini`, `GEMINI_API_KEY`, `GEMINI_MODEL=gemini-3.5-flash-lite`, `EMBEDDING_PROVIDER=gemini` and `EMBEDDING_MODEL=gemini-embedding-001` on the server. To use OpenAI only for embeddings, set `EMBEDDING_PROVIDER=openai` and `OPENAI_API_KEY`. Workspace owners can configure a personal generation key in Account → AI provider settings. The model provider receives the claim and selected passage text, including selected text from uploads. OpenAlex and Crossref receive the scholarly search terms. Spaced-practice searches include up to two synonym variants; Google Scholar receives only the original query to control SerpApi use. Optional provider settings are in `.env.example`.

To include Google Scholar in online investigations, set `SERPAPI_API_KEY` in the server's `.env`. Restart the development server, or run `docker compose --profile app up -d app` for the containerized app. SerpApi receives the scholarly search terms. The worker combines Scholar titles and links with OpenAlex and Crossref results, resolves full text through Europe PMC, arXiv, OpenAlex-listed open PDF locations, and optionally Unpaywall when `UNPAYWALL_EMAIL` is configured. Only openly listed full text is fetched. Reports cite exact passages from full text, abstracts, or uploads and label the access level. The report's Research details section shows the source-to-finding funnel and independent source coverage. [SerpApi Google Scholar API](https://serpapi.com/google-scholar-api)

The worker records source access, full-text paragraphs where available through arXiv HTML or Europe PMC XML, indexed abstracts, and page numbers for uploaded PDF text. PDFs need a text layer. The browser extracts up to 60 pages per document. Every extracted chunk remains in the lexical search pool. To control embedding calls, the worker selects claim-relevant chunks across sources and embeds up to 160 by default (configurable from 80 to 320 with `GEMINI_PASSAGE_LIMIT` for Gemini). Text and vector rankings are fused, then up to 40 candidates are reranked and reviewed for claim-outcome relevance and citation entailment. The worker falls back to text ranking when embedding quota is unavailable and to hybrid order when reranking is unavailable. Each retained finding must contain a verbatim quote and pass a separate model review. The final synopsis is checked again. Human edits invalidate the earlier synopsis and create a report revision.

The Evaluation page shows estimated generation API cost for each completed investigation. Set `GEMINI_INPUT_USD_PER_MTOK` and `GEMINI_OUTPUT_USD_PER_MTOK` for the service Gemini model, or the `OPENAI_COMPATIBLE_*` rates for personal OpenAI, Kimi, and OpenRouter models. Set the rates to the model and billing tier in use. If rates are missing, that run is marked unpriced instead of borrowing Gemini pricing. The estimate includes recorded retry responses, reasoning tokens, and the planning request when its plan is first used. Local Ollama has no generation API fee. Search credits, hosting and electricity are outside the estimate.

## Jobs, accounts, and persistence

Express exposes cookie-scoped guest workspaces and password-based accounts. Register from the workspace footer to retain the guest's reports under an email login. Server records are scoped to the authenticated identity. PostgreSQL stores reports, uploaded text, indexed chunks, model provenance, revisions, retrieval snapshots, and leased research jobs. The worker is hosted in the server process and continues after the browser closes. Restarting the service resumes queued work. Local browser reports from the earlier viewer are available in guest mode.

## API

Use the same cookie jar across calls. Request and response bodies use JSON.

| Method | Path | Operation |
|---|---|---|
| GET | /api/account | Start guest session or get current account |
| GET | /api/health | Check database and queue readiness |
| POST | /api/account/register, /api/account/login, /api/account/logout | Manage account session |
| POST | /api/plan | Generate an editable plan or return HTTP 422 with a request to narrow the claim |
| POST | /api/research | Submit a claim alone for automatic planning, or an edited plan with uploads. Returns HTTP 202 |
| GET | /api/research | List owned sessions |
| GET | /api/research/:id | Retrieve a session and job status |
| GET | /api/research/:id/questions, /sources, /evidence, /report | Inspect research artifacts beneath the same session |
| GET | /api/research/:id/events | Stream status events |
| POST | /api/research/:id/stop, /retry | Stop or retry a run |
| GET | /api/research/:id/chunks/:chunkId | Inspect original retrieved context |
| PATCH | /api/research/:id/evidence/:evidenceId | Save a human review |
| GET | /api/evaluation | View run measurements and the benchmark |

## Evaluation

Run `npm test` for deterministic regression tests. With the local container running, `node scripts/check-service.mjs` exercises account ownership, job retry, inference, source grounding, report synthesis and human revision using a private synthetic workspace. Run `npm run evaluate` for measured hybrid retrieval across 50 controlled cases and live stance/citation checks on five supplied passages. Add `-- --full` to evaluate model output on all 50. The Evaluation page displays the saved benchmark and real investigation measurements.

Run `node --env-file=.env scripts/check-worker-recovery.mjs` with the local database running to verify recovery after killing a worker mid-investigation. This check starts its own worker and uses a separate queue with a deterministic model fixture.

The bundled fictional observations have explicit expected labels and never appear in user reports. They measure controlled behavior. A separate SciFact benchmark uses 50 independently annotated development claims from 50 distinct publications, balanced equally between support and contradiction. Retrieval is measured within this passage pool. The short run classifies ten annotated passages, five from each class. These measurements cover the reference set and do not measure accuracy over the open web.

To reproduce the SciFact measurements, download the official data archive, extract the selected records locally, and run the same evaluator. Results contain identifiers and scores. [SciFact research repository](https://github.com/allenai/scifact)

```sh
curl -fL https://scifact.s3-us-west-2.amazonaws.com/release/latest/data.tar.gz -o /tmp/verity-scifact.tar.gz
python3 evaluation/scifact.py /tmp/verity-scifact.tar.gz /tmp/verity-reference.json
npm run evaluate -- --dataset=/tmp/verity-reference.json --scifact
npm run evaluate -- --dataset=/tmp/verity-reference.json --scifact --compare-reranking
```

The comparison runs both ranking methods over the same candidate pool and records recall@3 for the first ten claims. Add `--full` to compare all cases.

Passage reviewers can also grade original AI findings in the workspace. Evaluation reports citation precision, unsupported finding rate and stance agreement over those judgments. To use a separately reviewed set, pass `-- --dataset=/absolute/path/cases.json --full`. Each row has a unique id, topic, claim, passage and expected stance (supports, contradicts, inconclusive or absent). Exact quote rate measures text alignment. It cannot establish semantic correctness by itself.
