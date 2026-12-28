"""The race flow through the controller: aborted starts, resets, link loss, pace car, history,
drivers at the flag, first run and connecting at launch (docs/PROTOCOL.md "Race flow")."""

from __future__ import annotations

import asyncio
import sqlite3
from pathlib import Path
from typing import Any

import pytest

import app.service as service
from app.race.models import (
    FalseStartRule,
    Lap,
    RaceConfig,
    RaceMode,
    RacePhase,
    SessionKind,
    SessionResult,
    SessionSpec,
    Settings,
    TrackRecordInfo,
    TrackSettings,
    default_cars,
)
from app.race.store import SCHEMA_VERSION, RaceStore
from app.service import ControllerError, RaceController
from app.track.base import Timer, TrackConnectionError, TrackDisconnected
from tests.test_service import (
    FakeTrack,
    hub,
    make_config,
    make_controller,
    running,
    status,
    wait_for,
)

LAPS = RaceConfig(mode=RaceMode.LAPS, target_laps=10)
GO = (1, 2, 3, 4, 5, 6, 7, 0)


async def lights(ctl: RaceController, *steps: int) -> None:
    for step in steps:
        await ctl._handle(status(step))


async def laps(ctl: RaceController, address: int, *stamps: int) -> None:
    for ts in stamps:
        await ctl._handle(Timer(address, ts))


def event_types(ctl: RaceController) -> list[str]:
    return [e.type for e in hub(ctl).of("event")]


def rows(ctl: RaceController) -> list[tuple[Any, ...]]:
    return [(r["laps"], r["outcome"], r["winner_name"]) for r in ctl.store.list_races()]


def quiet_track() -> FakeTrack:
    """Connected, but only the test feeds messages."""

    class Quiet(FakeTrack):
        async def poll(self) -> Any:
            item = await self.items.get()
            if isinstance(item, BaseException):
                raise item
            return item

    return Quiet()


# --------------------------------------------------------------------------- countdown


@pytest.mark.parametrize("command", ["stop_race", "reset_race"])
async def test_stop_or_reset_during_the_countdown_starts_nothing(
    tmp_path: Path, command: str
) -> None:
    ctl = make_controller(tmp_path, quiet_track())

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, 1, 2, 3)
        state = await getattr(ctl, command)()
        assert state.phase is RacePhase.IDLE and state.race_id is None
        await lights(ctl, 4, 5, 6, 7, 0)
        assert ctl.engine.phase is RacePhase.IDLE
        assert rows(ctl) == [] and event_types(ctl) == []
        await lights(ctl, *GO)  # a fresh START on the CU
        assert ctl.engine.phase is RacePhase.RUNNING

    await running(ctl, body)


async def test_stop_before_the_cu_shows_our_press(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await lights(ctl, 0)
        await ctl.start_race(LAPS)
        await ctl.stop_race()
        await lights(ctl, 1, 1, 0)
        assert ctl.engine.phase is RacePhase.IDLE and rows(ctl) == []

    await running(ctl, body)


async def test_stop_before_the_cu_shows_our_second_press(tmp_path: Path) -> None:
    track = quiet_track()
    ctl = make_controller(tmp_path, track, second_press_s=0.02)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await lights(ctl, 0)
        await ctl.start_race(LAPS)
        await lights(ctl, 1)
        await wait_for(lambda: track.starts == 2)
        await lights(ctl, 1)  # polled before the CU reacted
        await ctl.stop_race()
        await lights(ctl, 2, 3, 4, 5, 6, 7, 0)
        assert ctl.engine.phase is RacePhase.IDLE and rows(ctl) == []

    await running(ctl, body)


async def test_stop_while_the_start_command_is_on_its_way(tmp_path: Path) -> None:
    gate = asyncio.Event()

    class Slow(FakeTrack):
        async def start(self) -> None:
            await gate.wait()

    ctl = make_controller(tmp_path, Slow(), start_fallback_s=0.01)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        task = asyncio.create_task(ctl.start_race(LAPS))
        await wait_for(lambda: ctl.engine.phase is RacePhase.STARTING)
        await ctl.stop_race()
        gate.set()
        assert (await task).phase is RacePhase.IDLE
        assert ctl._watchdog is None

    await running(ctl, body)


async def test_start_again_after_a_false_start_keeps_race_and_penalty(tmp_path: Path) -> None:
    track = quiet_track()
    ctl = make_controller(tmp_path, track, second_press_s=0.02)
    rule = SessionSpec(
        id="r", kind=SessionKind.RACE, false_start=FalseStartRule(action="penalty", penalty_s=5)
    )

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        ctl._apply_session_rules(rule)
        ctl.engine.prepare(LAPS)
        race_id = ctl.engine.race_id
        await lights(ctl, 1, 2, 3)
        await laps(ctl, 2, 500)
        await lights(ctl, 8)
        state = ctl.race_state()
        assert state.start_aborted and state.jumped_address == 2
        state = await ctl.start_race()
        assert not state.start_aborted and state.race_id == race_id
        assert track.starts == 2
        await lights(ctl, 9, 1)  # still blinking, then armed: pressed once more
        await wait_for(lambda: track.starts == 3)
        await lights(ctl, 2, 3, 4, 5, 6, 7, 0)
        state = ctl.race_state()
        assert state.phase is RacePhase.RUNNING and state.race_id == race_id
        assert next(c for c in state.cars if c.address == 2).penalty_ms == 5000
        assert "race_finished" not in event_types(ctl)

    await running(ctl, body)


async def test_false_start_without_a_program_is_reported(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, 1, 2, 3)
        await laps(ctl, 1, 500)
        await lights(ctl, 8, 9, 8, 0)
        assert event_types(ctl) == ["false_start"]
        assert ctl.race_state().start_aborted

    await running(ctl, body)


# --------------------------------------------------------------------------- start fallback


async def test_armed_cu_is_never_overruled_by_the_host_clock(tmp_path: Path) -> None:
    track = FakeTrack()
    track.idle_status = status(1)
    ctl = make_controller(tmp_path, track, start_fallback_s=0.05, second_press_s=0.02)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await asyncio.sleep(0.3)
        assert ctl.engine.phase is RacePhase.STARTING
        for light in (2, 3, 4, 5, 6, 7):
            track.items.put_nowait(status(light))
        track.idle_status = status(0)
        await wait_for(lambda: ctl.engine.phase is RacePhase.RUNNING)

    await running(ctl, body)


async def test_a_link_lost_at_the_start_waits_for_the_cu(tmp_path: Path) -> None:
    track = FakeTrack()
    track.idle_status = status(1)
    ctl = make_controller(tmp_path, track, start_fallback_s=0.05, backoff=(0.01,))

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await wait_for(lambda: ctl.engine.state.start_light == 1)
        track.connect_errors = 10**6
        track.items.put_nowait(TrackDisconnected("gone"))
        await wait_for(lambda: ctl.connection.status == "connecting")
        await asyncio.sleep(0.2)
        assert ctl.engine.phase is RacePhase.STARTING  # no race without a track
        track.idle_status = status(0)
        track.connect_errors = 0
        await wait_for(lambda: ctl.engine.phase is RacePhase.RUNNING)

    await running(ctl, body)


async def test_a_start_is_given_up_when_the_link_stays_down(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(service, "START_LINK_LIMIT_S", 0.1)
    track = FakeTrack()
    ctl = make_controller(tmp_path, track, start_fallback_s=0.05, backoff=(0.01,))

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        track.connect_errors = 10**6
        track.items.put_nowait(TrackDisconnected("gone"))
        await ctl.start_race(LAPS)
        await wait_for(lambda: ctl.engine.phase is RacePhase.IDLE)
        assert rows(ctl) == [] and event_types(ctl) == []

    await running(ctl, body)


# --------------------------------------------------------------------------- history


@pytest.mark.parametrize("pressed_on", ["app", "cu", "app after a false start"])
async def test_a_countdown_is_given_up_when_the_link_stays_down(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, pressed_on: str
) -> None:
    monkeypatch.setattr(service, "START_LINK_LIMIT_S", 0.1)
    track = quiet_track()
    ctl = make_controller(tmp_path, track, start_fallback_s=0.05, backoff=(0.01,))

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await lights(ctl, 0)
        if pressed_on != "cu":
            await ctl.start_race(LAPS)
        await lights(ctl, 1, 2, 3)
        if pressed_on == "app after a false start":
            await lights(ctl, 8)
            await ctl.start_race()
        assert ctl.engine.phase is RacePhase.STARTING
        track.connect_errors = 10**6
        track.items.put_nowait(TrackDisconnected("gone"))
        await wait_for(lambda: ctl.engine.phase is RacePhase.IDLE)
        track.connect_errors = 0
        await wait_for(lambda: ctl.connection.status == "connected")
        await lights(ctl, 0, 0)
        assert ctl.engine.phase is RacePhase.IDLE
        assert rows(ctl) == [] and "race_started" not in event_types(ctl)

    await running(ctl, body)


async def test_reset_keeps_a_race_with_laps_as_stopped(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())
    anna = ctl.create_driver("Anna", None, "")

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.set_assignments({0: anna.id})
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await laps(ctl, 0, 1000, 7000)
        race_id = ctl.engine.race_id
        await ctl.reset_race()
        assert rows(ctl) == [(1, "stopped", "Anna")]
        detail = ctl.store.get_race(race_id or 0)
        assert detail is not None and detail["finished_at"] is not None
        assert detail["results"][0]["driver_name"] == "Anna"
        assert "race_finished" not in event_types(ctl)
        # A race without a lap leaves nothing.
        for command in (ctl.reset_race, ctl.stop_race):
            await ctl.start_race(LAPS)
            await lights(ctl, *GO)
            await laps(ctl, 0, 20_000)
            state = await command()
            assert state.race_id is None
        assert len(rows(ctl)) == 1

    await running(ctl, body)


async def test_shutdown_closes_the_race(tmp_path: Path) -> None:
    path = tmp_path / "db.sqlite3"
    ctl = make_controller(tmp_path, quiet_track(), store=RaceStore(path))

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await laps(ctl, 0, 1000, 7000)

    await running(ctl, body)
    store = RaceStore(path)
    [race] = store.list_races()
    assert race["outcome"] == "stopped" and race["finished_at"] is not None
    store.close()


def _lap(address: int, number: int, ms: int, at: int, valid: bool = True) -> Lap:
    return Lap(address=address, lap_number=number, lap_ms=ms, race_time_ms=at, valid=valid)


def test_races_left_open_are_tidied_at_launch(tmp_path: Path) -> None:
    store = RaceStore(":memory:")
    cars = default_cars()
    store.create_race(LAPS, cars)  # an aborted start
    crashed = store.create_race(LAPS, cars, "oval", "ble")
    for lap in (_lap(0, 1, 5000, 6000), _lap(1, 1, 5500, 7000), _lap(1, 2, 5400, 12_400)):
        store.add_lap(crashed, lap)
    make_controller(tmp_path, store=store)
    [race] = store.list_races()
    assert (race["id"], race["outcome"], race["winner_name"]) == (crashed, "stopped", "Car 2")
    detail = store.get_race(crashed)
    assert detail is not None
    first = detail["results"][0]
    assert (first["address"], first["laps"], first["best_lap_ms"]) == (1, 2, 5400)
    assert [c["position"] for c in detail["results"]] == [1, 2]
    assert race["finished_at"] > race["started_at"]


def test_deleting_a_race_corrects_record_and_session_results(tmp_path: Path) -> None:
    store = RaceStore(":memory:")
    ctl = make_controller(tmp_path, store=store)
    anna = ctl.create_driver("Anna", "Annie", "")
    old = store.create_race(LAPS, default_cars(), "default", "ble")
    store.add_lap(old, _lap(0, 1, 6000, 6000), anna)
    bogus = store.create_race(LAPS, default_cars(), "default", "ble")
    store.add_lap(bogus, _lap(1, 1, 2100, 2100))
    store.set_record(
        TrackRecordInfo(layout="default", lap_ms=2100, address=1, holder_name="x", race_id=bogus)
    )
    ctl._update_event_state(
        lambda s: s.results.append(
            SessionResult(session_id="s", kind=SessionKind.RACE, race_id=bogus)
        )
    )
    assert [r["id"] for r in ctl.delete_race(bogus)] == [old]
    record = ctl.race_state().track_record
    assert record is not None and (record.lap_ms, record.holder_name) == (6000, "Annie")
    assert [b.lap_ms for b in ctl.best_laps("default")] == [6000]
    assert store.load_event_state().results[0].race_id is None
    ctl.delete_race(old)
    assert ctl.race_state().track_record is None and store.list_records() == []


@pytest.mark.parametrize("raced_on", ["default", None])
def test_a_record_on_another_layout_goes_with_its_race(raced_on: str | None) -> None:
    store = RaceStore(":memory:")
    left = store.create_race(LAPS, default_cars(), "B", "ble")
    store.add_lap(left, _lap(1, 1, 7000, 7000))
    race = store.create_race(LAPS, default_cars(), raced_on, "ble")  # B was picked during it
    store.add_lap(race, _lap(0, 1, 6000, 6000))
    for layout in ("B", "C"):
        store.set_record(
            TrackRecordInfo(layout=layout, lap_ms=6000, address=0, holder_name="x", race_id=race)
        )
    store.delete_race(race)
    assert [(r.layout, r.lap_ms, r.race_id) for r in store.list_records()] == [("B", 7000, left)]


def test_an_imported_record_survives_deleting_a_race_with_the_same_id(tmp_path: Path) -> None:
    store = RaceStore(":memory:")
    race = store.create_race(LAPS, default_cars(), "default", "ble")
    store.add_lap(race, _lap(0, 1, 6000, 6000))
    store.set_record(
        TrackRecordInfo(layout="default", lap_ms=3000, address=0, holder_name="Far", race_id=race)
    )
    store.delete_race(race)
    record = store.get_record("default")
    assert record is not None and record.holder_name == "Far"


async def test_the_race_in_progress_cannot_be_deleted(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        with pytest.raises(ControllerError) as err:
            ctl.delete_race(ctl.engine.race_id or 0)
        assert (err.value.status, err.value.code) == (409, "busy")

    await running(ctl, body)


def test_old_results_get_the_name_of_the_driver(tmp_path: Path) -> None:
    """Schema 7: the winner was the car, the driver the one assigned at the end."""
    path = tmp_path / "v7.db"
    store = RaceStore(path)
    ctl = make_controller(tmp_path, store=store)
    anna, ben = (ctl.create_driver(n, None, "") for n in ("Anna", "Ben"))
    race = store.create_race(LAPS, default_cars(), "default", "ble")
    store.add_lap(race, _lap(0, 1, 6000, 6000), anna)
    store.close()
    conn = sqlite3.connect(path)
    results = (
        f'[{{"address": 0, "name": "Car 1", "position": 1, "laps": 1, "driver_id": "{ben.id}",'
        ' "driver_name": "Ben"}]'
    )
    conn.execute(
        "UPDATE races SET finished_at = started_at, winner_name = 'Car 1', results_json = ?",
        (results,),
    )
    conn.execute("ALTER TABLE races DROP COLUMN outcome")
    conn.execute("UPDATE schema_version SET version = 7")
    conn.commit()
    conn.close()

    store = RaceStore(path)
    assert SCHEMA_VERSION == 8
    detail = store.get_race(race)
    assert detail is not None
    assert (detail["winner_name"], detail["outcome"]) == ("Anna", None)
    assert detail["results"][0]["driver_name"] == "Anna"
    store.close()


# --------------------------------------------------------------------------- disconnecting


async def test_a_race_waits_for_the_same_track(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, store=RaceStore(":memory:"))
    failing = FakeTrack(connect_errors=1)
    tracks = [quiet_track(), failing, quiet_track()]
    ctl._track_factory = lambda mode, address: tracks.pop(0)

    async def body() -> None:
        await ctl.connect("ble", "AA:BB", persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await laps(ctl, 0, 1000, 7000)
        race_id = ctl.engine.race_id
        await ctl.disconnect()
        state = ctl.race_state()
        assert (state.phase, state.pause_reason) == (RacePhase.PAUSED, "link")
        with pytest.raises(ControllerError):
            await ctl.connect("serial", "COM9", persist=False)  # does not end the race either
        assert ctl.race_state().pause_reason == "link"
        await ctl.connect("ble", "AA:BB", persist=False)
        assert ctl.race_state().phase is RacePhase.RUNNING
        await laps(ctl, 0, 13_000, 19_000)
        assert ctl.race_state().cars[0].laps == 3
        assert ctl.engine.race_id == race_id
        assert "race_finished" not in event_types(ctl)

    await running(ctl, body)


async def test_a_new_simulator_ends_the_race(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path)
    ctl._track_factory = lambda mode, address: quiet_track()

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await laps(ctl, 0, 1000, 7000)
        await ctl.disconnect()
        await ctl.connect("simulator", None, persist=False)
        assert ctl.engine.phase is RacePhase.FINISHED
        assert rows(ctl) == [(1, "stopped", "Car 1")]

    await running(ctl, body)


async def test_disconnect_gives_up_a_start(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())

    async def body() -> None:
        await ctl.connect("ble", "AA:BB", persist=False)
        await ctl.start_race(LAPS)
        await ctl.disconnect()
        assert ctl.engine.phase is RacePhase.IDLE and rows(ctl) == []

    await running(ctl, body)


# --------------------------------------------------------------------------- pace car


async def test_the_pace_car_is_recalled_before_the_next_start(tmp_path: Path) -> None:
    track = quiet_track()
    ctl = make_controller(tmp_path, track)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        assert (await ctl.toggle_pace_car()).pace_car_out  # out, without a race
        await ctl.start_race(LAPS)
        assert track.paces == 2 and not ctl.race_state().pace_car_out
        await lights(ctl, *GO)
        state = await ctl.toggle_pace_car()
        assert (state.phase, state.pace_car_out) == (RacePhase.PAUSED, True)
        await ctl.reset_race()
        assert track.paces == 4 and not ctl.race_state().pace_car_out

    await running(ctl, body)


async def test_swap_corrects_the_app_only(tmp_path: Path) -> None:
    track = quiet_track()
    ctl = make_controller(tmp_path, track)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        state = ctl.swap_pace_car()  # somebody pressed the button on the CU
        assert state.pace_car_out and state.pause_reason == "pace_car"
        state = await ctl.toggle_pace_car()
        assert track.paces == 1 and state.phase is RacePhase.RUNNING
        assert not state.pace_car_out

    await running(ctl, body)


async def test_the_pace_car_of_another_track_is_forgotten(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path)
    tracks: list[FakeTrack] = [quiet_track(), quiet_track()]
    left = list(tracks)
    ctl._track_factory = lambda mode, address: left.pop(0)

    async def body() -> None:
        await ctl.connect("ble", "AA:BB", persist=False)
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await ctl.toggle_pace_car()
        await ctl.connect("serial", "COM3", persist=False)
        assert not ctl.race_state().pace_car_out
        assert [t.paces for t in tracks] == [1, 0]

    await running(ctl, body)


# --------------------------------------------------------------------------- drivers


async def test_the_result_names_who_drove_and_stays(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, quiet_track())
    anna, ben, emil = (ctl.create_driver(n, None, "") for n in ("Anna", "Ben", "Emil"))

    def names(state: Any) -> dict[int, str | None]:
        return {c.address: c.driver_name for c in state.cars if c.address < 3}

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await ctl.set_assignments({0: anna.id})
        await ctl.start_race(LAPS)
        await lights(ctl, *GO)
        await laps(ctl, 0, 1000, 7000)
        await laps(ctl, 1, 8000, 14_500)  # nobody was assigned
        await ctl.set_assignments({0: ben.id})
        assert names(ctl.race_state())[0] == "Ben"  # at the wheel now
        await laps(ctl, 0, 15_000)
        await ctl.set_assignments({1: emil.id, 2: anna.id})
        await ctl.stop_race()
        final = {0: "Anna / Ben", 1: None, 2: "Anna"}
        assert names(ctl.race_state()) == final
        assert rows(ctl)[0][2] == "Anna / Ben"
        # Everybody swaps for the rematch, somebody is renamed: the result stays.
        await ctl.set_assignments({0: emil.id, 1: anna.id, 2: None})
        ctl.update_driver(anna.id, anna.model_copy(update={"nickname": "Annie"}))
        assert names(ctl.race_state()) == final
        assert ctl._spoken_cars()[0].name == "Anna / Ben"
        await ctl.reset_race()
        assert names(ctl.race_state()) == {0: "Emil", 1: "Annie", 2: None}

    await running(ctl, body)


async def test_a_driver_sits_in_one_car_only(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path)
    anna, ben = (ctl.create_driver(n, None, "") for n in ("Anna", "Ben"))
    await ctl.set_assignments({0: anna.id, 1: ben.id})
    assert await ctl.set_assignments({2: anna.id}) == {1: ben.id, 2: anna.id}
    assert await ctl.set_assignments({1: anna.id, 2: ben.id}) == {1: anna.id, 2: ben.id}
    with pytest.raises(ControllerError) as err:
        await ctl.set_assignments({3: anna.id, 4: anna.id})
    assert (err.value.status, err.value.code) == (422, "invalid_request")
    # Double seats saved by older versions are cleaned on load.
    ctl._update_event_state(lambda s: s.assignments.update({0: anna.id}))
    again = make_controller(tmp_path, store=ctl.store)
    assert again.assignments() == {0: anna.id, 2: ben.id}


# --------------------------------------------------------------------------- settings, launch


def test_first_run_until_the_ui_saves(tmp_path: Path) -> None:
    store = RaceStore(tmp_path / "db.sqlite3")
    ctl = make_controller(tmp_path, store=store)
    assert ctl.first_run
    assert (ctl.settings.race.mode, ctl.settings.race.target_laps) == (RaceMode.LAPS, 10)
    assert make_controller(tmp_path, store=store).first_run  # a restart changes nothing
    ctl.settings_saved_by_ui()
    ctl.settings_saved_by_ui()
    assert not ctl.first_run and not make_controller(tmp_path, store=store).first_run
    store.close()

    old = RaceStore(":memory:")  # settings from before the seeding existed
    old.save_settings(Settings())
    ctl = make_controller(tmp_path, store=old)
    assert not ctl.first_run and ctl.settings.race.mode is RaceMode.PRACTICE


def _auto_store() -> RaceStore:
    store = RaceStore(":memory:")
    store.save_settings(
        Settings(track=TrackSettings(mode="ble", address="AA:BB", auto_connect=True))
    )
    store.add_to_counter(service.SEEDED_COUNTER, 1)
    return store


async def test_auto_connect_tries_three_times(tmp_path: Path) -> None:
    track = FakeTrack(connect_errors=2)
    ctl = make_controller(tmp_path, track, store=_auto_store())
    await ctl.start()
    await wait_for(lambda: ctl.connection.status == "connected")
    assert track.connect_calls == 3
    assert "error" not in [c.status for c in hub(ctl).of("connection")]
    await ctl.shutdown()

    track = FakeTrack(connect_errors=99)
    ctl = make_controller(tmp_path, track, store=_auto_store())
    await ctl.start()
    await wait_for(lambda: ctl.connection.status == "error")
    assert track.connect_calls == 3 and ctl.connection.error_code == "timeout"
    await ctl.shutdown()


@pytest.mark.parametrize("command", ["disconnect", "connect", "shutdown"])
async def test_the_user_ends_the_auto_connect(tmp_path: Path, command: str) -> None:
    class Hanging(FakeTrack):
        def __init__(self) -> None:
            super().__init__()
            self.closed = asyncio.Event()

        async def connect(self) -> None:
            await self.closed.wait()
            raise TrackConnectionError("closed")

        async def close(self) -> None:
            self.closed.set()

    first = Hanging()
    ctl = make_controller(tmp_path, store=_auto_store())
    tracks: list[FakeTrack] = [first, FakeTrack()]
    ctl._track_factory = lambda mode, address: tracks.pop(0)
    await ctl.start()
    await wait_for(lambda: ctl._connecting_track is first)
    if command == "connect":
        assert (await ctl.connect("serial", "COM3")).status == "connected"
        assert ctl.settings.track.auto_connect  # kept when the track changes
    elif command == "disconnect":
        assert (await ctl.disconnect()).status == "disconnected"
        await asyncio.sleep(0.05)
        assert ctl.connection.status == "disconnected" and len(tracks) == 1
    await ctl.shutdown()
    assert first.closed.is_set()


async def test_a_rejected_connect_keeps_the_auto_connect(tmp_path: Path) -> None:
    track = FakeTrack(connect_errors=1)
    ctl = make_controller(tmp_path, track, store=_auto_store())
    gate = asyncio.Event()

    async def wait_for_gate(delay: float) -> None:
        await gate.wait()

    ctl._sleep = wait_for_gate
    await ctl.start()
    await wait_for(lambda: track.connect_calls == 1)
    with pytest.raises(ControllerError) as err:
        await ctl.connect("ble", " ")
    assert err.value.code == "address_required"
    gate.set()
    await wait_for(lambda: ctl.connection.status == "connected")
    await ctl.shutdown()


async def test_auto_connect_is_skipped_for_an_explicit_simulator(tmp_path: Path) -> None:
    track = FakeTrack()
    config = make_config(tmp_path, track_mode="simulator")
    ctl = make_controller(tmp_path, track, store=_auto_store(), config=config)
    await ctl.start()
    assert ctl.connection.mode == "simulator" and ctl._auto_task is None
    await ctl.shutdown()


async def test_stop_then_start_runs_the_lights_again_on_the_simulator(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, second_press_s=0.05)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        for _ in range(2):
            await ctl.start_race(LAPS)
            await wait_for(lambda: ctl._sequence_seen)
            await wait_for(lambda: bool(ctl.engine.laps), limit_s=15)
            await ctl.stop_race()
        assert [r["outcome"] for r in ctl.store.list_races()] == ["stopped", "stopped"]

    await running(ctl, body)
