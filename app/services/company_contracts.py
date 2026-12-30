"""Read the GIAS contracts of one company without relying on the profile's 100-row preview."""
from sqlalchemy import Date, String, and_, case, cast, func, or_, select, text
from sqlalchemy.orm import Session

from app.database.models import Company, GiasContract as Contract
from app.schemas.company_contracts import CompanyContracts, ContractRole, ContractSummary

MINSK = "Europe/Minsk"


def _discovery_totals(db: Session, unp: int) -> dict[str, int]:
    # The optional dev collector is distributed separately from the dossier.
    if not db.scalar(text("SELECT to_regclass('public_register_jobs') IS NOT NULL")):
        return {}

    discovered = {}
    jobs = text("""
        SELECT source, progress FROM public_register_jobs
        WHERE source IN ('gias_contract_company', 'gias_contract_provider')
          AND item = :unp AND error IS NULL
    """)
    for source, progress in db.execute(jobs, {"unp": str(unp)}):
        count = (progress or {}).get("total")
        if type(count) is int and count >= 0:
            discovered[source] = count
    return discovered


def company_contracts(
    db: Session, unp: int, *, role: ContractRole | None = None, q: str = "",
    limit: int = 10, offset: int = 0, include_discovery: bool = False,
) -> CompanyContracts | None:
    company_id = db.scalar(select(Company.id).where(Company.unp == unp))
    if company_id is None:
        return None

    # Match the timeline: a linked ID is a fallback only for a missing UNP.
    # One contract ID contributes once, including a self-contract.
    buyer = or_(Contract.customer_unp == unp, and_(
        Contract.customer_unp.is_(None), Contract.customer_company_id == company_id))
    seller = or_(Contract.provider_unp == unp, and_(
        Contract.provider_unp.is_(None), Contract.provider_company_id == company_id))
    belongs = or_(buyer, seller)
    side = case((buyer, "customer"), else_="provider").label("role")
    name = case((buyer, Contract.provider_name), else_=Contract.customer_name)
    other_unp = case((buyer, Contract.provider_unp), else_=Contract.customer_unp)
    code = func.nullif(func.upper(func.trim(Contract.currency_code)), "")
    currency = case({"933": "BYN", "840": "USD", "978": "EUR", "643": "RUB"},
                    value=code, else_=code).label("currency_code")

    summaries = {"customer": ContractSummary(), "provider": ContractSummary()}
    groups = select(
        side, currency, func.count(), func.count(Contract.price), func.sum(Contract.price),
    ).where(belongs).group_by(side, currency).order_by(currency)
    for key, unit, count, priced, amount in db.execute(groups):
        summary = summaries[key]
        summary.count += count
        summary.without_amount += count - priced if unit else count
        if unit and amount is not None:
            summary.amounts[unit] = amount

    # Discovery counts are independent by role. Only verified cards contribute
    # to pagination and money totals. A failed search is not an empty result.
    discovered = _discovery_totals(db, unp) if include_discovery else {}
    total = sum(summary.count for summary in summaries.values())
    matched = summaries[role].count if role else total
    conditions = [belongs]
    if role:
        conditions.append(side == role)
    if needle := q.strip():
        conditions.append(or_(*(column.icontains(needle, autoescape=True) for column in (
            Contract.title, Contract.registration_number, Contract.contract_number,
            name, cast(other_unp, String),
        ))))
        matched = db.scalar(select(func.count()).select_from(Contract).where(*conditions))

    day = func.timezone(MINSK, func.timezone("UTC", Contract.contract_date))
    page = select(
        Contract.contract_id, side, cast(day, Date).label("contract_date"),
        Contract.title, Contract.registration_number, Contract.contract_number, Contract.state, Contract.detail_status,
        name.label("counterparty_name"), other_unp.label("counterparty_unp"), Contract.price, currency,
    ).where(*conditions).order_by(
        Contract.contract_date.desc().nullslast(), Contract.contract_id.desc(),
    ).offset(offset).limit(limit)
    return CompanyContracts(
        unp=unp, customer=summaries["customer"], provider=summaries["provider"],
        customer_index_count=discovered.get("gias_contract_company"),
        provider_index_count=discovered.get("gias_contract_provider"),
        total=total, matched=matched, items=db.execute(page).mappings().all() if matched else [],
    )
