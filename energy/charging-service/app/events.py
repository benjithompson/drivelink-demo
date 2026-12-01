"""Event bus: envelopes, the producer, and the `vehicle.lifecycle.v1` consumer (ARCHITECTURE.md section 5)."""

from __future__ import annotations

import asyncio
import copy
import json
import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import Protocol

from aiokafka import AIOKafkaConsumer, AIOKafkaProducer

from . import SERVICE_NAME
from .context import correlation_id
from .logs import fields, log
from .store import Store

LIFECYCLE_TOPIC = "vehicle.lifecycle.v1"
CHARGING_TOPIC = "energy.charging.v1"
CHARGEABLE = frozenset({"EV", "HYBRID"})
RETRY_S = 3.0


def envelope(event_type: str, data: dict, data_pack_id: str | None) -> dict:
    return {
        "eventId": str(uuid.uuid4()),
        "type": event_type,
        "version": 1,
        "occurredAt": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "source": SERVICE_NAME,
        "correlationId": correlation_id.get(),
        "dataPackId": data_pack_id,
        "data": data,
    }


class Publisher(Protocol):
    ready: bool

    async def start(self) -> None: ...
    async def stop(self) -> None: ...
    async def publish(self, topic: str, key: str, value: dict) -> None: ...


class KafkaPublisher:
    def __init__(self, brokers: str) -> None:
        self._brokers = brokers
        self._producer: AIOKafkaProducer | None = None
        self.ready = False

    async def start(self) -> None:
        """Connect; retry until the broker answers. Run it as a background task."""
        while self._producer is None:
            producer = AIOKafkaProducer(
                bootstrap_servers=self._brokers,
                client_id=SERVICE_NAME,
                acks="all",
                key_serializer=lambda k: k.encode(),
                value_serializer=lambda v: json.dumps(v).encode(),
            )
            try:
                await producer.start()
            except Exception as exc:  # broker not reachable yet
                log.warning("kafka producer not connected", extra=fields(error=str(exc)))
                await producer.stop()
                await asyncio.sleep(RETRY_S)
                continue
            self._producer = producer
            self.ready = True
            log.info("kafka producer connected")

    async def stop(self) -> None:
        self.ready = False
        if self._producer is not None:
            await self._producer.stop()
            self._producer = None

    async def publish(self, topic: str, key: str, value: dict) -> None:
        if self._producer is None:
            raise RuntimeError("kafka producer is not connected")
        await self._producer.send_and_wait(topic, value, key=key)
        log.info("event published", extra=fields(topic=topic, type=value.get("type"), eventId=value.get("eventId"), key=key))


class RecordingPublisher:
    """Publisher for tests: keeps the events in a list."""

    def __init__(self) -> None:
        self.events: list[tuple[str, str, dict]] = []
        self.ready = True

    async def start(self) -> None:
        return None

    async def stop(self) -> None:
        return None

    async def publish(self, topic: str, key: str, value: dict) -> None:
        self.events.append((topic, key, copy.deepcopy(value)))


class LifecycleHandler:
    """Builds the owner projection and the seed data from VehicleEnrolled / VehicleUnenrolled.

    Every car gets the seed climate presets. Only EV and HYBRID cars get the seed charge settings.
    """

    def __init__(self, store: Store, charge_seed: dict, presets_seed: dict) -> None:
        self._store = store
        self._charge_seed = charge_seed
        self._presets_seed = presets_seed

    async def handle(self, event: dict) -> bool:
        """Apply one envelope. Returns True when the event changed the store."""
        event_id = event.get("eventId")
        event_type = event.get("type")
        data = event.get("data") or {}
        if event_type not in ("VehicleEnrolled", "VehicleUnenrolled"):
            return False
        if not event_id or not data.get("vin"):
            log.warning("event skipped: no eventId or vin", extra=fields(type=event_type, eventId=event_id))
            return False
        vin = data["vin"]
        if event_type == "VehicleUnenrolled":
            applied = await self._store.unenroll(event_id, vin)
        else:
            if not data.get("ownerUserId"):
                log.warning("event skipped: no ownerUserId", extra=fields(type=event_type, eventId=event_id, vin=vin))
                return False
            powertrain = str(data.get("powertrain") or "").upper()
            chargeable = powertrain in CHARGEABLE
            owner = {
                "vin": vin,
                "ownerUserId": data["ownerUserId"],
                "powertrain": powertrain,
                "model": data.get("model"),
                "nickname": data.get("nickname"),
            }
            applied = await self._store.enroll(
                event_id,
                owner,
                copy.deepcopy(self._charge_seed) if chargeable else None,
                copy.deepcopy(self._presets_seed),  # every powertrain: remote start with climate
                event.get("dataPackId"),
            )
        log.info(
            "event applied" if applied else "event already applied",
            extra=fields(type=event_type, eventId=event_id, vin=vin, dataPackId=event.get("dataPackId")),
        )
        return applied


class LifecycleConsumer:
    """Consumes `vehicle.lifecycle.v1` with group `charging-service`. Commits after each applied message."""

    def __init__(self, brokers: str, group: str, handler: Callable[[dict], Awaitable[bool]]) -> None:
        self._brokers = brokers
        self._group = group
        self._handler = handler
        self.ready = False

    async def run(self) -> None:
        while True:
            consumer = AIOKafkaConsumer(
                LIFECYCLE_TOPIC,
                bootstrap_servers=self._brokers,
                group_id=self._group,
                client_id=SERVICE_NAME,
                auto_offset_reset="earliest",
                enable_auto_commit=False,
            )
            try:
                await consumer.start()
                self.ready = True
                log.info("kafka consumer started", extra=fields(topic=LIFECYCLE_TOPIC, group=self._group))
                async for msg in consumer:
                    await self._dispatch(msg.value)
                    await consumer.commit()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.warning("kafka consumer error; restarting", extra=fields(error=f"{type(exc).__name__}: {exc}"))
            finally:
                self.ready = False
                try:
                    await consumer.stop()
                except Exception:
                    pass
            await asyncio.sleep(RETRY_S)

    async def _dispatch(self, raw: bytes | None) -> None:
        try:
            event = json.loads(raw or b"")
            if not isinstance(event, dict):
                raise ValueError("value is not a JSON object")
        except ValueError as exc:
            log.warning("event skipped: not valid JSON", extra=fields(error=str(exc)))
            return
        token = correlation_id.set(event.get("correlationId") or event.get("eventId"))
        try:
            await self._handler(event)
        finally:
            correlation_id.reset(token)
