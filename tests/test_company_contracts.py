"""Integration tests against a disposable PostgreSQL instance only."""
from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

import pytest
import sqlalchemy as sa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.api.v1.endpoints import company_contracts as api
from app.database.models import Base, Company, GiasContract
from app.services import company_contracts as service

UNP = 100027309
OTHER = 101316651
NOW = datetime(2026, 12, 1, 21, 30)


@pytest.fixture(scope="module")
def postgres(tmp_path_factory):
    server = pytest.importorskip("pgserver").get_server(tmp_path_factory.mktemp("contracts"))
    engine = sa.create_engine(server.get_uri())
    try:
        Base.metadata.create_all(engine)
        yield engine
    finally:
        engine.dispose()
        server.cleanup()


@pytest.fixture
def db(postgres, monkeypatch):
    with Session(postgres) as session:
        try:
            session.scalar(sa.text("SELECT now() AT TIME ZONE 'Europe/Minsk'"))
        except sa.exc.DBAPIError:
            session.rollback()
            # Windows pgserver builds without tzdata; all test dates are in 2026.
            monkeypatch.setattr(service, "MINSK", "UTC-3")
        session.add(Company(unp=UNP))
        session.flush()
        yield session


def row(key, **kwargs):
    defaults = dict(customer_unp=UNP, provider_unp=OTHER, contract_date=NOW,
                    price=Decimal("10.03"), currency_code="933")
    return GiasContract(contract_id=UUID(int=key), **(defaults | kwargs))


def test_full_totals_and_stable_pages_across_preview_boundary(db):
    db.add_all(row(i) for i in range(1, 106))
    db.add(row(106, currency_code="byn", contract_date=None))
    db.flush()
    page = service.company_contracts(db, UNP, offset=100)
    assert page.total == page.matched == page.customer.count == 106
    assert page.customer_index_count is None
    assert page.customer.amounts == {"BYN": Decimal("1063.18")}
    assert [r.contract_id.int for r in page.items] == [5, 4, 3, 2, 1, 106]
    assert page.items[0].contract_date == date(2026, 12, 2)
    assert page.items[-1].contract_date is None


def test_roles_no_double_count_and_no_mixed_or_unknown_money(db):
    company_id = db.scalar(sa.select(Company.id).where(Company.unp == UNP))
    db.add_all([
        row(1, customer_unp=OTHER, provider_unp=UNP, customer_name="Supplier A"),
        row(2, price=Decimal("0"), currency_code="978"),
        row(3, currency_code=None), row(4, price=None),
        row(5, provider_unp=UNP),
        row(6, customer_unp=None, customer_company_id=company_id, currency_code="840"),
        row(7, customer_unp=OTHER, customer_company_id=company_id),
    ])
    db.flush()
    page = service.company_contracts(db, UNP, role="provider", q="sUPPLIER")
    assert page.total == 6 and page.matched == 1
    assert page.customer.count == 5 and page.customer.without_amount == 2
    assert page.customer.amounts == {"BYN": Decimal("10.03"), "EUR": 0, "USD": Decimal("10.03")}
    assert page.provider.count == 1 and page.customer_index_count is None
    assert page.items[0].counterparty_unp == OTHER and page.items[0].role == "provider"
    assert page.items[0].counterparty_name == "Supplier A"
    assert service.company_contracts(db, UNP, role="customer", q="Supplier").matched == 0


def test_search_escapes_wildcards_and_checks_numbers(db):
    db.add_all([row(1, title="50%_off", registration_number="123-R", contract_number="S-7"),
                row(2, title="Other", provider_unp=None)])
    db.flush()
    for q in ["%_", "123-r", "S-7", str(OTHER)]:
        page = service.company_contracts(db, UNP, q=q)
        assert page.matched == 1 and page.items[0].contract_id.int == 1
    assert service.company_contracts(db, OTHER) is None


def test_missing_optional_collector_needs_no_migration(db):
    db.execute(sa.text("SET LOCAL search_path TO pg_temp"))
    assert service._discovery_totals(db, UNP) == {}
    assert db.scalar(sa.text("SELECT 1")) == 1


def test_provider_index_is_separate_from_verified_cards_and_customer_count(db):
    db.execute(sa.text("""
        CREATE TEMP TABLE public_register_jobs
            (source text, item text, progress jsonb, error text) ON COMMIT DROP
    """))
    for source, total in [("gias_contract_company", 38), ("gias_contract_provider", 355)]:
        db.execute(sa.text("""
            INSERT INTO public_register_jobs (source, item, progress)
            VALUES (:source, :unp, jsonb_build_object('total', CAST(:total AS integer)))
        """), {"source": source, "unp": str(UNP), "total": total})
    db.add(row(1, customer_unp=OTHER, provider_unp=UNP))
    db.flush()
    result = service.company_contracts(db, UNP, role="provider", include_discovery=True)
    assert (result.customer_index_count, result.provider_index_count) == (38, 355)
    assert result.total == result.matched == result.provider.count == 1
    assert result.provider.amounts == {"BYN": Decimal("10.03")}
    db.execute(sa.text("UPDATE public_register_jobs SET error = 'HTTP 503' WHERE source = 'gias_contract_provider'"))
    db.flush()
    assert service.company_contracts(db, UNP, include_discovery=True).provider_index_count is None


def test_route_validation_and_public_access_without_collector(monkeypatch):
    """Run in CI even when a disposable PostgreSQL server isn't installed."""
    app = FastAPI()
    app.include_router(api.router, prefix="/api/v1/companies")
    app.dependency_overrides[api.get_db] = lambda: object()
    monkeypatch.setattr(api.settings, "APP_ENV", "production")
    calls = []
    monkeypatch.setattr(api, "company_contracts", lambda db, unp, **kw: calls.append((unp, kw)))
    path = f"/api/v1/companies/{UNP}/gias-contracts"
    with TestClient(app) as client:
        assert client.get(path + "?force_refresh=true").status_code == 403
        assert client.get("/api/v1/companies/101316652/gias-contracts").status_code == 422
        for suffix in ("?role=other", "?offset=-1", "?limit=51", "?q=" + "a" * 201):
            assert client.get(path + suffix).status_code == 422
        assert not calls
        assert client.get(path + "?role=provider&offset=100&q=abc").status_code == 404
        assert calls == [(UNP, dict(role="provider", offset=100, q="abc", limit=10, include_discovery=False))]


def test_public_pages_do_not_need_the_dev_registers(db, monkeypatch):
    monkeypatch.setattr(api.settings, "APP_ENV", "production")
    monkeypatch.setattr(service, "_discovery_totals", lambda *_: pytest.fail("dev-only query"))
    app = FastAPI()
    app.include_router(api.router, prefix="/api/v1/companies")
    app.dependency_overrides[api.get_db] = lambda: db
    path = f"/api/v1/companies/{UNP}/gias-contracts"
    with TestClient(app) as client:
        assert client.get(f"/api/v1/companies/{OTHER}/gias-contracts").status_code == 404
        response = client.get(path)
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["total"] == 0 and response.json()["items"] == []
        db.add_all(row(i, title="target" if i == 1 else "other") for i in range(1, 106))
        db.flush()
        pages = [client.get(path, params={"offset": n}).json() for n in range(0, 105, 10)]
        assert [len(p["items"]) for p in pages] == [10] * 10 + [5]
        assert all(p["total"] == p["matched"] == 105 for p in pages)
        assert [UUID(item["contract_id"]).int for p in pages for item in p["items"]] == list(range(105, 0, -1))
        assert pages[-1]["customer"]["amounts"] == {"BYN": "1053.15"}
        assert pages[-1]["customer_index_count"] is None
        found = client.get(path, params={"role": "customer", "q": "target"}).json()
        assert found["matched"] == 1 and found["total"] == 105
        assert found["items"] == pages[-1]["items"][-1:]
