from os import environ
from typing import Literal

from pydantic import BaseModel, ConfigDict, model_validator


class Settings(BaseModel):
    model_config = ConfigDict(frozen=True)
    environment: Literal["development", "test", "production"] = "development"
    provider: Literal["disabled", "mock"] = "mock"

    @model_validator(mode="after")
    def validate_provider(self) -> "Settings":
        if self.environment == "production" and self.provider != "disabled":
            raise ValueError("The mock provider is restricted to development and tests")
        return self

    @classmethod
    def from_environment(cls) -> "Settings":
        environment = environ.get("NODE_ENV", "development")
        return cls.model_validate({
            "environment": environment,
            "provider": environ.get("AI_PROVIDER", "disabled" if environment == "production" else "mock"),
        })
