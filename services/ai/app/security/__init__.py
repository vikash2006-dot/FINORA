from dataclasses import dataclass


@dataclass(frozen=True)
class Authorisation:
    ai_processing: bool = False


class PrivacyGuard:
    def allow(self, permissions: Authorisation, *, synthetic: bool) -> None:
        if not permissions.ai_processing or not synthetic:
            raise PermissionError("AI processing is unavailable for this request")
