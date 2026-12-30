"""API 路由聚合：v1 版本全部端点在此注册，main.py 只需挂载 api_router。"""

from fastapi import APIRouter

from app.api.v1.endpoints import (
    admin,
    agent,
    auth,
    automation_admin,
    category_admin,
    chat,
    evals,
    knowledge,
    log_admin,
    sse,
    vision,
)

api_router = APIRouter()
for _module in (
    auth,
    sse,
    chat,
    vision,
    knowledge,
    agent,
    evals,
    admin,
    automation_admin,
    category_admin,
    log_admin,
):
    api_router.include_router(_module.router)
