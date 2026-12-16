import asyncio

from fastapi import FastAPI

from app.config import Settings
from app.routes import router
from app.routes.companion import router as companion_router


def create_app(settings: Settings | None = None) -> FastAPI:
    configuration = settings or Settings.from_environment()
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = configuration
    app.state.companion_replay = {}
    app.state.companion_probe = asyncio.Lock()
    app.include_router(router)
    app.include_router(companion_router)
    return app


app = create_app()
