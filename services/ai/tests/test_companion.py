import asyncio
import hashlib
import hmac
import json
import time
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.providers.companion import Gemini, Ollama, ProviderFailure, configured_provider

KEY = "ab" * 32
PATH = "/internal/companion/evidence"


def signed(path, packet, *, stamp=None, audience="finora-ai"):
    stamp = str(int(time.time()) if stamp is None else stamp)
    body = json.dumps(packet).encode()
    message = f"finora-api\n{audience}\nPOST\n{path}\n{stamp}\n".encode() + body
    digest = hmac.new(bytes.fromhex(KEY), message, hashlib.sha256).hexdigest()
    return {"content": body, "headers": {"x-finora-time": stamp, "x-finora-signature": digest}}


def packet():
    return {"request_id": str(uuid4()), "owner": str(uuid4()),
            "scope": "present_financial_evidence",
            "metrics": [{"label": "Net worth", "value": "45500.00"}]}


def test_evidence_one_time_and_results_derive_only_ids(monkeypatch):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    client = TestClient(create_app())
    evidence = packet()
    arguments = signed(PATH, evidence)
    response = client.post(PATH, **arguments)
    assert response.json() == {"requestId": evidence["request_id"], "engine": "deterministic",
                               "evidenceIds": [evidence["request_id"] + ":0"]}
    assert client.post(PATH, **arguments).status_code == 409


@pytest.mark.parametrize("change", ["expired", "audience", "tampered", "foreign_field", "mutation", "fraction"])
def test_rejects_invalid_capabilities(monkeypatch, change):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    evidence = packet()
    if change == "foreign_field":
        evidence["user_id"] = str(uuid4())
    if change == "mutation":
        evidence["scope"] = "post_transaction"
    if change == "fraction":
        evidence["metrics"][0]["value"] = "45500.001"
    args = signed(PATH, evidence, stamp=int(time.time()) - 60 if change == "expired" else None,
                  audience="different-service" if change == "audience" else "finora-ai")
    if change == "tampered":
        args["content"] += b" "
    response = TestClient(create_app()).post(PATH, **args)
    assert response.status_code == (401 if change in {"expired", "audience", "tampered"} else 400)


@pytest.mark.parametrize("status,code", [(401, "authentication"), (429, "quota"), (503, "unavailable"), (302, "unavailable")])
def test_gemini_failure_codes_hide_response(status, code):
    async def run():
        def respond(request):
            assert request.url.host == "generativelanguage.googleapis.com"
            assert request.headers["x-goog-api-key"] == "synthetic"
            return httpx.Response(status, text="provider error detail")
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            with pytest.raises(ProviderFailure, match=f"^{code}$"):
                await Gemini(client, "configured-model", "synthetic").choose("Public prompt")
    asyncio.run(run())


def test_gemini_and_ollama_structured_output():
    async def run():
        def respond(request):
            if request.url.path == "/v1beta/interactions":
                body = json.loads(request.content)
                assert body["store"] is False
                return httpx.Response(200, json={"steps": [{"type": "model_output", "content": [
                    {"type": "text", "text": '{"presentation":"definition"}'}]}]})
            if request.url.path == "/api/tags":
                return httpx.Response(200, json={"models": [{"name": "local:small"}]})
            assert request.url.path == "/api/chat"
            assert json.loads(request.content)["stream"] is False
            return httpx.Response(200, json={"done": True, "message": {
                "content": '{"presentation":"walkthrough"}'}})
        async with httpx.AsyncClient(transport=httpx.MockTransport(respond)) as client:
            assert (await Gemini(client, "configured-model", "synthetic").choose("Public")).presentation == "definition"
            assert (await Ollama(client, "http://127.0.0.1:11434", "local:small").choose("Public")).presentation == "walkthrough"
            with pytest.raises(ProviderFailure, match="model_unavailable"):
                await Ollama(client, "http://127.0.0.1:11434", "missing:small").choose("Public")
    asyncio.run(run())


def test_ollama_blocks_remote_and_cloud_configuration(monkeypatch):
    monkeypatch.setenv("FINORA_OLLAMA_ENABLED", "1")
    for origin, model in [("http://example.com:11434", "local:small"),
                          ("http://127.0.0.1:11434", "example:cloud")]:
        monkeypatch.setenv("OLLAMA_BASE_URL", origin)
        monkeypatch.setenv("OLLAMA_MODEL", model)
        with pytest.raises(ProviderFailure, match="configuration"):
            configured_provider("ollama", None)


def test_probe_fallback_never_forwards_user_payload(monkeypatch):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    monkeypatch.delenv("FINORA_GEMINI_ENABLED", raising=False)
    path = "/internal/companion/provider-probe"
    args = {"request_id": str(uuid4()), "scope": "probe_public_provider", "provider": "gemini"}
    client = TestClient(create_app())
    assert client.post(path, **signed(path, args)).json()["fallback"] == "disabled"
    args.update(request_id=str(uuid4()), account_balance="145000.00")
    assert client.post(path, **signed(path, args)).status_code == 400


def test_education_fallback_accepts_only_fixed_topic(monkeypatch):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    monkeypatch.delenv("FINORA_GEMINI_ENABLED", raising=False)
    monkeypatch.delenv("FINORA_OLLAMA_ENABLED", raising=False)
    path = "/internal/companion/education"
    client = TestClient(create_app())
    args = {"request_id": str(uuid4()), "scope": "present_public_education", "topic": "interest"}
    response = client.post(path, **signed(path, args))
    assert response.json() == {"provider": "deterministic", "presentation": "definition"}
    for update in ({"question": "unsupported free text"}, {"topic": "unsupported"}):
        packet = {**args, **update, "request_id": str(uuid4())}
        assert client.post(path, **signed(path, packet)).status_code == 400


def test_education_chooses_second_provider_after_sanitized_failure(monkeypatch):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    attempts = []

    async def classify(name, topic):
        attempts.append((name, topic))
        if name == "ollama":
            return {"provider": "deterministic", "presentation": "definition", "fallback": "timeout"}
        return {"provider": "gemini", "presentation": "walkthrough"}

    monkeypatch.setattr("app.routes.companion.classify_public", classify)
    path = "/internal/companion/education"
    args = {"request_id": str(uuid4()), "scope": "present_public_education", "topic": "budgeting"}
    assert TestClient(create_app()).post(path, **signed(path, args)).json() == {
        "provider": "gemini", "presentation": "walkthrough",
    }
    assert attempts == [("ollama", "budgeting"), ("gemini", "budgeting")]

@pytest.mark.parametrize("raw,expected", [
    ('{"focus":0}', 0), ('{"focus":2}', None), ('{"focus":0,"value":"82000.00"}', None),
    ('{"focus":"0"}', None),
])
def test_local_financial_plan_rejects_ungrounded_model_output(monkeypatch, raw, expected):
    from app.providers.companion import select_financial_focus

    async def generate(self, prompt, schema):
        assert '"direction":"positive"' in prompt
        assert "82000.00" not in prompt
        return raw

    monkeypatch.setenv("FINORA_OLLAMA_FINANCIAL", "1")
    monkeypatch.setenv("FINORA_OLLAMA_ENABLED", "1")
    monkeypatch.setenv("OLLAMA_MODEL", "local:small")
    monkeypatch.setattr(Ollama, "generate", generate)
    result = asyncio.run(select_financial_focus("netWorth", [{"direction": "positive", "unit": "INR"}]))
    assert (result.focus if result else None) == expected


def test_financial_plan_rejects_raw_financial_fields(monkeypatch):
    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    path = "/internal/companion/plan"
    data = {"request_id": str(uuid4()), "tool": "netWorth",
            "signals": [{"unit": "INR", "direction": "positive", "value": "82000.00"}]}
    client = TestClient(create_app())
    assert client.post(path, **signed(path, data)).status_code == 400


def test_batch_dispatch_binds_each_distinct_tool_to_parent(monkeypatch):
    from app.routes import companion

    monkeypatch.setenv("FINORA_COMPANION_INTERNAL_KEY", KEY)
    sent = []

    async def send_tool(packet):
        sent.append(packet)

    monkeypatch.setattr(companion, "send_tool", send_tool)
    client = TestClient(create_app())
    path = "/internal/companion/orchestrate-batch"
    parent = str(uuid4())
    calls = [{"request_id": str(uuid4()), "tool": "savings"},
             {"request_id": str(uuid4()), "tool": "netWorth"}]
    request = {"request_id": parent, "calls": calls}
    assert client.post(path, **signed(path, request)).status_code == 200
    assert sent == [{**call, "parent_id": parent} for call in calls]
    assert client.post(path, **signed(path, request)).status_code == 409
    assert client.post(path, **signed(path, {
        "request_id": str(uuid4()), "calls": [calls[0], calls[0]],
    })).status_code == 400
    assert len(sent) == 2
    eight = [{"request_id": str(uuid4()), "tool": tool} for tool in
             ["wellness", "wellnessComponents", "savingsChange", "recurringSummary",
              "renewals", "insights", "report", "reportComparison"]]
    assert client.post(path, **signed(path, {"request_id": str(uuid4()), "calls": eight})).status_code == 200
    assert len(sent) == 10
    nine = eight + [{"request_id": str(uuid4()), "tool": "trends"}]
    assert client.post(path, **signed(path, {"request_id": str(uuid4()), "calls": nine})).status_code == 400
    assert len(sent) == 10


@pytest.mark.parametrize("raw,expected", [
    ('{"intent":"wellness","period":"current"}', "wellness"),
    ('{"intent":"recurringReduction","period":"current"}', "recurringReduction"),
    ('{"intent":"creditScore","period":"current"}', None),
    ('{"intent":"savings","period":"current"}', "savings"),
    ('{"intent":"unsupported","period":"current"}', None),
    ('{"intent":"savings","period":"current","value":"9999"}', None),
    ('{"intent":"postTransaction","period":"current"}', None),
])
def test_local_language_interpretation_rejects_noncontract_claims_and_tools(monkeypatch, raw, expected):
    from app.providers.companion import interpret_financial_question

    async def generate(self, prompt, schema):
        assert "portion of my earnings" in prompt
        assert "intent" in schema["properties"]
        return raw

    monkeypatch.setenv("FINORA_OLLAMA_FINANCIAL", "1")
    monkeypatch.setenv("FINORA_OLLAMA_ENABLED", "1")
    monkeypatch.setenv("OLLAMA_MODEL", "local:small")
    monkeypatch.setattr(Ollama, "generate", generate)
    result = asyncio.run(interpret_financial_question("What portion of my earnings did I keep?"))
    assert (result.intent if result else None) == expected


def test_provider_retries_only_transient_failures_and_honors_cooldown(monkeypatch):
    from app.providers import companion

    monkeypatch.setattr(companion, "cooldown_until", {})
    calls = []

    async def temporary():
        calls.append("temporary")
        if len(calls) == 1:
            raise ProviderFailure("unavailable")
        return "success"

    async def quota():
        calls.append("quota")
        raise ProviderFailure("quota")

    assert asyncio.run(companion.invoke_provider("ollama", temporary)) == "success"
    with pytest.raises(ProviderFailure, match="^quota$"):
        asyncio.run(companion.invoke_provider("gemini", quota))
    with pytest.raises(ProviderFailure, match="^cooldown$"):
        asyncio.run(companion.invoke_provider("gemini", quota))
    assert calls == ["temporary", "temporary", "quota"]


@pytest.mark.parametrize("claim", [
    {"amount": "182000.00"},
    {"percentage": "95%"},
    {"account_balance": "999999.00"},
    {"transaction": {"merchant": "Fabricated Shop", "amount": "40.00"}},
    {"merchant": "Fabricated Shop"},
    {"evidence_id": "foreign-request:0"},
    {"ranking": "uniquely largest"},
    {"calculation": "netWorth = cash"},
    {"citation": "Invented Financial Authority"},
    {"text": "Eighty-five thousand rupees"},
    {"period": "2025-03"},
    {"comparison_direction": "increased"},
    {"loan_interest_rate": "4.5%"},
    {"repayment_date": "2025-08-01"},
    {"statement_complete": True},
], ids=[
    "amount", "percentage", "account-balance", "transaction", "merchant",
    "unknown-evidence", "ranking", "calculation", "citation", "number-in-words",
    "period", "comparison-direction", "loan-rate", "repayment-date", "statement-completeness",
])
def test_financial_plan_discards_fabricated_claims(monkeypatch, claim):
    from app.providers.companion import select_financial_focus

    async def generate(self, prompt, schema):
        return json.dumps({"focus": 0, **claim})

    monkeypatch.setenv("FINORA_OLLAMA_FINANCIAL", "1")
    monkeypatch.setenv("FINORA_OLLAMA_ENABLED", "1")
    monkeypatch.setenv("OLLAMA_MODEL", "local:small")
    monkeypatch.setattr(Ollama, "generate", generate)
    result = asyncio.run(select_financial_focus(
        "netWorth", [{"direction": "positive", "unit": "INR"}],
    ))
    assert result is None


def test_disconnect_cancels_active_downstream_work():
    from fastapi import HTTPException
    from starlette.requests import Request
    from app.routes.companion import until_disconnect

    async def run():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def upstream():
            started.set()
            try:
                await asyncio.Future()
            finally:
                cancelled.set()

        async def receive():
            await started.wait()
            return {"type": "http.disconnect"}

        with pytest.raises(HTTPException) as error:
            await until_disconnect(Request({"type": "http"}, receive), upstream())
        assert error.value.status_code == 499
        assert cancelled.is_set()

    asyncio.run(run())
