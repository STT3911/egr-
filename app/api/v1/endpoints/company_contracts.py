"""Read-only contract pages for the company dossier."""
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.database import get_db
from app.core.security import verify_api_key
from app.schemas.company_contracts import CompanyContracts, ContractRole
from app.services.company_contracts import company_contracts
from app.services.unp_enum import is_valid_unp

router = APIRouter()


@router.get("/{identifier}/gias-contracts", response_model=CompanyContracts, dependencies=[Depends(verify_api_key)])
def get_company_contracts(
    response: Response,
    identifier: str = Path(..., pattern=r"^[1-9][0-9]{8}$"),
    role: ContractRole | None = Query(None),
    q: str = Query("", max_length=200),
    limit: int = Query(10, ge=1, le=50),
    offset: int = Query(0, ge=0, le=2_147_483_647),
    db: Session = Depends(get_db),
):
    """Сводка по всем договорам компании и страница договоров с учётом фильтров."""
    if not is_valid_unp(identifier):
        raise HTTPException(422, "Неверная контрольная цифра УНП")
    # Only the dev pilot has collection jobs. The public list needs no worker or migration.
    include_discovery = False
    if settings.APP_ENV == "development" and settings.DB_NAME == "egr_dev":
        url = db.get_bind().engine.url
        include_discovery = url.host == "db" and url.database == "egr_dev"
    page = company_contracts(db, int(identifier), role=role, q=q, limit=limit, offset=offset,
                             include_discovery=include_discovery)
    if page is None:
        raise HTTPException(404, "Компания не найдена")
    response.headers["Cache-Control"] = "no-store"
    return page
