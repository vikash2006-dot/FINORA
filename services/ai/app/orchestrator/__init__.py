from app.providers import Provider, ProviderRequest
from app.security import Authorisation, PrivacyGuard


class Orchestrator:
    def __init__(self, provider: Provider, guard: PrivacyGuard) -> None:
        self.provider = provider
        self.guard = guard

    async def run_synthetic_preview(self, request: ProviderRequest, permissions: Authorisation) -> str:
        self.guard.allow(permissions, synthetic=True)
        return await self.provider.generate(request)
