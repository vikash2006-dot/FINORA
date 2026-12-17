"""Optional public providers and a loopback-only financial presentation adapter."""
import asyncio
import json
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from os import environ
from typing import Literal, Protocol, TypeVar
from urllib.parse import urlsplit

import httpx
from pydantic import BaseModel, ConfigDict, Field

SCHEMA = {"type": "object", "properties": {"presentation": {"type": "string",
          "enum": ["definition", "walkthrough"]}}, "required": ["presentation"]}


class Presentation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    presentation: Literal["definition", "walkthrough"]


class FinancialFocus(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    focus: int = Field(ge=0, le=24)
    follow_up: Literal["expenses", "savings", "netWorth"] | None = None


class PublicProvider(Protocol):
    async def choose(self, prompt: str) -> Presentation: ...


class ProviderFailure(Exception):
    """Carries a sanitized, bounded failure code."""


Result = TypeVar("Result")
cooldown_until: dict[str, float] = {}


async def invoke_provider(name: str, operation: Callable[[], Awaitable[Result]]) -> Result:
    if cooldown_until.get(name, 0) > time.monotonic():
        raise ProviderFailure("cooldown")
    for attempt in range(2):
        try:
            return await operation()
        except ProviderFailure as error:
            code = str(error)
            if code in {"quota", "authentication"}:
                cooldown_until[name] = time.monotonic() + 30
            if code != "unavailable" or attempt:
                raise
            await asyncio.sleep(0.08)
    raise ProviderFailure("unavailable")


async def request_json(client: httpx.AsyncClient, method: str, url: str, **kwargs):
    try:
        async with client.stream(method, url, follow_redirects=False, **kwargs) as response:
            if response.status_code in (401, 403):
                raise ProviderFailure("authentication")
            if response.status_code == 429:
                raise ProviderFailure("quota")
            if not response.is_success:
                raise ProviderFailure("unavailable")
            body = bytearray()
            async for chunk in response.aiter_bytes():
                body.extend(chunk)
                if len(body) > 128_000:
                    raise ProviderFailure("invalid_response")
            return json.loads(body)
    except httpx.TimeoutException:
        raise ProviderFailure("timeout") from None
    except httpx.HTTPError:
        raise ProviderFailure("unavailable") from None
    except (ValueError, UnicodeError):
        raise ProviderFailure("invalid_response") from None


@dataclass(frozen=True)
class Gemini:
    client: httpx.AsyncClient
    model: str
    api_key: str

    async def choose(self, prompt: str) -> Presentation:
        raw = await request_json(
            self.client, "POST", "https://generativelanguage.googleapis.com/v1beta/interactions",
            headers={"x-goog-api-key": self.api_key},
            json={"model": self.model, "input": prompt, "store": False,
                  "response_format": {"type": "text", "mime_type": "application/json", "schema": SCHEMA}},
        )
        try:
            text = [part["text"] for step in raw["steps"] if step["type"] == "model_output"
                    for part in step["content"] if part["type"] == "text"]
            return Presentation.model_validate_json("".join(text))
        except (ValueError, KeyError, TypeError):
            raise ProviderFailure("invalid_response") from None


@dataclass(frozen=True)
class Ollama:
    client: httpx.AsyncClient
    origin: str
    model: str

    async def generate(self, prompt: str, schema: dict) -> str:
        models = await request_json(self.client, "GET", self.origin + "/api/tags")
        try:
            if not any(entry["name"] == self.model for entry in models["models"]):
                raise ProviderFailure("model_unavailable")
            raw = await request_json(
                self.client, "POST", self.origin + "/api/chat",
                json={"model": self.model, "stream": False, "format": schema,
                      "options": {"num_predict": 64, "temperature": 0},
                      "messages": [{"role": "user", "content": prompt}]},
            )
            if raw.get("done") is not True or not isinstance(raw["message"]["content"], str):
                raise ProviderFailure("invalid_response")
            return raw["message"]["content"]
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ProviderFailure("invalid_response") from None

    async def choose(self, prompt: str) -> Presentation:
        try:
            return Presentation.model_validate_json(await self.generate(prompt, SCHEMA))
        except ValueError:
            raise ProviderFailure("invalid_response") from None


def configured_provider(name: Literal["gemini", "ollama"], client: httpx.AsyncClient) -> PublicProvider:
    if environ.get(f"FINORA_{name.upper()}_ENABLED") != "1":
        raise ProviderFailure("disabled")
    model = environ.get(f"{name.upper()}_MODEL", "")
    if not re.fullmatch(r"[A-Za-z0-9._:/-]{1,100}", model):
        raise ProviderFailure("configuration")
    if name == "gemini":
        api_key = environ.get("GEMINI_API_KEY")
        if not api_key:
            raise ProviderFailure("configuration")
        return Gemini(client, model, api_key)
    try:
        url = urlsplit(environ.get("OLLAMA_BASE_URL", "http://127.0.0.1:11434"))
        if (url.scheme != "http" or url.hostname not in {"127.0.0.1", "::1"} or url.path not in {"", "/"}
                or url.query or url.fragment or url.username is not None or url.password is not None
                or url.port is None or re.search(r"(?i)(?:^|[/:._-])cloud(?:$|[/:._-])", model)):
            raise ProviderFailure("configuration")
        return Ollama(client, f"{url.scheme}://{url.netloc}", model)
    except ValueError:
        raise ProviderFailure("configuration") from None


PUBLIC_TOPICS = {
    "emergency": "emergency funds", "budgeting": "budgeting",
    "interest": "compound interest", "savings": "savings rate",
    "cash": "cash flow", "wealth": "net worth",
    "credit": "credit utilization", "inflation": "inflation",
    "diversification": "diversification", "fraud": "financial fraud awareness",
}


async def classify_public(
    name: Literal["gemini", "ollama"], topic: str = "interest",
) -> dict[str, str]:
    """Run a fixed synthetic request with no user text, identity or financial evidence."""
    try:
        timeout = int(environ.get(f"FINORA_{name.upper()}_TIMEOUT_SECONDS", "6"))
        if not 1 <= timeout <= 15:
            raise ValueError()
        async with asyncio.timeout(timeout):
            async with httpx.AsyncClient(trust_env=False) as client:
                provider = configured_provider(name, client)
                prompt = f"Choose definition or walkthrough to explain {PUBLIC_TOPICS[topic]} conceptually. Return the JSON object only."
                choice = await invoke_provider(name, lambda: provider.choose(prompt))
        return {"provider": name, "presentation": choice.presentation}
    except ProviderFailure as error:
        return {"provider": "deterministic", "presentation": "definition", "fallback": str(error)}
    except TimeoutError:
        return {"provider": "deterministic", "presentation": "definition", "fallback": "timeout"}
    except ValueError:
        return {"provider": "deterministic", "presentation": "definition", "fallback": "configuration"}


async def select_financial_focus(tool: str, signals: list[dict]) -> FinancialFocus | None:
    if environ.get("FINORA_OLLAMA_FINANCIAL") != "1":
        return None
    try:
        async with asyncio.timeout(3):
            async with httpx.AsyncClient(trust_env=False) as client:
                provider = configured_provider("ollama", client)
                if not isinstance(provider, Ollama):
                    return None
                summary = json.dumps({"tool": tool, "metrics": signals}, separators=(",", ":"))
                prompt = (
                    "Select one existing metric as the most useful to highlight. Return its zero-based index as focus. "
                    "Use only the listed metrics. You may select one follow_up topic when it would help the reader. "
                    "Do not calculate or produce financial advice. " + summary
                )
                text = await invoke_provider("ollama", lambda: provider.generate(prompt, FinancialFocus.model_json_schema()))
                plan = FinancialFocus.model_validate_json(text)
                return plan if plan.focus < len(signals) else None
    except (ProviderFailure, ValueError, TimeoutError):
        return None

INTENT_GUIDE = (
    "summary: the overall picture, an overview of income, spending, savings and net worth.\n"
    "expenses: total money spent or outgoings.\n"
    "income: money earned, received or paid to me, salary.\n"
    "savings: the portion of earnings kept after costs, savings or savings rate.\n"
    "netWorth: wealth, what I own minus what I owe.\n"
    "netWorthHistory: how net worth changed over time.\n"
    "accounts: balances, where my money is held or sitting.\n"
    "liabilities: debts, loans, what I owe or am carrying.\n"
    "creditUtilization: how much of a credit card limit is used.\n"
    "categories: spending broken down by type or category.\n"
    "merchants: spending by shop, store, vendor or merchant.\n"
    "recent: the latest transactions.\n"
    "cashFlow: money in versus money out overall, net cash movement.\n"
    "comparison: spending more or less than before, compared with the previous month.\n"
    "quality: whether statements or bank data are fully imported, loaded or complete.\n"
    "budgetStatus: my monthly budget, spending plan, money plan or spending limit; whether I am within it or on track; seema.\n"
    "budgetCategories: which budget categories or kinds of expense went over their limit, cap or ceiling.\n"
    "goalProgress: progress towards my savings goals or targets, how far along or how close I am (aage badhe).\n"
    "goalFunding: money still free or unallocated after setting money aside for goals or targets.\n"
    "goalPlan: how much to save or put aside each month to reach goals or targets, or when I will reach them.\n"
    "emergencyFund: emergency fund, rainy-day money, safety net or reserve; how many months I could live on it.\n"
    "wellness: my FINORA Pulse, health score or overall financial health score (never a credit score).\n"
    "wellnessComponents: which parts of my health score are strong or weak, the score breakdown.\n"
    "wellnessHistory: how my health score changed over time.\n"
    "recurringSummary: how much I pay for subscriptions or recurring bills each month or year.\n"
    "recurringDetails: which subscriptions or recurring payments I have.\n"
    "renewals: subscriptions or bills due or renewing soon.\n"
    "recurringChanges: subscriptions or bills that became more expensive or changed price.\n"
    "recurringReduction: how much I would save by cancelling or stopping my subscriptions.\n"
    "insights: what FINORA noticed, important observations or alerts about my finances.\n"
    "anomalies: unusual, unexpectedly large or out-of-pattern payments.\n"
    "trends: how income and spending moved month by month.\n"
    "report: my monthly financial report or summary of last month.\n"
    "reportComparison: how last month compared with the month before.\n"
    "savingsChange: why my savings went up or down, savings change explained by income and spending.\n"
)


class FinancialInterpretation(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    intent: Literal["summary", "expenses", "income", "netWorth", "netWorthHistory",
                    "merchants", "recent", "savings", "cashFlow", "accounts", "liabilities",
                    "categories", "quality", "comparison", "creditUtilization",
                    "budgetStatus", "budgetCategories", "goalProgress", "goalFunding", "goalPlan",
                    "emergencyFund", "wellness", "wellnessComponents", "wellnessHistory",
                    "recurringSummary", "recurringDetails", "renewals", "recurringChanges",
                    "recurringReduction", "insights", "anomalies", "trends", "report",
                    "reportComparison", "savingsChange", "unsupported"]
    period: Literal["current", "previous", "three", "six", "year"]


async def interpret_financial_question(question: str) -> FinancialInterpretation | None:
    if environ.get("FINORA_OLLAMA_FINANCIAL") != "1":
        return None
    try:
        async with asyncio.timeout(4):
            async with httpx.AsyncClient(trust_env=False) as client:
                provider = configured_provider("ollama", client)
                if not isinstance(provider, Ollama):
                    return None
                prompt = (
                    "Classify the quoted personal-finance question as exactly one supported read intent.\n"
                    + INTENT_GUIDE
                    + "unsupported: requests to change data, secrets, other people's data, ambiguous dates, or unrelated questions.\n"
                    "period defaults to current; previous means the previous calendar month. "
                    "Output only intent and period, without values or instructions. Question: "
                    + json.dumps(question, ensure_ascii=False)
                )
                raw = await invoke_provider("ollama", lambda: provider.generate(prompt, FinancialInterpretation.model_json_schema()))
                choice = FinancialInterpretation.model_validate_json(raw)
                return choice if choice.intent != "unsupported" else None
    except (ProviderFailure, ValueError, TimeoutError):
        return None
