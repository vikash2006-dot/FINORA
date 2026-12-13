"""Read-only contract for a future authorised NestJS-backed tool adapter."""

from typing import Literal, Protocol
from uuid import UUID
from datetime import date

from pydantic import BaseModel, ConfigDict, model_validator

FinancialTool = Literal[
    "get_financial_summary", "get_account_balances", "get_monthly_income",
    "get_monthly_expenses", "get_savings_rate", "get_spending_by_category",
    "get_recent_transactions", "get_net_worth", "get_cash_flow",
    "get_outstanding_liabilities", "get_credit_utilisation", "compare_financial_periods",
]


class ReportingPeriod(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    start: date
    end: date

    @model_validator(mode="after")
    def validate_bounds(self):
        if self.end < self.start or (self.end - self.start).days > 365:
            raise ValueError("Invalid financial reporting period")
        return self


class FinancialResult(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    currency: Literal["INR"] = "INR"
    period: ReportingPeriod
    available: bool
    calculation: str
    exact_values: dict[str, str | None]


class AuthorisedFinanceReader(Protocol):
    async def read(
        self, *, verified_subject: UUID, tool: FinancialTool, period: ReportingPeriod
    ) -> FinancialResult:
        """The future adapter must independently verify subject and permission."""
        ...
