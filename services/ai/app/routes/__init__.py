from fastapi import APIRouter

router = APIRouter()


@router.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get("/ready")
def ready() -> dict[str, str]:
    # Successful startup already validates all configured dependencies.
    return {"status": "ready"}


@router.get("/version")
def version() -> dict[str, str]:
    return {"service": "finora-ai", "version": "0.1.0"}
