"""The routes of the representatives: a signed-in person with a role, and a bearer token on each call."""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, field_validator

from app.auth import Claims
from app.data import DealerData
from app.hub import Hub
from app.logging_setup import correlation_id
from app.model import AlreadyDelivered, NotFound, Order, OutOfStock, StoreUnavailable
from app.routes import ready_store, validated

KEEPALIVE_SECONDS = 15.0
STREAM_TIME = timedelta(minutes=30)  # or as long as the token: the page comes back with a fresh one
NO_NAME = "Representative"


async def representative(request: Request) -> Claims:
    return await validated(request, request.app.state.staff_validator)


Representative = Annotated[Claims, Depends(representative)]


class StockChange(BaseModel):
    model: str
    city: str
    change: Literal[1, -1]

    @field_validator("change", mode="before")
    @classmethod
    def whole_number(cls, value: object) -> object:
        if type(value) is not int:  # true and 1.0 are equal to 1
            raise ValueError("change must be 1 or -1")
        return value


class Delivery(BaseModel):
    city: str


def order_json(order: Order) -> dict:
    return {
        name: value.isoformat() if isinstance(value, datetime) else value for name, value in vars(order).items()
    }


async def writing[T](request: Request, write: Awaitable[T]) -> T:
    """A write that failed may have been saved, so the pages look again."""
    try:
        return await write
    except StoreUnavailable:
        request.app.state.hub.changed()
        raise


def sse(name: str, data: dict) -> str:
    return f"event: {name}\ndata: {json.dumps(data)}\n\n"


async def follow(hub: Hub, clock: Callable[[], datetime], expires: int, after: int | None = None) -> AsyncIterator[str]:
    """What happens from now on, until the time is up or the hub dropped a reader that was too slow.

    A reader that comes back says the last id it saw, and first gets what it missed."""
    end = min(clock() + STREAM_TIME, datetime.fromtimestamp(expires, UTC))
    queue = hub.subscribe()
    missed = [] if after is None else hub.after(after)  # with the subscribing, so nothing is lost or sent twice
    try:
        yield ": open\n\n"
        for entry in missed:
            yield sse("log", entry)
        while (left := (end - clock()).total_seconds()) > 0 and hub.subscribed(queue):
            try:
                name, data = await asyncio.wait_for(queue.get(), min(left, KEEPALIVE_SECONDS))
            except TimeoutError:
                yield ": keepalive\n\n"
            else:
                yield sse(name, data)
    finally:
        hub.unsubscribe(queue)


def build_staff_router(data: DealerData) -> APIRouter:
    router = APIRouter(prefix="/staff", dependencies=[Depends(representative)])

    def done(request: Request, kind: str, claims: Claims, **values: str) -> None:
        hub = request.app.state.hub
        hub.add(kind, claims.name or NO_NAME, correlation_id=correlation_id.get(), **values)
        hub.changed()

    def check(model: str | None, city: str) -> None:
        try:
            data.check(model, city)
            return
        except ValueError:
            pass
        raise HTTPException(422, "Unknown model or city.")

    @router.get("/state")
    async def state(request: Request) -> dict:
        store = await ready_store(request)
        await request.app.state.keeper.purge()
        rows = data.stock_rows(await store.stock(), None, None)
        stock: dict[str, dict[str, int]] = {}
        for row in rows:
            stock.setdefault(row.model, {})[row.city] = row.in_stock
        return {
            "models": [
                {"slug": slug, "name": slug.capitalize(), "price": data.price_sek(slug)} for slug in data.models
            ],
            "cities": data.cities,
            "stock": stock,
            "orders": [order_json(order) for order in await store.orders()],
            "log": request.app.state.hub.latest(),
        }

    @router.post("/stock")
    async def change_stock(request: Request, body: StockChange, claims: Representative) -> dict:
        check(body.model, body.city)
        store = await ready_store(request)
        try:
            left = await writing(request, store.change_stock(body.model, body.city, body.change))
        except OutOfStock:
            raise HTTPException(409, f"There is none in stock in {body.city}.") from None
        except NotFound:
            raise HTTPException(404, "Unknown stock.") from None
        done(request, "stock_changed", claims, model=body.model, city=body.city, result=str(left))
        return {"in_stock": left}

    @router.post("/orders/{number}/deliver")
    async def deliver(request: Request, number: str, body: Delivery, claims: Representative) -> dict:
        check(None, body.city)
        store = await ready_store(request)
        by = claims.name or NO_NAME
        try:
            order = await writing(request, store.deliver(number, body.city, by, request.app.state.clock()))
        except AlreadyDelivered:
            raise HTTPException(409, "This order is already delivered.") from None
        except OutOfStock:
            raise HTTPException(409, f"There is none in stock in {body.city}.") from None
        except NotFound:
            raise HTTPException(404, "Unknown order.") from None
        done(request, "delivered", claims, model=order.model, city=body.city, number=order.number)
        return order_json(order)

    @router.delete("/orders/{number}", status_code=204)
    async def delete(request: Request, number: str, claims: Representative) -> None:
        store = await ready_store(request)
        try:
            order = await writing(request, store.delete(number))
        except NotFound:
            raise HTTPException(404, "Unknown order.") from None
        done(request, "deleted", claims, model=order.model, number=order.number)

    @router.post("/reset", status_code=204)
    async def reset(request: Request, claims: Representative) -> None:
        store = await ready_store(request)
        request.app.state.hub.clear()  # first, so that what arrives meanwhile is kept
        await writing(request, store.reset(data.opening_stock))
        done(request, "reset", claims)

    @router.get("/events")
    async def events(
        request: Request, claims: Representative, after: Annotated[int | None, Query(ge=0)] = None
    ) -> StreamingResponse:
        return StreamingResponse(
            follow(request.app.state.hub, request.app.state.clock, claims.expires, after),
            media_type="text/event-stream",
            headers={"X-Accel-Buffering": "no"},
        )

    return router
