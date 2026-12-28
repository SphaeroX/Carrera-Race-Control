"""Free timing: laps are recorded without START when ``Settings.free_timing`` is on."""

from __future__ import annotations

from pathlib import Path

from app.race.engine import RaceEngine
from app.race.models import RaceConfig, RaceMode, RacePhase, default_cars
from app.service import RaceController
from app.track.base import Timer
from tests.test_service import FakeTrack, hub, make_controller, running, status, wait_for


def cross(ts: int, address: int = 0) -> Timer:
    return Timer(address=address, timestamp=ts, sector=1)


async def free_controller(tmp_path: Path, track: FakeTrack, on: bool = True) -> RaceController:
    ctl = make_controller(tmp_path, track)
    laps = RaceConfig(mode=RaceMode.LAPS, target_laps=7)
    ctl.update_settings(ctl.settings.model_copy(update={"free_timing": on, "race": laps}))
    return ctl


async def drive(ctl: RaceController, *stamps: int) -> None:
    for ts in stamps:
        await ctl._handle(cross(ts))


async def test_off_by_default(tmp_path: Path) -> None:
    ctl = make_controller(tmp_path, FakeTrack())
    assert ctl.settings.free_timing is False

    async def body() -> None:
        await drive(ctl, 1000, 6000)
        assert ctl.engine.phase is RacePhase.IDLE
        assert ctl.store.list_races() == []

    await running(ctl, body)


async def test_laps_are_timed_and_stored_without_start(tmp_path: Path) -> None:
    ctl = await free_controller(tmp_path, FakeTrack())

    async def body() -> None:
        await drive(ctl, 1000)
        state = ctl.race_state()
        assert state.free_run and state.phase is RacePhase.RUNNING
        assert state.config.mode is RaceMode.PRACTICE
        assert ctl.store.list_races() == []  # no row before the first lap
        await drive(ctl, 6000, 10_000)
        car = ctl.race_state().cars[0]
        assert car.lap_times == [5000, 4000]
        assert car.best_lap_ms == 4000
        assert len(ctl.store.list_races()) == 1

    await running(ctl, body)


async def test_app_start_replaces_free_run_silently(tmp_path: Path) -> None:
    track = FakeTrack()
    ctl = await free_controller(tmp_path, track)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await drive(ctl, 1000, 6000)
        state = await ctl.start_race()
        assert state.phase is RacePhase.STARTING and not state.free_run
        assert state.config.mode is RaceMode.LAPS
        assert state.cars[0].laps == 0
        assert track.starts == 1
        assert not [e for e in hub(ctl).of("event") if e.type == "race_finished"]
        assert len(ctl.store.list_races()) == 2

    await running(ctl, body)


async def test_cu_start_replaces_free_run(tmp_path: Path) -> None:
    ctl = await free_controller(tmp_path, FakeTrack())

    async def body() -> None:
        await drive(ctl, 1000, 6000)
        free_id = ctl.engine.race_id
        await ctl._handle(status(1))
        state = ctl.race_state()
        assert state.phase is RacePhase.STARTING and not state.free_run
        assert state.config.mode is RaceMode.LAPS and state.config.target_laps == 7
        assert state.race_id is not None and state.race_id != free_id

    await running(ctl, body)


async def test_reset_stop_and_switching_off(tmp_path: Path) -> None:
    track = FakeTrack()
    ctl = await free_controller(tmp_path, track)

    async def body() -> None:
        await drive(ctl, 1000, 6000)
        state = await ctl.reset_race()
        assert state.phase is RacePhase.IDLE and state.config.mode is RaceMode.LAPS
        await drive(ctl, 11_000, 16_000)
        assert (await ctl.stop_race()).phase is RacePhase.FINISHED
        await drive(ctl, 21_000)  # the result stays until a reset
        assert ctl.engine.phase is RacePhase.FINISHED
        await ctl.reset_race()
        await drive(ctl, 26_000)
        assert ctl.engine.free_run
        ctl.update_settings(ctl.settings.model_copy(update={"free_timing": False}))
        assert ctl.engine.phase is RacePhase.IDLE

    await running(ctl, body)


async def test_controller_settings_are_written_during_free_run(tmp_path: Path) -> None:
    track = FakeTrack()
    ctl = await free_controller(tmp_path, track)

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await drive(ctl, 1000)
        assert ctl.engine.free_run
        cars = [c.model_copy(deep=True) for c in ctl.settings.cars]
        cars[0].controller.speed = 9
        ctl.update_settings(ctl.settings.model_copy(update={"cars": cars}))
        await wait_for(lambda: ("speed", 0, 9) in track.writes)

    await running(ctl, body)


async def test_pairing_takes_the_crossings(tmp_path: Path) -> None:
    ctl = await free_controller(tmp_path, FakeTrack())

    async def body() -> None:
        await ctl.connect("simulator", None, persist=False)
        await drive(ctl, 1000)
        await ctl.start_pairing(0, ctl.settings.cars[0], None)
        assert ctl.engine.phase is RacePhase.IDLE
        await drive(ctl, 6000)
        assert ctl._pairing is not None and ctl._pairing.phase == "paired"

    await running(ctl, body)


async def test_mode_can_change_while_the_cu_is_only_armed(tmp_path: Path) -> None:
    ctl = await free_controller(tmp_path, FakeTrack(), on=False)

    async def body() -> None:
        await ctl._handle(status(1))  # START pressed once on the CU
        timed = RaceConfig(mode=RaceMode.TIMED, duration_s=120)
        ctl.update_settings(ctl.settings.model_copy(update={"race": timed}))
        assert ctl.race_state().config.mode is RaceMode.TIMED
        assert ctl.store.list_races()[0]["mode"] == "timed"
        await ctl._handle(status(2))  # the countdown runs: locked
        laps = RaceConfig(mode=RaceMode.LAPS)
        ctl.update_settings(ctl.settings.model_copy(update={"race": laps}))
        assert ctl.race_state().config.mode is RaceMode.TIMED

    await running(ctl, body)


async def test_start_taken_back_on_the_cu_returns_to_idle(tmp_path: Path) -> None:
    ctl = await free_controller(tmp_path, FakeTrack())

    async def body() -> None:
        await ctl._handle(status(1))
        assert ctl.engine.phase is RacePhase.STARTING
        await ctl._handle(status(0))
        assert ctl.engine.phase is RacePhase.IDLE and ctl.engine.race_id is None
        await drive(ctl, 1000, 6000)
        assert ctl.race_state().cars[0].lap_times == [5000]

    await running(ctl, body)


def test_long_break_starts_a_new_lap_and_raises_no_alarm() -> None:
    now = [0.0]
    engine = RaceEngine(default_cars(), clock=lambda: now[0])
    engine.begin_free_run()
    for ts in (1000, 6000, 11_000):
        now[0] = ts / 1000
        engine.handle(cross(ts))
    now[0] = 600.0
    assert engine.tick() == []  # neither idle nor an incident
    engine.handle(cross(600_000))
    engine.handle(cross(604_000))
    assert engine.state.cars[0].lap_times == [5000, 5000, 4000]
