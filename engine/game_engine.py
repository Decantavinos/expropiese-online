"""Turn, movement, purchase and automatic payment rules for stage 1."""

from __future__ import annotations

import random
from typing import Any


def create_game(
    players: list[dict[str, Any]], factions: list[dict[str, Any]],
    board: list[dict[str, Any]], test_mode: bool
) -> dict[str, Any]:
    count = len(players)
    minimum = 2 if test_mode else 3
    if not minimum <= count <= 5:
        raise ValueError(f"Se necesitan entre {minimum} y 5 jugadores para iniciar.")
    faction_ids = [player.get("faction") for player in players]
    if len(set(faction_ids)) != count:
        raise ValueError("No se pueden repetir los bandos.")
    if "dictador" not in faction_ids:
        raise ValueError("El Dictador debe estar elegido para iniciar.")

    faction_data = {f["id"]: f for f in factions}
    game_players = []
    for player in players:
        faction = faction_data.get(player["faction"])
        if not faction:
            raise ValueError("La sala contiene un bando no válido.")
        game_players.append({
            "id": player["id"], "name": player["name"], "faction": faction["id"],
            "money": faction["local_money"], "foreign_account": faction["foreign_account"],
            "power": faction["power"], "position": 0,
        })
    return {
        "players": game_players, "turn_index": 0, "rolled_this_turn": False,
        "pending_purchase": None, "collapse": 0,
        "collapse_limit": {2: 8, 3: 10, 4: 12, 5: 14}[count],
        "governor_id": next(p["id"] for p in game_players if p["faction"] == "dictador"),
        "throne": 0, "test_mode": test_mode,
        "squares": [{"index": s["index"], "owner_id": None} for s in board],
        "logs": ["La partida comenzó. El Dictador ocupa el Trono."]
    }


def current_player(game: dict[str, Any]) -> dict[str, Any]:
    return game["players"][game["turn_index"]]


def player_by_id(game: dict[str, Any], player_id: str) -> dict[str, Any] | None:
    return next((p for p in game["players"] if p["id"] == player_id), None)


def _log(game: dict[str, Any], text: str) -> None:
    game["logs"].append(text)
    del game["logs"][:-60]


def roll_turn(game: dict[str, Any], board: list[dict[str, Any]]) -> dict[str, Any]:
    if game["rolled_this_turn"]:
        raise ValueError("Ya lanzaste los dados en este turno.")
    player = current_player(game)
    die_one, die_two = random.randint(1, 6), random.randint(1, 6)
    total = die_one + die_two
    old_position = player["position"]
    raw_position = old_position + total
    passed_start = raw_position >= len(board)
    new_position = raw_position % len(board)
    game["rolled_this_turn"] = True
    game["pending_purchase"] = None
    events = [f"{player['name']} lanzó {die_one} y {die_two} ({total})."]

    if passed_start:
        player["money"] += board[0]["salary"]
        events.append(f"{player['name']} pasó por Plaza del Poder y recibió ${board[0]['salary']:,}.")

    square = board[new_position]
    player["position"] = new_position
    events.append(f"{player['name']} llegó a {square['name']}.")

    if square.get("effect") == "arrest":
        player["position"] = 8
        events.append(f"¡Orden de Captura! {player['name']} fue enviado a Arresto / Exilio sin cobrar Salida.")
    elif square["kind"] == "fortune":
        events.append("Carta de Fortuna: se activará en Etapa 2.")
    elif square.get("effect") == "collapse":
        game["collapse"] += 1
        events.append(f"Estallido Social: Colapso Nacional sube a {game['collapse']} / {game['collapse_limit']}.")
    elif square.get("effect") == "tax":
        governor = player_by_id(game, game["governor_id"])
        player["money"] -= square["amount"]
        if governor:
            governor["money"] += square["amount"]
        events.append(f"{player['name']} pagó ${square['amount']:,} de impuesto al Gobernante.")
    elif square["kind"] in {"property", "asset"}:
        owner_id = game["squares"][new_position]["owner_id"]
        if owner_id is None:
            game["pending_purchase"] = new_position
            events.append(f"{square['name']} está disponible por ${square['price']:,}.")
        elif owner_id != player["id"]:
            owner = player_by_id(game, owner_id)
            player["money"] -= square["rent"]
            if owner:
                owner["money"] += square["rent"]
                events.append(f"{player['name']} pagó ${square['rent']:,} de arriendo a {owner['name']}.")

    for event in events:
        _log(game, event)
    return {"dice": [die_one, die_two], "events": events}


def buy_pending(game: dict[str, Any], board: list[dict[str, Any]], player_id: str) -> str:
    player = current_player(game)
    index = game["pending_purchase"]
    if player["id"] != player_id or index is None:
        raise ValueError("No hay una propiedad pendiente de compra en tu turno.")
    square = board[index]
    ownership = game["squares"][index]
    if ownership["owner_id"] is not None:
        raise ValueError("Esta casilla ya tiene dueño.")
    if player["money"] < square["price"]:
        raise ValueError("No tienes suficiente dinero local para comprarla.")
    player["money"] -= square["price"]
    ownership["owner_id"] = player_id
    game["pending_purchase"] = None
    message = f"{player['name']} compró {square['name']} por ${square['price']:,}."
    _log(game, message)
    return message


def end_turn(game: dict[str, Any], player_id: str) -> str:
    player = current_player(game)
    if player["id"] != player_id:
        raise ValueError("Solo quien tiene el turno puede terminarlo.")
    game["pending_purchase"] = None
    game["turn_index"] = (game["turn_index"] + 1) % len(game["players"])
    game["rolled_this_turn"] = False
    next_player = current_player(game)
    message = f"Terminó el turno. Juega {next_player['name']}."
    _log(game, message)
    return message

