# Run the Python engine

The engine is a private FastAPI service used by Verity's Node worker. See the [engineering journal](ENGINEERING_JOURNAL.md) for the stage decisions, benchmark results and limitations.

## VS Code

Open the repository root. Create the Python environment and install dependencies.

```sh
python3 -m venv research_engine/.venv
research_engine/.venv/bin/python -m pip install -r research_engine/requirements.txt
```

In VS Code select the interpreter at `research_engine/.venv/bin/python` using **Python: Select Interpreter**. On Windows the interpreter is under `.venv/Scripts/python.exe`. Set `PYTHON_EXECUTABLE` to that path if using the combined launcher on Windows.

The existing app requires its normal PostgreSQL configuration and a model key configured through the account settings or private `.env`.

```sh
npm run dev:python
```

This starts Vite and the Python service on localhost. The launcher generates a temporary service token and passes it to both processes. Open the address printed by Vite. To enable web discovery, set `PYTHON_ENGINE_WEB_SEARCH=true` with a private SerpApi key. To enable Gemini embeddings, set `ENGINE_EMBEDDINGS=gemini` and configure a Gemini key for embeddings in the service environment.

## Explore a stage

```sh
cd research_engine
.venv/bin/python main.py
.venv/bin/python search.py "remote work employee productivity"
.venv/bin/python -m unittest discover -s tests -v
```

The search command calls OpenAlex. The complete research endpoint needs a model key for extraction and review.

## Separate service

Run Uvicorn from the `research_engine` directory with a private `PYTHON_ENGINE_TOKEN` in the environment. Configure the same token and the service URL as `PYTHON_ENGINE_URL` for Node. Use a private network and TLS across hosts.

For Docker Compose, the optional `python` profile builds the engine. Set a random `PYTHON_ENGINE_TOKEN` and `PYTHON_ENGINE_URL=http://python-engine:8001` in your private `.env`, then run

```sh
docker compose --profile python --profile app up --build
```

The Python container has no published host port. Hosted deployment requires a separate private service and matching environment settings. Existing deployments keep using Node until configured.

## Render deployment

The root Docker image runs the Python engine on loopback alongside the Node web server. Node generates the internal service token at startup. The existing Render service and database configuration are sufficient. Its public `/api/health` reports the active engine. Set `VERITY_RESEARCH_ENGINE=node` on Render and redeploy to fall back to the Node pipeline.

The bundled service uses local claim planning by default. It keeps discovered papers and any checked findings when the model cannot complete evidence review. Reports include a warning for incomplete review.
