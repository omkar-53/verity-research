# Verity

Verity is a claim research assistant for exploring a question with scholarly papers. It finds publications, looks for accessible text, and uses AI to connect quoted passages to the question. Each report links back to its sources so the reader can check the evidence.

[Open the live demo](https://verity-research-us.onrender.com/) · [How the hosted demo was checked](docs/hosted-verification-2026-12-08.md)

## What happens in a research run

1. Enter a claim and review the research questions suggested by the model.
2. Search OpenAlex and Crossref, with Google Scholar available when SerpApi is configured.
3. Retrieve open full text or abstracts where available. You can also attach PDFs.
4. Search the collected text with embeddings and regular text search. AI helps rank and review passages.
5. Get a report with quotes, source links, evidence labels, and notes about gaps in the available research.

The app stores reports in PostgreSQL. Workspaces can use the service default or connect a personal Gemini, OpenAI, Kimi, or OpenRouter API key for research planning and evidence review. Personal keys are encrypted on the server and never returned to the browser. Its results are a starting point for reading, so check the cited papers before relying on them.

## Python research engine

The optional FastAPI engine runs research stages through the existing Node worker. See the [setup guide](research_engine/README.md) and [engineering journal](research_engine/ENGINEERING_JOURNAL.md) for decisions and measured results.

## Run it locally

You need Node.js 22.14 or newer and Docker Desktop with Compose. A Gemini API key is needed for AI research.

```sh
npm ci
npm run setup
docker compose up -d db
```

Add your Gemini key to the private `.env` file as `GEMINI_API_KEY`. To let workspaces save personal provider keys, set `AI_SETTINGS_ENCRYPTION_KEY` to a random 32-byte value. Generate one with `openssl rand -hex 32`. Then start the app:

```sh
npm run dev
```

Open the local address printed by Vite. Keep `.env` private; it is ignored by Git. To run the checks and make a production build:

```sh
npm test
npm run test:e2e
npm run build
```

The Playwright smoke tests check claim-form validation and the research-library route in a real browser. They use the live demo by default; set `PLAYWRIGHT_BASE_URL` to test another running instance.

## Main tools

- React and TypeScript for the interface
- Node.js and Express for the API and background research jobs
- PostgreSQL with pgvector and full-text search for saved reports and passage retrieval
- Gemini for research planning, passage review, and embeddings
- Optional workspace API keys for Gemini, OpenAI, Kimi, or OpenRouter model generation
- OpenAlex and Crossref for publication discovery; SerpApi can add Google Scholar results
- Europe PMC, arXiv, open-access links, and optional Unpaywall for locating available paper text
- Render and Neon for the hosted demo

## Things to keep in mind

- Some papers are paywalled or have no abstract, so the amount of usable evidence varies by claim.
- A source record is not the same as a relevant passage. The report shows what text was available and what the model used.
- Model labels can be wrong. Check the quoted passage and publication before relying on a finding.
- The demo has request limits and uses a small hosted service; long investigations may take time.

More detail about configuration, API routes, retrieval, and evaluation is in [the technical notes](docs/technical-notes.md). The [evaluation page](https://verity-research-us.onrender.com/#evaluation) explains the project’s benchmark and its limits.
