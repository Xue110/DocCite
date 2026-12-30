import asyncio
from datetime import datetime, timezone

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from app.models import User
from app.core.security import get_current_user

router = APIRouter(prefix="/api/sse", tags=["sse"])


@router.get("/clock")
async def sse_clock(user: User = Depends(get_current_user)) -> StreamingResponse:
    async def events():
        for index in range(1, 6):
            now = datetime.now(timezone.utc).isoformat()
            yield f"event: tick\ndata: {index}|{now}|user={user.id}\n\n"
            await asyncio.sleep(0.4)
        yield "event: done\ndata: stream-complete\n\n"

    return StreamingResponse(events(), media_type="text/event-stream")
