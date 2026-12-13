from fastapi import FastAPI

from app.config import Settings
from app.routes import router


def create_app(settings: Settings | None = None) -> FastAPI:
    configuration = settings or Settings.from_environment()
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = configuration
    app.include_router(router)
    return app


app = create_app()
