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
            "power": faction["power"], "position": 0, "laps_completed": 0,
            "pass_bonus_money": faction.get("pass_bonus_money", 0),
            "pass_bonus_power": faction.get("pass_bonus_power", 0),
            "pass_bonus_power_if_not_governor": faction.get("pass_bonus_power_if_not_governor", 0),
            "pass_bonus_money_per_collapse": faction.get("pass_bonus_money_per_collapse", 0),
        })
    dictator_id = next(p["id"] for p in game_players if p["faction"] == "dictador")
    suboficial = next((p for p in game_players if p["faction"] == "suboficial"), None)
    return {
        "players": game_players, "turn_index": 0, "rolled_this_turn": False,
        "pending_purchase": None, "collapse": 0,
        "collapse_limit": 12, "rounds_completed": 0, "throne_round": 0,
        "winner_id": None, "win_reason": None, "finished": False,
        "governor_id": dictator_id,
        "protection_pact": {"suboficial_id": suboficial["id"], "ally_id": dictator_id} if suboficial else None,
        "throne": 0, "test_mode": test_mode,
        "squares": [{"index": s["index"], "owner_id": None} for s in board],
        "logs": ["La partida comenzó. El Dictador ocupa el Trono."]
    }


def _set_winner(game: dict[str, Any], player: dict[str, Any], reason: str) -> str:
    game["winner_id"] = player["id"]
    game["win_reason"] = reason
    game["finished"] = True
    return f"{player['name']} gana la partida: {reason}."


def change_collapse(game: dict[str, Any], amount: int) -> str | None:
    """Adjust collapse, ending the game at 12 using foreign balance then power."""
    if game["finished"]:
        return None
    game["collapse"] = max(0, min(12, game["collapse"] + amount))
    if game["collapse"] < 12:
        return None
    winner = max(game["players"], key=lambda player: (player["foreign_account"], player["power"]))
    for player in game["players"]:
        player["money"] = 0
    for square in game["squares"]:
        square["owner_id"] = None
    return _set_winner(game, winner, "Escape por Colapso Nacional")


def check_victory(game: dict[str, Any], board: list[dict[str, Any]]) -> str | None:
    if game["finished"]:
        return None
    governor = player_by_id(game, game["governor_id"])
    if not governor:
        return None
    strategic_assets = sum(
        1 for square in board
        if square["kind"] == "asset" and game["squares"][square["index"]]["owner_id"] == governor["id"]
    )
    if strategic_assets >= 3:
        return _set_winner(game, governor, "Dominio de 3 Activos Estratégicos")
    if game["throne"] >= 5:
        return _set_winner(game, governor, "Dominio del Trono")
    return None


def _change_power(player: dict[str, Any], amount: int) -> None:
    player["power"] = max(0, min(10, player["power"] + amount))


def current_player(game: dict[str, Any]) -> dict[str, Any]:
    return game["players"][game["turn_index"]]


def player_by_id(game: dict[str, Any], player_id: str) -> dict[str, Any] | None:
    return next((p for p in game["players"] if p["id"] == player_id), None)


def _log(game: dict[str, Any], text: str) -> None:
    game["logs"].append(text)
    del game["logs"][:-60]


def roll_turn(game: dict[str, Any], board: list[dict[str, Any]]) -> dict[str, Any]:
    if game["finished"]:
        raise ValueError("La partida ya terminó.")
    if game["rolled_this_turn"]:
        raise ValueError("Ya lanzaste los dados en este turno.")
    player = current_player(game)
    die_one, die_two = random.randint(1, 6), random.randint(1, 6)
    total = die_one + die_two
    old_position = player["position"]
    raw_position = old_position + total
    passed_start = raw_position >= len(board)
    new_position = raw_position % len(board)
    movement_path = [(old_position + step) % len(board) for step in range(1, total + 1)]
    game["rolled_this_turn"] = True
    game["pending_purchase"] = None
    events = [f"{player['name']} lanzó {die_one} y {die_two} ({total})."]

    if passed_start:
        player["laps_completed"] += 1
        governor = player_by_id(game, game["governor_id"])
        base_salary = board[0]["salary"]
        if governor and governor["faction"] == "opositores" and player["id"] != governor["id"]:
            base_salary = 2000
        faction_bonus = player["pass_bonus_money"]
        faction_bonus += player["pass_bonus_money_per_collapse"] * game["collapse"]
        player["money"] += base_salary + faction_bonus
        pass_power = player["pass_bonus_power"]
        if player["id"] != game["governor_id"]:
            pass_power += player["pass_bonus_power_if_not_governor"]
        if pass_power:
            _change_power(player, pass_power)
        events.append(
            f"{player['name']} pasó por Plaza del Poder y recibió ${base_salary + faction_bonus:,} "
            f"con los bonos de su bando."
        )
        if player["faction"] == "suboficial" and game.get("protection_pact"):
            ally = player_by_id(game, game["protection_pact"]["ally_id"])
            if ally:
                ally["money"] -= 1500
                player["money"] += 1500
                events.append(f"{ally['name']} pagó $1.500 del Pacto de Protección a {player['name']}.")
        television_owner = game["squares"][5]["owner_id"]
        if television_owner:
            owner = player_by_id(game, television_owner)
            if owner:
                _change_power(owner, 1)
                events.append(f"{owner['name']} gana +1 Poder por Televisión Estatal.")
        nuclear_owner = game["squares"][28]["owner_id"]
        if nuclear_owner:
            owner = player_by_id(game, nuclear_owner)
            if owner:
                owner["money"] -= 1500
                events.append(f"{owner['name']} pagó $1.500 de mantención de la Bomba Nuclear.")

    square = board[new_position]
    player["position"] = new_position
    events.append(f"{player['name']} llegó a {square['name']}.")

    if square.get("effect") == "arrest":
        player["position"] = 8
        movement_path.append(8)
        events.append(f"¡Orden de Captura! {player['name']} fue enviado a Arresto / Exilio sin cobrar Salida.")
    elif square["kind"] == "fortune":
        events.append("Carta de Fortuna: se activará en Etapa 2.")
    elif square.get("effect") == "collapse":
        lowest_cash = min(p["money"] for p in game["players"])
        lowest_players = [p for p in game["players"] if p["money"] == lowest_cash]
        for low_player in lowest_players:
            _change_power(low_player, 1)
        finish_message = change_collapse(game, 1)
        events.append(f"Estallido Social: Colapso Nacional sube a {game['collapse']} / {game['collapse_limit']}.")
        low_names = ", ".join(p["name"] for p in lowest_players)
        events.append(f"Quien(es) tiene(n) menos Dinero Local ({low_names}) gana(n) +1 Poder.")
        if finish_message:
            events.append(finish_message)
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
    return {
        "dice": [die_one, die_two], "events": events,
        "player_id": player["id"], "movement_path": movement_path,
    }


def buy_pending(game: dict[str, Any], board: list[dict[str, Any]], player_id: str) -> str:
    if game["finished"]:
        raise ValueError("La partida ya terminó.")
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
    victory_message = check_victory(game, board)
    if victory_message:
        _log(game, victory_message)
    return message


def end_turn(
    game: dict[str, Any], player_id: str, board: list[dict[str, Any]] | None = None
) -> str:
    if game["finished"]:
        raise ValueError("La partida ya terminó.")
    player = current_player(game)
    if player["id"] != player_id:
        raise ValueError("Solo quien tiene el turno puede terminarlo.")
    game["pending_purchase"] = None
    next_index = (game["turn_index"] + 1) % len(game["players"])
    if next_index == 0:
        game["rounds_completed"] += 1
    game["turn_index"] = next_index
    game["rolled_this_turn"] = False
    next_player = current_player(game)
    message = f"Terminó el turno. Juega {next_player['name']}."
    _log(game, message)
    if (
        next_player["id"] == game["governor_id"]
        and game["rounds_completed"] > game["throne_round"]
    ):
        game["throne_round"] = game["rounds_completed"]
        game["throne"] = min(5, game["throne"] + 1)
        throne_message = f"El Gobernante completó una ronda y el Contador de Trono sube a {game['throne']} / 5."
        _log(game, throne_message)
        check_victory(game, board or [])
    return message

