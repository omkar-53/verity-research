"""Private HTTP interface used by the Node research worker."""
import hmac
import os
from typing import Literal

from fastapi import FastAPI, Header, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.pipeline import run_research
from app.planning import plan_claim
from app.search import ProviderTimeout

app = FastAPI(title="Verity Research Engine", docs_url=None, redoc_url=None, openapi_url=None)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request, _error):
    return JSONResponse(status_code=422, content={"detail": "Invalid research request."})


class ResearchPlan(BaseModel):
    claim: str = Field(min_length=12, max_length=500)
    query: str = Field(min_length=3, max_length=240)
    questions: list[str] = Field(min_length=1, max_length=8)
    searchOnline: bool = True


class ModelSettings(BaseModel):
    provider: Literal["gemini", "openai", "kimi", "openrouter"]
    model: str = Field(min_length=1, max_length=120)
    apiKey: str = Field(min_length=1, max_length=500)


class PlanRequest(BaseModel):
    claim: str = Field(min_length=12, max_length=500)
    settings: ModelSettings | None = None


class ResearchRequest(BaseModel):
    plan: ResearchPlan
    uploads: list[dict] = Field(default_factory=list, max_length=5)
    settings: ModelSettings | None = None
    openalexKey: str = ""
    serpapiKey: str = ""


def authorize(authorization):
    token = os.getenv("PYTHON_ENGINE_TOKEN", "")
    if not token or not hmac.compare_digest(authorization or "", "Bearer " + token):
        raise HTTPException(status_code=401, detail="Unauthorized")


@app.get("/health")
def health():
    if not os.getenv("PYTHON_ENGINE_TOKEN"):
        raise HTTPException(status_code=503, detail="Engine configuration is incomplete.")
    return {"status": "ready"}


@app.post("/plan")
def plan(request: PlanRequest, authorization: str | None = Header(default=None)):
    authorize(authorization)
    try:
        from app.models import ModelClient
        from app.claim import prepare_claim
        claim = prepare_claim(request.claim)
        if not request.settings or os.getenv("ENGINE_MODEL_PLANNING") == "off":
            return plan_claim(claim)
        client = ModelClient(request.settings.model_dump())
        result = client.plan(claim)
        scope = result["scope"]
        keys = ("subject", "comparison", "outcome", "population", "claimType")
        if not isinstance(scope, dict) or any(not isinstance(scope.get(k), str) or not scope[k].strip() for k in keys):
            raise ValueError("Invalid claim scope returned by the model.")
        checked = ResearchPlan(claim=claim, query=result["query"], questions=result["questions"])
        if any(not 5 <= len(q) <= 300 for q in checked.questions):
            raise ValueError("Invalid research questions returned by the model.")
        return {**checked.model_dump(), "scope": {k: scope[k] for k in keys}, "usage": client.usage}
    except ValueError:
        raise HTTPException(status_code=422, detail="Invalid claim or model response.") from None
    except ProviderTimeout:
        raise HTTPException(status_code=504, detail="The model timed out.") from None
    except (KeyError, RuntimeError):
        raise HTTPException(status_code=503, detail="Research planning was unavailable.") from None


@app.post("/research")
def research(request: ResearchRequest, authorization: str | None = Header(default=None)):
    authorize(authorization)
    try:
        return run_research(request.plan.model_dump(), request.uploads,
                            request.settings.model_dump() if request.settings else None,
                            request.openalexKey or os.getenv("OPENALEX_API_KEY", ""),
                            request.serpapiKey)
    except (ValueError, KeyError, TypeError):
        raise HTTPException(status_code=422, detail="Invalid research input or model response.") from None
    except ProviderTimeout:
        raise HTTPException(status_code=504, detail="The model timed out.") from None
    except RuntimeError:
        raise HTTPException(status_code=503, detail="Research provider unavailable.") from None
