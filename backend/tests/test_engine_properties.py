"""Property tests: the engine must stay sane for any monotonic (mod 2**32) timer stream."""

from __future__ import annotations

from hypothesis import given, settings
from hypothesis import strategies as st

from app.race.engine import RaceEngine
from app.race.models import RaceConfig, RaceMode, default_cars
from app.track.base import TIMESTAMP_MODULO, Status, Timer

CONFIG = RaceConfig(mode=RaceMode.PRACTICE, min_lap_ms=2000, max_lap_ms=60_000)


def _running_engine(config: RaceConfig = CONFIG) -> RaceEngine:
    clock = iter(range(10**9))  # strictly advancing fake host clock
    engine = RaceEngine(default_cars(), config, clock=lambda: next(clock) / 1000)
    engine.prepare(config)
    for light in (1, 2, 3, 4, 5, 6, 7):
        engine.handle(Status(fuel=(15,) * 8, start=light, mode=0, pit=(False,) * 8))
    return engine


steps = st.lists(
    st.tuples(st.integers(0, 5), st.integers(0, 40_000)),  # (address, ms since previous timer)
    min_size=1,
    max_size=120,
)


@settings(max_examples=150, deadline=None)
@given(start=st.integers(0, TIMESTAMP_MODULO - 1), steps=steps)
def test_laps_are_sane_for_monotonic_timestamps(start, steps):
    engine = _running_engine()
    ts = start
    previous_laps: dict[int, int] = {}
    last_race_time = 0
    for address, delta in steps:
        ts = (ts + delta) % TIMESTAMP_MODULO
        engine.handle(Timer(address, ts, 1))
        state = engine.state
        assert state.race_time_ms >= last_race_time
        last_race_time = state.race_time_ms
        for car in state.cars:
            assert car.laps >= previous_laps.get(car.address, 0)
            previous_laps[car.address] = car.laps
            assert len(car.lap_times) == car.laps
    for lap in engine.laps:
        assert lap.lap_ms > 0
        assert lap.lap_ms >= CONFIG.min_lap_ms
        assert lap.valid == (lap.lap_ms <= CONFIG.max_lap_ms)
    for car in engine.state.cars:
        assert all(t >= CONFIG.min_lap_ms for t in car.lap_times)
        if car.best_lap_ms is not None:
            assert car.best_lap_ms <= (car.avg_lap_ms or car.best_lap_ms)
        placed = car.position is not None
        assert placed == (car.total_time_ms is not None)
    positions = [c.position for c in engine.state.cars if c.position is not None]
    assert positions == list(range(1, len(positions) + 1))


RACE = RaceConfig(mode=RaceMode.LAPS, target_laps=999, min_lap_ms=2000, max_lap_ms=60_000)


def _race(steps, penalties=()):
    """Run the timers of a race; yields the engine and the events of every step."""
    engine = _running_engine(RACE)
    for address, penalty_s in penalties:
        engine._cars[address].penalty_ms = penalty_s * 1000
    ts = 5000
    for address, delta in steps:
        ts += delta
        yield engine, engine.handle(Timer(address, ts, 1))


def _by_laps_and_time(engine: RaceEngine) -> list[int]:
    placed = [c for c in engine.state.cars if c.position is not None]
    return [c.address for c in sorted(placed, key=lambda c: (-c.laps, c.total_time_ms, c.address))]


def _order(engine: RaceEngine) -> list[int]:
    return [c.address for c in engine.state.cars if c.position is not None]


# Shorter steps than above: six cars that really race each other.
race_steps = st.lists(st.tuples(st.integers(0, 5), st.integers(0, 3000)), min_size=1, max_size=150)
penalty_list = st.lists(st.tuples(st.integers(0, 5), st.integers(0, 40)), max_size=4)


@settings(max_examples=150, deadline=None)
@given(steps=race_steps)
def test_running_order_without_penalties_is_laps_then_time(steps):
    engine = None
    before: list[int] = []
    for engine, events in _race(steps):
        assert _order(engine) == _by_laps_and_time(engine)
        leader, *others = [c for c in engine.state.cars if c.position is not None]
        for car in others:
            assert (car.gap_to_leader_ms or 0) >= 0
            if car.gap_to_leader_ms is None and not car.gap_to_leader_laps:
                assert car.laps < leader.laps  # the leader got past since the last common lap
        moves = [e for e in events if e.type == "position_change"]
        assert len(moves) <= 1  # only the car that crossed gains places
        for move in moves:
            assert before.index(move.address) + 1 == move.old_position
            assert _order(engine).index(move.address) + 1 == move.new_position
        before = _order(engine)
    expected = _by_laps_and_time(engine)
    assert engine.stop()[-1].order == expected == _order(engine)


@settings(max_examples=150, deadline=None)
@given(steps=race_steps, penalties=penalty_list)
def test_running_order_with_penalties_is_sane_and_repeatable(steps, penalties):
    runs = []
    for _ in range(2):
        orders = []
        engine = None
        for engine, _events in _race(steps, penalties):
            order = _order(engine)
            assert len(set(order)) == len(order)
            orders.append(order)
            for car in engine.state.cars[1 : len(order)]:
                if car.gap_to_leader_laps > 0:
                    assert car.gap_to_leader_ms is None
                assert (car.gap_to_leader_ms or 0) >= 0
        finished = engine.stop()[-1]
        assert sorted(finished.order) == sorted(orders[-1])
        assert finished.order == _order(engine)
        # Penalties only ever cost places: the cars without one keep their own order.
        clean = [a for a in finished.order if a not in dict(penalties)]
        assert clean == [a for a in _by_laps_and_time(engine) if a in clean]
        runs.append((orders, finished.order))
    assert runs[0] == runs[1]
