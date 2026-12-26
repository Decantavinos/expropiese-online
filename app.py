"""Flask and Socket.IO server for Expropíese, stage 1."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

from flask import Flask, render_template, request
from flask_socketio import SocketIO, emit, join_room, leave_room
from werkzeug.middleware.proxy_fix import ProxyFix

from engine import game_engine
from engine.rooms import ROOM_IN_PROGRESS, ROOM_LOBBY, RoomError, RoomManager


BASE_DIR = Path(__file__).resolve().parent
with (BASE_DIR / "data" / "game_data.json").open(encoding="utf-8") as data_file:
    GAME_DATA = json.load(data_file)

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "expropiese-stage-1-local-key")
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
socketio = SocketIO(
    app,
    async_mode="gevent",
    cors_allowed_origins=[
        "https://expropiese-online.onrender.com",
        "http://localhost:5000",
        "http://127.0.0.1:5000",
    ],
)
rooms = RoomManager()
FACTIONS = {f["id"]: f for f in GAME_DATA["factions"]}
BOARD = GAME_DATA["squares"]


@app.get("/")
def index():
    return render_template("index.html", factions=GAME_DATA["factions"], game_data=GAME_DATA)


def _player_by_id(room: dict[str, Any], player_id: str) -> dict[str, Any] | None:
    return next((p for p in room["players"] if p["id"] == player_id), None)


def _send_lobby(room: dict[str, Any]) -> None:
    public_players = [
        {
            "id": p["id"], "name": p["name"], "faction": p["faction"],
            "host": p["host"], "connected": p["connected"],
        }
        for p in room["players"]
    ]
    for player in room["players"]:
        if player.get("sid"):
            socketio.emit("lobby_state", {
                "code": room["code"], "players": public_players,
                "factions": GAME_DATA["factions"], "host": player["host"],
            }, to=player["sid"])


def _serialize_state(room: dict[str, Any], viewer_id: str) -> dict[str, Any]:
    game = room["game"]
    players = []
    for player in game["players"]:
        faction = FACTIONS[player["faction"]]
        room_player = _player_by_id(room, player["id"])
        foreign: int | str = player["foreign_account"]
        if player["faction"] == "mercado-negro" and player["id"] != viewer_id:
            foreign = "???"
        players.append({
            "id": player["id"], "name": player["name"], "faction": player["faction"],
            "faction_name": faction["name"], "money": player["money"],
            "foreign_account": foreign, "power": player["power"],
            "position": player["position"], "connected": bool(room_player and room_player["connected"]),
            "governor": player["id"] == game["governor_id"],
        })
    return {
        "code": room["code"], "players": players, "current_player_id": game["players"][game["turn_index"]]["id"],
        "squares": [{**square, "owner_id": game["squares"][square["index"]]["owner_id"]} for square in BOARD],
        "logs": list(game["logs"]), "collapse": game["collapse"],
        "collapse_limit": game["collapse_limit"], "throne": game["throne"],
        "rounds_completed": game["rounds_completed"], "finished": game["finished"],
        "winner_id": game["winner_id"], "win_reason": game["win_reason"],
        "pending_purchase": game["pending_purchase"],
        "rolled_this_turn": game["rolled_this_turn"], "viewer_id": viewer_id,
        "test_mode": game["test_mode"],
    }


def _game_state_packets(room: dict[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    if not room.get("game"):
        return []
    game_player_ids = {p["id"] for p in room["game"]["players"]}
    packets = []
    for player in room["players"]:
        sid = player.get("sid")
        if sid and player["id"] in game_player_ids:
            packets.append((sid, _serialize_state(room, player["id"])))
    return packets


def _send_game_state(room: dict[str, Any]) -> None:
    for sid, state in _game_state_packets(room):
        socketio.emit("game_state", state, to=sid)


def _active_player(code: str, token: str) -> tuple[dict[str, Any], dict[str, Any]]:
    room, player = rooms.find_player(code, request.sid, token)
    if room["status"] != ROOM_IN_PROGRESS or not room["game"]:
        raise RoomError("La partida todavía no ha comenzado.")
    return room, player


@socketio.on("create_room")
def on_create_room(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        pin = str(payload.get("pin", "")).strip() or None
        room, token = rooms.create_room(request.sid, pin)
        join_room(room["code"])
        host = room["players"][0]
        emit("joined_room", {"code": room["code"], "player_token": token, "player_id": host["id"], "host": True, "status": room["status"]})
        _send_lobby(room)
    except RoomError as error:
        emit("error_message", {"message": str(error)})


@socketio.on("join_room")
def on_join_room(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player, resumed = rooms.join_room(
            str(payload.get("code", "")), request.sid,
            str(payload.get("pin", "")).strip() or None,
            str(payload.get("player_token", "")).strip() or None,
        )
        join_room(room["code"])
        emit("joined_room", {
            "code": room["code"], "player_token": player["player_token"],
            "player_id": player["id"], "host": player["host"],
            "status": room["status"], "resumed": resumed,
        })
        if room["status"] == ROOM_IN_PROGRESS:
            emit("game_state", _serialize_state(room, player["id"]))
            _send_game_state(room)
        else:
            _send_lobby(room)
    except RoomError as error:
        emit("error_message", {"message": str(error)})


@socketio.on("set_profile")
def on_set_profile(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player = rooms.find_player(str(payload.get("code", "")), request.sid, str(payload.get("player_token", "")))
        if room["status"] != ROOM_LOBBY:
            raise RoomError("La sala ya está bloqueada porque la partida comenzó.")
        name = re.sub(r"\s+", " ", str(payload.get("name", "")).strip())[:24]
        faction = str(payload.get("faction", ""))
        if not name:
            raise RoomError("Escribe tu nombre para continuar.")
        if faction not in FACTIONS:
            raise RoomError("Elige un bando válido.")
        if any(p["id"] != player["id"] and p["faction"] == faction for p in room["players"]):
            raise RoomError("Ese bando ya fue elegido por otra persona.")
        player["name"], player["faction"] = name, faction
        _send_lobby(room)
    except RoomError as error:
        emit("error_message", {"message": str(error)})


@socketio.on("kick_player")
def on_kick_player(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player = rooms.find_player(str(payload.get("code", "")), request.sid, str(payload.get("player_token", "")))
        if room["status"] != ROOM_LOBBY or not player["host"]:
            raise RoomError("Solo el anfitrión puede expulsar jugadores de la sala de espera.")
        removed = rooms.remove_player(room, str(payload.get("target_id", "")))
        if not removed:
            raise RoomError("No se pudo expulsar a ese jugador.")
        if removed.get("sid"):
            socketio.emit("kicked", {"message": "El anfitrión te quitó de la sala."}, to=removed["sid"])
            leave_room(room["code"], sid=removed["sid"])
        _send_lobby(room)
    except RoomError as error:
        emit("error_message", {"message": str(error)})


@socketio.on("start_game")
def on_start_game(payload: dict[str, Any] | None = None):
    payload = payload or {}
    code = str(payload.get("code", "")).strip().upper()
    room = None
    try:
        room, player = rooms.find_player(code, request.sid, str(payload.get("player_token", "")))
        if room["status"] != ROOM_LOBBY or not player["host"]:
            raise RoomError("Solo el anfitrión puede iniciar la partida.")
        test_mode = payload.get("test_mode") is True
        count = len(room["players"])
        minimum = 2 if test_mode else 3
        app.logger.info(
            "Solicitud start_game sala=%s jugadores=%s modo_prueba=%s", room["code"], count, test_mode
        )
        if not minimum <= count <= 5:
            raise RoomError(f"Se necesitan entre {minimum} y 5 jugadores para iniciar.")
        if any(not p["name"] or not p["faction"] for p in room["players"]):
            raise RoomError("Cada jugador debe poner nombre y elegir un bando.")
        if len({p["faction"] for p in room["players"]}) != count:
            raise RoomError("No se pueden repetir los bandos.")
        if not any(p["faction"] == "dictador" for p in room["players"]):
            raise RoomError("El Dictador debe estar elegido para iniciar.")
        game = game_engine.create_game(room["players"], GAME_DATA["factions"], BOARD, test_mode)
        room["game"] = game
        packets = _game_state_packets(room)
        if not packets:
            raise RuntimeError("No hay conexiones activas para entregar el estado inicial.")
        room["status"] = ROOM_IN_PROGRESS
        for sid, state in packets:
            socketio.emit("game_state", state, to=sid)
        app.logger.info(
            "Partida iniciada sala=%s jugadores=%s estados_enviados=%s", room["code"], count, len(packets)
        )
    except RoomError as error:
        app.logger.warning("Inicio rechazado sala=%s: %s", code or "sin código", error)
        emit("error_message", {"message": str(error)})
    except Exception:
        if room and room["status"] == ROOM_LOBBY:
            room["game"] = None
        app.logger.exception("Excepción al iniciar partida en sala=%s", code or "sin código")
        emit("error_message", {
            "message": "No se pudo iniciar la partida. El anfitrión puede volver a intentarlo; el error quedó registrado en Render."
        })


@socketio.on("roll_dice")
def on_roll_dice(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player = _active_player(str(payload.get("code", "")), str(payload.get("player_token", "")))
        game = room["game"]
        if game_engine.current_player(game)["id"] != player["id"]:
            raise RoomError("Espera tu turno para lanzar los dados.")
        result = game_engine.roll_turn(game, BOARD)
        game_player_ids = {game_player["id"] for game_player in game["players"]}
        for room_player in room["players"]:
            if room_player.get("sid") and room_player["id"] in game_player_ids:
                socketio.emit("dice_result", result, to=room_player["sid"])
        _send_game_state(room)
    except (RoomError, ValueError) as error:
        emit("error_message", {"message": str(error)})


@socketio.on("buy_property")
def on_buy_property(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player = _active_player(str(payload.get("code", "")), str(payload.get("player_token", "")))
        message = game_engine.buy_pending(room["game"], BOARD, player["id"])
        _send_game_state(room)
    except (RoomError, ValueError) as error:
        emit("error_message", {"message": str(error)})


@socketio.on("end_turn")
def on_end_turn(payload: dict[str, Any] | None = None):
    payload = payload or {}
    try:
        room, player = _active_player(str(payload.get("code", "")), str(payload.get("player_token", "")))
        game_engine.end_turn(room["game"], player["id"], BOARD)
        _send_game_state(room)
    except (RoomError, ValueError) as error:
        emit("error_message", {"message": str(error)})


@socketio.on("disconnect")
def on_disconnect():
    room = rooms.mark_disconnected(request.sid)
    if room and room["status"] == ROOM_LOBBY:
        _send_lobby(room)
    elif room and room["game"]:
        _send_game_state(room)


if __name__ == "__main__":
    socketio.run(app, host="0.0.0.0", port=5000, debug=True)

