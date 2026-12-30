"""Compact GIAS data for the company dossier. Amounts are decimal strings in JSON."""
from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

ContractRole = Literal["customer", "provider"]


class ContractSummary(BaseModel):
    count: int = 0
    amounts: dict[str, Decimal] = Field(default_factory=dict)
    without_amount: int = 0


class ContractRow(BaseModel):
    contract_id: UUID
    role: ContractRole
    contract_date: date | None
    title: str | None
    registration_number: str | None
    contract_number: str | None
    state: str | None
    detail_status: str
    counterparty_name: str | None
    counterparty_unp: int | None
    price: Decimal | None
    currency_code: str | None


class CompanyContracts(BaseModel):
    unp: int
    customer: ContractSummary
    provider: ContractSummary
    customer_index_count: int | None
    provider_index_count: int | None = None
    total: int
    matched: int
    items: list[ContractRow]
