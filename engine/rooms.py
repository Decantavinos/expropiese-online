"""Private, in-memory room management."""

from __future__ import annotations

import hashlib
import hmac
import secrets
import string
import uuid
from typing import Any

ROOM_LOBBY = "LOBBY"
ROOM_IN_PROGRESS = "IN_PROGRESS"


class RoomError(ValueError):
    """A safe, user-facing room operation error."""


class RoomManager:
    def __init__(self) -> None:
        self.rooms: dict[str, dict[str, Any]] = {}

    @staticmethod
    def _pin_hash(pin: str | None) -> str | None:
        return hashlib.sha256(pin.encode("utf-8")).hexdigest() if pin else None

    def create_room(self, sid: str, pin: str | None = None) -> tuple[dict[str, Any], str]:
        if pin and (len(pin) != 4 or not pin.isdigit()):
            raise RoomError("El PIN debe tener exactamente 4 dígitos.")
        alphabet = string.ascii_uppercase + string.digits
        while True:
            code = "EXPRO-" + "".join(secrets.choice(alphabet) for _ in range(4))
            if code not in self.rooms:
                break
        token = str(uuid.uuid4())
        player = {
            "id": str(uuid.uuid4()), "player_token": token, "sid": sid,
            "name": "", "faction": None, "host": True, "connected": True,
        }
        room = {
            "code": code, "pin_hash": self._pin_hash(pin), "status": ROOM_LOBBY,
            "players": [player], "game": None,
        }
        self.rooms[code] = room
        return room, token

    def join_room(
        self, code: str, sid: str, pin: str | None = None, player_token: str | None = None
    ) -> tuple[dict[str, Any], dict[str, Any], bool]:
        room = self.rooms.get((code or "").strip().upper())
        if not room:
            raise RoomError("No encontramos esa sala.")

        if player_token:
            player = next((p for p in room["players"] if hmac.compare_digest(p["player_token"], player_token)), None)
            if player:
                previous_sid = player.get("sid")
                player["sid"] = sid
                player["connected"] = True
                return room, player, True

        if room["status"] != ROOM_LOBBY:
            raise RoomError("La partida ya comenzó y la sala está bloqueada.")
        if len(room["players"]) >= 5:
            raise RoomError("La sala ya tiene el máximo de 5 jugadores.")
        if room["pin_hash"]:
            supplied_hash = self._pin_hash(pin or "")
            if not supplied_hash or not hmac.compare_digest(room["pin_hash"], supplied_hash):
                raise RoomError("PIN incorrecto.")

        token = str(uuid.uuid4())
        player = {
            "id": str(uuid.uuid4()), "player_token": token, "sid": sid,
            "name": "", "faction": None, "host": False, "connected": True,
        }
        room["players"].append(player)
        return room, player, False

    def find_player(self, code: str, sid: str, token: str) -> tuple[dict[str, Any], dict[str, Any]]:
        room = self.rooms.get((code or "").strip().upper())
        if not room:
            raise RoomError("La sala ya no está disponible.")
        player = next(
            (p for p in room["players"] if p["sid"] == sid and hmac.compare_digest(p["player_token"], token or "")),
            None,
        )
        if not player:
            raise RoomError("Tu asiento no está conectado. Vuelve a entrar con tu enlace de reconexión.")
        return room, player

    def remove_player(self, room: dict[str, Any], player_id: str) -> dict[str, Any] | None:
        player = next((p for p in room["players"] if p["id"] == player_id), None)
        if player and not player["host"]:
            room["players"].remove(player)
            return player
        return None

    def mark_disconnected(self, sid: str) -> dict[str, Any] | None:
        for room in self.rooms.values():
            for player in room["players"]:
                if player.get("sid") == sid:
                    player["connected"] = False
                    player["sid"] = None
                    return room
        return None

