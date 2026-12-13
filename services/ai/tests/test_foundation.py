import asyncio

import httpx
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.main import create_app
from app.orchestrator import Orchestrator
from app.providers import MockProvider, Provider, ProviderRequest
from app.security import Authorisation, PrivacyGuard


@pytest.mark.parametrize("path,status", [("/health", "ok"), ("/ready", "ready")])
def test_status(path: str, status: str) -> None:
    async def check() -> None:
        app = create_app(Settings(environment="test"))
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            response = await client.get(path)
            assert response.status_code == 200
            assert response.json() == {"status": status}
            assert (await client.post("/chat")).status_code == 404

    asyncio.run(check())


def test_invalid_configuration() -> None:
    with pytest.raises(ValidationError):
        Settings(environment="production", provider="mock")


@pytest.mark.parametrize("permissions,synthetic", [(Authorisation(), True), (Authorisation(True), False)])
def test_privacy_default_deny(permissions: Authorisation, synthetic: bool) -> None:
    with pytest.raises(PermissionError):
        PrivacyGuard().allow(permissions, synthetic=synthetic)


def test_mock_provider() -> None:
    provider: Provider = MockProvider()
    service = Orchestrator(provider, PrivacyGuard())
    result = asyncio.run(service.run_synthetic_preview(ProviderRequest(scenario="sample"), Authorisation(True)))
    assert result == "FINORA development provider"
