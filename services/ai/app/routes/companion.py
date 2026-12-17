"""Private, signed presentation of already-authorized evidence."""
import hashlib
import hmac
import json
import asyncio
import re
import time
import unicodedata
from os import environ
from typing import Literal
from uuid import UUID
from urllib.parse import urlsplit

import httpx

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.providers.companion import classify_public, interpret_financial_question, select_financial_focus

router = APIRouter(prefix="/internal/companion")


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Metric(Strict):
    label: str = Field(min_length=1, max_length=180)
    value: str = Field(pattern=r"^-?[0-9]{1,20}\.[0-9]{2}$")
    unit: Literal["percent", "percentage_points", "months", "score", "count"] | None = None


class Period(Strict):
    from_date: str = Field(alias="from", pattern=r"^\d{4}-\d{2}-\d{2}$")
    to: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


class ImportCount(Strict):
    state: Literal["uploaded", "processing", "failed", "needs_mapping", "review", "posting", "posted", "reversed", "cancelled"]
    count: int = Field(ge=0)


class Evidence(Strict):
    owner: UUID
    request_id: UUID
    scope: Literal["present_financial_evidence"]
    metrics: list[Metric] = Field(max_length=25)
    period: Period | None = None
    imports: list[ImportCount] | None = Field(default=None, max_length=12)


class Education(Strict):
    request_id: UUID
    scope: Literal["present_public_education"]
    topic: Literal["emergency", "budgeting", "interest", "savings", "cash", "wealth",
                   "credit", "inflation", "diversification", "fraud"]


class Probe(Strict):
    request_id: UUID
    scope: Literal["probe_public_provider"]
    provider: Literal["gemini", "ollama"]


class Orchestration(Strict):
    request_id: UUID
    tool: str = Field(min_length=1, max_length=40, pattern=r"^[A-Za-z]+$")


class MetricSignal(Strict):
    unit: Literal["INR", "percent", "percentage_points", "months", "score", "count"]
    direction: Literal["negative", "zero", "positive"]


class FinancialPlan(Strict):
    request_id: UUID
    tool: Literal["summary", "expenses", "income", "netWorth", "netWorthHistory", "merchants",
                  "recent", "savings", "cashFlow", "accounts", "liabilities", "categories",
                  "quality", "comparison", "spendingEntity", "accountEntity", "creditUtilization",
                  "accountHistory", "savingsHistory", "interestPaid", "spendingChange", "recentExpenses",
                  "budgetStatus", "budgetCategories", "goalProgress", "goalFunding", "goalPlan", "emergencyFund",
                  "wellness", "wellnessComponents", "wellnessHistory", "recurringSummary", "recurringDetails",
                  "renewals", "recurringChanges", "recurringReduction", "insights", "anomalies", "trends",
                  "report", "reportComparison", "savingsChange"]
    signals: list[MetricSignal] = Field(min_length=1, max_length=25)


async def verify(request: Request, model):
    secret = environ.get("FINORA_COMPANION_INTERNAL_KEY", "")
    stamp = request.headers.get("x-finora-time", "")
    signature = request.headers.get("x-finora-signature", "")
    if (not re.fullmatch(r"[a-fA-F0-9]{64}", secret)
            or not re.fullmatch(r"[0-9]{10}", stamp)
            or abs(time.time() - int(stamp)) > 25
            or not re.fullmatch(r"[a-f0-9]{64}", signature)):
        raise HTTPException(401, "Invalid service credential")
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > 16_384:
            raise HTTPException(413, "Request too large")
    prefix = f"finora-api\nfinora-ai\nPOST\n{request.url.path}\n{stamp}\n".encode()
    digest = hmac.new(bytes.fromhex(secret), prefix + bytes(body), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(digest, signature):
        raise HTTPException(401, "Invalid service credential")
    try:
        item = model.model_validate_json(bytes(body))
    except ValidationError:
        raise HTTPException(400, "Invalid request") from None
    now = time.monotonic()
    used = request.app.state.companion_replay
    for key, expiry in list(used.items()):
        if expiry <= now:
            del used[key]
    if item.request_id in used:
        raise HTTPException(409, "Request already processed")
    if len(used) >= 4096:
        raise HTTPException(429, "Service busy")
    used[item.request_id] = now + 55
    return item


async def until_disconnect(request: Request, operation):
    async def disconnected():
        while True:
            if (await request.receive())["type"] == "http.disconnect":
                return

    work = asyncio.create_task(operation)
    disconnect = asyncio.create_task(disconnected())
    try:
        completed, _ = await asyncio.wait(
            {work, disconnect}, return_when=asyncio.FIRST_COMPLETED,
        )
        if disconnect in completed:
            raise HTTPException(499, "Request disconnected")
        return work.result()
    finally:
        for task in (work, disconnect):
            if not task.done():
                task.cancel()
        await asyncio.gather(work, disconnect, return_exceptions=True)


async def send_tool(packet: dict):
    try:
        target = urlsplit(environ.get("FINORA_COMPANION_CALLBACK_URL", "http://127.0.0.1:4000"))
        if (
            target.scheme not in {"http", "https"}
            or target.hostname not in {"localhost", "127.0.0.1", "api"}
            or target.username is not None
            or target.password is not None
            or target.path not in {"", "/"}
            or target.query
            or target.fragment
        ):
            raise ValueError("Invalid callback origin")
        path = "/api/v1/internal/companion/tool"
        stamp = str(int(time.time()))
        body = json.dumps(packet, separators=(",", ":")).encode()
        prefix = f"finora-ai\nfinora-api\nPOST\n{path}\n{stamp}\n".encode()
        key = bytes.fromhex(environ["FINORA_COMPANION_INTERNAL_KEY"])
        signature = hmac.new(key, prefix + body, hashlib.sha256).hexdigest()
        async with httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=6) as client:
            response = await client.post(
                f"{target.scheme}://{target.netloc}{path}",
                content=body,
                headers={
                    "content-type": "application/json",
                    "x-finora-time": stamp,
                    "x-finora-signature": signature,
                },
            )
        response.raise_for_status()
    except (ValueError, httpx.HTTPError):
        raise HTTPException(502, "Financial tool unavailable") from None


@router.post("/orchestrate")
async def orchestrate(request: Request):
    item = await verify(request, Orchestration)
    await until_disconnect(request, send_tool(item.model_dump(mode="json")))
    return {"requestId": item.request_id}


class BatchOrchestration(Strict):
    request_id: UUID
    # Bounded multi-step workflows: at most 8 signed tool calls per request.
    calls: list[Orchestration] = Field(min_length=2, max_length=8)


@router.post("/orchestrate-batch")
async def orchestrate_batch(request: Request):
    item = await verify(request, BatchOrchestration)
    identifiers = {call.request_id for call in item.calls}
    if len(identifiers) != len(item.calls) or item.request_id in identifiers:
        raise HTTPException(400, "Invalid tool capabilities")
    try:
        async with asyncio.timeout(10):
            for call in item.calls:
                await until_disconnect(request, send_tool({**call.model_dump(mode="json"), "parent_id": str(item.request_id)}))
    except TimeoutError:
        raise HTTPException(504, "Financial tools timed out") from None
    return {"requestId": item.request_id}


class Interpretation(Strict):
    request_id: UUID
    question: str = Field(min_length=5, max_length=220)


@router.post("/interpret")
async def interpret(request: Request):
    item = await verify(request, Interpretation)
    if (any(not (char.isalpha() or char.isspace() or char in "?.,'’-") and
            not unicodedata.category(char).startswith("M") for char in item.question)):
        raise HTTPException(400, "Invalid question")
    if request.app.state.companion_probe.locked():
        raise HTTPException(429, "Service busy")
    async with request.app.state.companion_probe:
        result = await until_disconnect(request, interpret_financial_question(item.question))
    if result is None:
        raise HTTPException(422, "Question could not be interpreted")
    return {"requestId": item.request_id, **result.model_dump()}


@router.post("/plan")
async def plan(request: Request):
    item = await verify(request, FinancialPlan)
    if request.app.state.companion_probe.locked():
        raise HTTPException(429, "Service busy")
    async with request.app.state.companion_probe:
        result = await until_disconnect(
            request, select_financial_focus(item.tool, [signal.model_dump() for signal in item.signals]),
        )
    if result is None:
        raise HTTPException(503, "Financial presentation unavailable")
    return {"requestId": item.request_id, **result.model_dump(exclude_none=True)}


@router.post("/evidence")
async def render(request: Request):
    item = await verify(request, Evidence)
    return {
        "requestId": item.request_id,
        "engine": "deterministic",
        "evidenceIds": [f"{item.request_id}:{index}" for index in range(len(item.metrics))],
    }


@router.post("/provider-probe")
async def probe(request: Request):
    item = await verify(request, Probe)
    if request.app.state.companion_probe.locked():
        raise HTTPException(429, "Service busy")
    async with request.app.state.companion_probe:
        return await until_disconnect(request, classify_public(item.provider))


@router.post("/education")
async def education(request: Request):
    item = await verify(request, Education)
    if request.app.state.companion_probe.locked():
        return {"provider": "deterministic", "presentation": "definition"}
    async with request.app.state.companion_probe:
        try:
            async with asyncio.timeout(9):
                for provider in ("ollama", "gemini"):
                    result = await until_disconnect(request, classify_public(provider, item.topic))
                    if result["provider"] == provider:
                        return {key: result[key] for key in ("provider", "presentation")}
        except TimeoutError:
            pass
    return {"provider": "deterministic", "presentation": "definition"}
