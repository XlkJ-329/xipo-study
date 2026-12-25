from fastapi import APIRouter

from . import admin, auth, books, platform, quiz, stats, upload

router = APIRouter()
for module in (auth, books, quiz, stats, admin, platform, upload):
    router.include_router(module.router)
