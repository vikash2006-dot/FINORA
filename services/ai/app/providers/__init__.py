from typing import Protocol

from pydantic import BaseModel, ConfigDict


class ProviderRequest(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    scenario: str


class Provider(Protocol):
    async def generate(self, request: ProviderRequest) -> str: ...


class MockProvider:
    async def generate(self, request: ProviderRequest) -> str:
        return "FINORA development provider"
