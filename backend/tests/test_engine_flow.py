"""Race flow: pauses, the run to the flag, stop, cancelled starts and the running order."""

from __future__ import annotations

import random

import pytest

from app.race.models import (
    BestLap,
    FalseStart,
    FalseStartRule,
    FinishingStarted,
    Idle,
    LapCompleted,
    PitRules,
    PositionChange,
    RaceConfig,
    RaceFinished,
    RaceMode,
    RacePhase,
    RaceStarted,
)
from app.track.base import Timer
from tests.test_engine import cross, go, make, of_type, status


class Race:
    """A running race; race ms, host clock and CU timestamps move together."""

    def __init__(self, config: RaceConfig) -> None:
        self.engine, self.clock = make(config)
        go(self.engine)
        self.engine.handle(status(0))
        self.t = 0

    def at(self, ms: int) -> None:
        assert ms >= self.t
        self.clock.advance((ms - self.t) / 1000)
        self.t = ms

    def cross(self, address: int, ms: int, sector: int = 1, late_ms: int = 0):
        """The car crosses at ``ms``; the message arrives ``late_ms`` later."""
        self.at(max(self.t, ms + late_ms))
        return self.engine.handle(Timer(address, 1000 + ms, sector))

    def tick(self, ms: int):
        self.at(ms)
        return self.engine.tick()

    def pause(self, ms: int, reason="pace_car") -> None:
        self.at(ms)
        self.engine.set_paused(True, reason)

    def resume(self, ms: int, reason="pace_car") -> None:
        self.at(ms)
        self.engine.set_paused(False, reason)

    def car(self, address: int):
        return next(c for c in self.engine.state.cars if c.address == address)

    def order(self) -> list[int]:
        return [c.address for c in self.engine.state.cars if c.position is not None]


def timed(seconds: int) -> RaceConfig:
    return RaceConfig(mode=RaceMode.TIMED, duration_s=seconds)


def laps(target: int) -> RaceConfig:
    return RaceConfig(mode=RaceMode.LAPS, target_laps=target)


# ---------------------------------------------------------------- pause


def test_pause_stops_the_time_of_a_timed_race_but_not_the_race_clock():
    race = Race(timed(60))
    race.cross(0, 0)
    race.cross(0, 8000)
    race.pause(10_000)
    assert race.engine.state.pause_reason == "pace_car"
    race.at(100_000)
    state = race.engine.state
    assert (state.race_time_ms, state.remaining_ms) == (100_000, 50_000)
    assert race.tick(110_000) == []  # never finishes while everybody stands still
    race.resume(110_000)
    assert race.engine.state.pause_reason is None
    race.at(120_000)
    assert race.engine.state.remaining_ms == 40_000
    assert of_type(race.tick(159_999), FinishingStarted) == []
    assert of_type(race.tick(160_100), FinishingStarted)
    assert race.engine.state.finishing_ends_ms == 160_000 + 16_000  # from the exact moment


def test_timed_race_deadline_by_crossing_counts_the_pause():
    race = Race(timed(20))
    race.cross(0, 0)
    race.pause(5000)
    race.resume(15_000)
    assert of_type(race.cross(0, 29_900), RaceFinished) == []
    assert not race.engine.state.finishing
    assert of_type(race.cross(0, 36_000), RaceFinished)


def test_lap_over_a_pause_counts_but_is_not_valid():
    race = Race(laps(20))
    race.cross(0, 0)
    race.cross(0, 6000)
    race.pause(8000)
    race.resume(14_000)
    [lap] = race.cross(0, 18_000)
    assert isinstance(lap, LapCompleted) and not lap.valid and lap.lap_number == 2
    car = race.car(0)
    assert (car.best_lap_ms, car.avg_lap_ms, car.laps) == (6000, 6000, 2)
    assert car.segment_estimates == {"1>1": 6000}  # 12 s would be an outlier anyway
    [lap, *_] = of_type(race.cross(0, 23_000), LapCompleted)
    assert lap.valid


def test_line_ms_has_the_start_pass_and_every_lap_on_the_race_clock():
    race = Race(laps(20))
    assert race.car(0).line_ms == []
    race.cross(0, 400)
    assert race.car(0).line_ms == [400]
    race.cross(0, 6400)
    race.pause(8000)
    race.resume(14_000)
    race.cross(0, 18_400)
    car = race.car(0)
    assert car.line_ms == [400, 6400, 18_400]
    assert car.line_ms[-1] == car.total_time_ms and len(car.line_ms) == car.laps + 1


def test_fast_lap_inside_a_pause_is_no_best_lap_and_teaches_nothing():
    race = Race(laps(20))
    race.engine.set_declared_sensors([2])
    race.cross(0, 0)
    race.cross(0, 3000, 2)
    race.cross(0, 6000)
    race.pause(6500)
    race.cross(0, 8000, 2)
    events = race.cross(0, 10_000)
    assert of_type(events, BestLap) == []
    car = race.car(0)
    assert car.segment_estimates == {"1>2": 3000, "2>1": 3000}
    assert car.best_sectors == [3000, 3000] and car.last_sectors == [2000, 2000]


def test_late_crossing_from_before_the_pause_is_a_valid_lap():
    race = Race(laps(20))
    race.cross(0, 0)
    race.pause(6100)
    [lap] = race.cross(0, 6000, late_ms=300)
    assert lap.valid


def test_pause_during_finishing_holds_the_grace_but_all_done_still_ends():
    race = Race(laps(2))
    for t in (0, 6000, 12_000):
        race.cross(0, t)
        if t < 12_000:
            race.cross(1, t + 1000)
    state = race.engine.state
    assert state.finishing and state.finishing_ends_ms == 12_000 + 12_000
    race.pause(13_000)
    assert race.engine.state.finishing and race.engine.state.finishing_ends_ms is None
    assert race.tick(60_000) == []
    race.resume(60_000)
    assert race.engine.state.finishing_ends_ms == 24_000 + 47_000
    assert race.tick(70_999) == []
    assert of_type(race.tick(71_000), RaceFinished)

    race = Race(laps(2))
    for t in (0, 6000, 12_000):
        race.cross(0, t)
        if t < 12_000:
            race.cross(1, t + 1000)
    race.pause(12_500)
    assert of_type(race.cross(1, 13_000), RaceFinished)
    assert race.engine.state.pause_reason is None and not race.engine.state.finishing


def test_pause_reasons_do_not_end_each_other():
    race = Race(laps(20))
    engine = race.engine
    race.pause(1000, "link")
    race.resume(2000)  # the pace car was not out
    assert engine.phase is RacePhase.PAUSED and engine.pause_reason == "link"
    race.pause(3000)  # now it is, too
    assert engine.pause_reason == "link"
    race.resume(4000, "link")
    assert engine.phase is RacePhase.PAUSED and engine.pause_reason == "pace_car"
    race.resume(5000, "link")
    assert engine.phase is RacePhase.PAUSED
    race.resume(6000)
    assert engine.phase is RacePhase.RUNNING


def test_no_idle_event_right_after_a_pause():
    race = Race(RaceConfig(mode=RaceMode.LAPS, target_laps=20, idle_after_s=30))
    race.cross(0, 0)
    race.pause(5000)
    race.resume(100_000)
    assert race.tick(101_000) == []
    assert of_type(race.tick(130_000), Idle)


# ---------------------------------------------------------------- START on the CU while racing


@pytest.mark.parametrize("back", [[0], [1, 2, 3, 4, 5, 6, 7], [1, 2, 8, 0]])
def test_cu_halt_pauses_and_resumes(back):
    race = Race(timed(60))
    race.cross(0, 0)
    race.at(10_000)
    assert race.engine.handle(status(1)) == []
    assert race.engine.phase is RacePhase.PAUSED and race.engine.pause_reason == "cu_halt"
    race.engine.set_paused(False)  # the pace car button does not end it
    race.at(30_000)
    for light in back:
        assert race.engine.phase is RacePhase.PAUSED
        assert race.engine.handle(status(light)) == []
    assert race.engine.phase is RacePhase.RUNNING
    assert race.engine.state.remaining_ms == 50_000


def test_cu_halt_needs_the_observed_change():
    engine, _ = make(laps(5))
    engine.prepare(engine.config)
    engine.handle(status(1))
    engine.start_now()  # the fallback, while light 1 is still showing
    for _ in range(3):
        engine.handle(status(1))
        assert engine.phase is RacePhase.RUNNING
    engine.handle(status(0))
    engine.resync_clock()  # nobody knows what happened while the link was down
    engine.handle(status(1))
    assert engine.phase is RacePhase.RUNNING


# ---------------------------------------------------------------- finishing


def test_finishing_started_once_and_state():
    race = Race(laps(3))
    for t in (0, 6000, 12_000):
        race.cross(0, t)
        race.cross(1, t + 1000)
        race.cross(2, t + 2000)
    assert not race.engine.state.finishing
    [event] = of_type(race.cross(0, 18_000), FinishingStarted)
    assert (event.mode, event.leader) == (RaceMode.LAPS, 0)
    state = race.engine.state
    assert state.finishing and state.finishing_ends_ms == 30_000 and state.remaining_laps == 0
    assert of_type(race.cross(1, 19_000), FinishingStarted) == []
    assert race.tick(19_500) == []
    events = race.cross(2, 20_000)
    assert of_type(events, FinishingStarted) == [] and of_type(events, RaceFinished)
    state = race.engine.state
    assert not state.finishing and state.finishing_ends_ms is None and not state.aborted


def test_finishing_of_a_timed_race_names_the_leader():
    race = Race(timed(10))
    race.cross(1, 0)
    race.cross(0, 500)
    [event] = race.tick(10_050)
    assert isinstance(event, FinishingStarted)
    assert (event.mode, event.leader) == (RaceMode.TIMED, 1)
    assert race.tick(10_150) == []
    assert race.engine.state.finishing


def test_a_race_that_closes_at_once_has_no_run_to_the_flag():
    race = Race(laps(1))
    race.cross(0, 0)
    events = race.cross(0, 6000)
    assert of_type(events, RaceFinished) and of_type(events, FinishingStarted) == []


def test_crossing_just_before_time_is_up_is_an_ordinary_lap():
    race = Race(timed(60))
    race.cross(0, 0)
    race.cross(1, 100)
    for n in range(1, 10):
        race.cross(0, n * 6100)
        race.cross(1, n * 6400 if n < 9 else 59_900)
    assert not race.car(1).finished and race.car(1).laps == 9
    race.tick(60_300)
    race.cross(0, 61_000)
    events = race.cross(1, 66_000)
    assert of_type(events, RaceFinished) and race.car(1).laps == 10


def test_late_message_of_the_tick_started_finish():
    race = Race(timed(60))
    for n in range(6):
        race.cross(0, n * 10_000)
        race.cross(1, n * 11_000)
    assert of_type(race.tick(60_100), FinishingStarted)
    race.cross(1, 59_900, late_ms=300)  # crossed before the end, polled after it
    assert not race.car(1).finished
    race.cross(0, 62_000)
    assert race.car(0).finished
    assert of_type(race.cross(1, 70_000), RaceFinished)
    assert race.car(1).laps == 7


def test_both_cars_with_the_full_distance_finish_in_any_message_order():
    race = Race(laps(2))
    for t in (0, 6000):
        race.cross(0, t)
        race.cross(1, t + 200)
    race.at(12_300)
    race.cross(1, 12_200)
    events = race.cross(0, 12_000)  # earlier, but reported second
    [finished] = of_type(events, RaceFinished)
    assert finished.order == [0, 1]


def test_grace_follows_the_typical_lap_not_the_best():
    race = Race(timed(60))
    race.cross(0, 0)
    race.cross(1, 1000)
    for n in range(1, 11):
        race.cross(0, n * 6000)
        if n * 6000 in (12_000, 24_000, 30_000, 42_000, 54_000):
            race.cross(1, n * 6000 + 100)  # laps 11.1, 12, 6, 12, 12
    assert race.car(0).finished
    assert race.engine.state.finishing_ends_ms == 60_000 + 24_000
    race.tick(75_000)
    assert race.engine.phase is RacePhase.RUNNING
    assert of_type(race.cross(1, 76_000), RaceFinished)


def test_grace_is_capped_and_has_a_floor():
    race = Race(RaceConfig(mode=RaceMode.TIMED, duration_s=10, max_lap_ms=30_000))
    race.cross(0, 0)
    race.tick(10_000)
    assert race.engine.state.finishing_ends_ms == 40_000  # no lap yet: max_lap_ms
    race = Race(timed(10))
    race.cross(0, 0)
    race.cross(0, 3000)
    race.tick(10_000)
    assert race.engine.state.finishing_ends_ms == 20_000


# ---------------------------------------------------------------- after the flag


def test_clock_and_config_of_a_finished_race_stand_still():
    race = Race(laps(2))
    for t in (0, 6000, 12_000):
        race.cross(0, t)
    engine = race.engine
    assert engine.phase is RacePhase.FINISHED
    engine.set_idle_config(timed(120))
    race.at(60_000)
    engine.handle(status(0))
    pit = [True] + [False] * 7
    engine.handle(status(0, pit=pit))
    engine.handle(status(0, pit=pit))
    state = engine.state
    assert state.race_time_ms == 12_000 and state.cars[0].pit_stops == 0
    assert state.config == laps(2) and state.remaining_laps == 0
    engine.handle(status(1))  # START on the CU: now the next race's config counts
    assert engine.state.config == timed(120)
    engine.reset()
    assert engine.state.config == timed(120)


def test_running_race_keeps_its_config_and_reset_goes_to_the_next():
    race = Race(laps(5))
    race.engine.set_idle_config(laps(9))
    assert race.engine.state.config == laps(5)
    race.engine.reset()
    assert race.engine.state.config == laps(9)


# ---------------------------------------------------------------- stop


def test_stop_before_any_lap_has_no_winner():
    race = Race(laps(20))
    race.cross(0, 0)
    race.at(3000)
    [finished] = race.engine.stop()
    assert finished.aborted and finished.winner is None and finished.order == [0]
    assert race.engine.state.aborted
    race.engine.prepare(laps(5))
    assert not race.engine.state.aborted


def test_stop_after_the_time_is_up_is_a_regular_end():
    race = Race(timed(10))
    race.cross(0, 0)
    race.cross(0, 6000)
    race.at(10_010)  # not even a tick since
    [finished] = race.engine.stop()
    assert not finished.aborted and finished.winner == 0


def test_stop_of_practice_is_never_aborted():
    race = Race(RaceConfig())
    race.cross(0, 0)
    race.cross(0, 6000)
    [finished] = race.engine.stop()
    assert not finished.aborted and finished.winner == 0


# ---------------------------------------------------------------- cancelled countdown


@pytest.mark.parametrize("how", ["stop", "reset"])
@pytest.mark.parametrize("light", [2, 3, 6])
@pytest.mark.parametrize("end", [[7, 0], [0], [8, 0], [9, 0]])
def test_rest_of_a_cancelled_countdown_is_ignored(how, light, end):
    engine, _ = make(laps(5))
    engine.prepare(engine.config)
    for value in range(1, light + 1):
        engine.handle(status(value))
    assert getattr(engine, how)() in (None, [])
    engine.reset()  # e.g. RESET right after STOP: nothing is forgotten
    assert engine.start_ignored
    for value in [*range(light, 7), *end]:
        if 1 <= value <= 6:
            assert engine.begin_free_run() == []
        assert engine.handle(status(value)) == []
        assert engine.phase is RacePhase.IDLE
    assert not engine.start_ignored
    for value in (1, 2, 3, 4, 5, 6):  # a fresh press
        engine.handle(status(value))
        assert engine.phase is RacePhase.STARTING
    assert of_type(engine.handle(status(7)), RaceStarted)


@pytest.mark.parametrize("seen", [[], [0], [1]])
def test_stop_right_after_our_own_press(seen):
    """STOP before the CU shows what our START press did."""
    engine, clock = make(laps(5))
    engine.prepare(engine.config)
    for value in seen:
        engine.handle(status(value))
    engine.stop(pressed=True)
    for value in (*seen, 1, 1, 2, 3, 4, 5, 6, 7, 0):
        clock.advance(0.1)
        engine.handle(status(value))
        assert engine.phase is RacePhase.IDLE
    clock.advance(5)
    engine.handle(status(1))
    assert engine.phase is RacePhase.STARTING


def test_our_press_only_explains_the_lights_for_a_moment():
    engine, clock = make(laps(5))
    engine.prepare(engine.config)
    engine.reset(pressed=True)
    engine.handle(status(0))
    engine.handle(status(1))  # the press armed the CU, which now waits
    clock.advance(10)
    engine.handle(status(1))
    assert engine.phase is RacePhase.IDLE and not engine.start_ignored
    engine.handle(status(2))  # somebody pressed START on the CU
    assert engine.phase is RacePhase.STARTING


def test_start_again_during_a_cancelled_countdown():
    engine, _ = make(laps(5))
    engine.prepare(engine.config)
    for value in (1, 2, 3):
        engine.handle(status(value))
    engine.stop()
    engine.handle(status(4))
    engine.prepare(engine.config)
    for value in (5, 6):
        engine.handle(status(value))
    assert of_type(engine.handle(status(7)), RaceStarted)


# ---------------------------------------------------------------- false start


def false_start(engine, rule: FalseStartRule | None, jumper: int = 2):
    engine.set_session_rules(false_start=rule)
    engine.prepare(laps(5))
    for value in (1, 2, 3):
        engine.handle(status(value))
    cross(engine, jumper, 500)
    return engine.handle(status(8))


def test_start_aborted_until_the_next_countdown_light():
    engine, _ = make()
    [event] = false_start(engine, None)
    assert isinstance(event, FalseStart) and event.address == 2
    for value in (8, 9, 0, 1):
        engine.handle(status(value))
        state = engine.state
        assert state.phase is RacePhase.STARTING
        assert state.start_aborted and state.jumped_address == 2
    engine.handle(status(2))
    state = engine.state
    assert not state.start_aborted and state.jumped_address is None


def test_ignored_false_start_names_nobody():
    engine, _ = make()
    assert false_start(engine, FalseStartRule(action="ignore")) == []
    assert engine.state.start_aborted and engine.state.jumped_address is None


def test_rearm_keeps_the_penalty():
    engine, _ = make()
    assert not engine.rearm()
    false_start(engine, FalseStartRule(action="penalty", penalty_s=5))
    assert engine.rearm() and not engine.rearm()
    assert engine.phase is RacePhase.STARTING and not engine.state.start_aborted
    assert next(c for c in engine.state.cars if c.address == 2).penalty_ms == 5000
    engine.handle(status(0))
    assert engine.phase is RacePhase.STARTING
    for value in (1, 2):
        engine.handle(status(value))
    assert of_type(engine.handle(status(7)), RaceStarted)


# ---------------------------------------------------------------- order and gaps


def test_gap_stays_a_time_when_the_leader_crosses_first():
    race = Race(laps(20))
    race.cross(0, 0)
    race.cross(1, 400)
    race.cross(2, 7900)
    for n in range(1, 6):
        race.cross(0, n * 8000)
        for address in (1, 2):
            car = race.car(address)
            assert car.gap_to_leader_laps == 0 and car.gap_to_leader_ms is not None
        race.cross(1, n * 8000 + 400)
        assert race.car(1).gap_to_leader_ms == race.car(1).gap_to_ahead_ms == 400
        race.cross(2, n * 8000 + 7900)
        assert race.car(2).gap_to_leader_ms == 7900 and race.car(2).gap_to_ahead_ms == 7500


def test_lapped_car_counts_whole_laps_without_flicker():
    race = Race(laps(20))
    race.cross(0, 0)
    race.cross(1, 0)
    race.cross(0, 8000)
    race.cross(0, 16_000)
    race.cross(1, 16_500)  # 8.5 s behind on 8 s laps: a lap down
    for n in range(3, 8):
        race.cross(0, n * 8000)
        assert race.car(1).gap_to_leader_laps == 1
        race.cross(1, n * 8000 + 500)
        assert race.car(1).gap_to_leader_laps == 1
        assert race.car(1).gap_to_leader_ms is None and race.car(1).gap_to_ahead_ms is None


def test_parked_car_falls_back_lap_by_lap():
    race = Race(laps(20))
    race.cross(0, 0)
    race.cross(1, 100)
    seen = []
    for n in range(1, 5):
        race.cross(0, n * 6000)
        seen.append(race.car(1).gap_to_leader_laps)
    assert seen == [0, 1, 2, 3]


def test_penalised_leader_on_the_road_does_not_swap_every_lap():
    race = Race(RaceConfig(mode=RaceMode.LAPS, target_laps=20))
    race.cross(0, 0)
    race.cross(1, 2000)
    race.engine._add_penalty(race.engine._cars[0], 5000)
    assert race.order() == [1, 0]
    for n in range(1, 8):
        for address in (0, 1):
            events = race.cross(address, n * 8000 + address * 2000)
            assert of_type(events, PositionChange) == []
            assert race.order() == [1, 0]
            assert race.car(0).gap_to_leader_ms == 3000


def test_penalised_car_that_pulls_away_takes_the_place_back_once():
    race = Race(laps(50))
    race.cross(0, 0)
    race.cross(1, 100)
    race.engine._add_penalty(race.engine._cars[0], 5000)
    changes = []
    for n in range(1, 11):  # car 0 gains a second per lap
        changes += of_type(race.cross(0, n * 7000), PositionChange)
        if n * 8000 + 100 < (n + 1) * 7000:
            changes += of_type(race.cross(1, n * 8000 + 100), PositionChange)
            continue
        break
    race.cross(1, n * 8000 + 100)
    assert [(c.address, c.old_position, c.new_position, c.passed_address) for c in changes] == [
        (0, 2, 1, 1)
    ]


def test_practice_ranks_by_best_lap_without_position_changes():
    race = Race(RaceConfig())
    race.cross(0, 0)
    race.cross(1, 100)
    race.cross(0, 10_000)
    race.cross(0, 20_000)
    events = race.cross(1, 26_000)
    events += race.cross(1, 32_000)
    assert race.order() == [1, 0]
    assert of_type(events, PositionChange) == []
    assert of_type(events, LapCompleted)[-1].position == 1
    assert race.car(0).gap_to_leader_ms == 4000 and race.car(0).gap_to_leader_laps == 0
    [finished] = race.engine.stop()
    assert finished.order == [1, 0] and finished.winner == 1


def test_final_order_uses_the_field_average_for_a_car_without_a_valid_lap():
    race = Race(laps(3))
    for t in (0, 6000, 12_000):
        race.cross(0, t)
    race.engine._add_penalty(race.engine._cars[0], 13_000)
    race.cross(1, 12_500)
    race.cross(0, 18_000)
    events = race.cross(1, 19_000)
    [finished] = of_type(events, RaceFinished)
    # 13 s are 2 laps + 1 s of car 0: one lap each, 18 + 1 s against 19 s, lower address first
    assert finished.order == [0, 1]


def test_equal_penalties_keep_the_order_on_the_road():
    config = RaceConfig(
        mode=RaceMode.LAPS, target_laps=2, pits=PitRules(min_stops=2, missed_penalty_s=30)
    )
    race = Race(config)
    totals = [12_164, 18_965, 14_742, 13_791, 16_644, 14_238]
    for address in range(6):
        race.cross(address, 0)
    crossings = [(t // 2, a) for a, t in enumerate(totals)] + [(t, a) for a, t in enumerate(totals)]
    for ms, address in sorted(crossings):
        race.cross(address, ms)
    assert race.engine.phase is RacePhase.FINISHED
    assert race.order() == [0, 3, 5, 2, 4, 1]
    assert all(race.car(a).penalty_ms == 60_000 for a in range(6))
    assert [race.car(a).gap_to_leader_ms for a in (3, 1)] == [1627, 6801]


def finish(cars: list[tuple[int, int, int]], lap_ms: int = 10_000) -> Race:
    """A stopped race with (laps, time of the last crossing, penalty) per car."""
    race = Race(laps(999))
    race.at(1)
    engine = race.engine
    for address, (count, total, penalty) in enumerate(cars):
        car = engine._cars[address]
        car.laps, car.last_ts, car.total_time_ms, car.penalty_ms = count, 1, total, penalty
        car.line_ms = [total - (count - n) * lap_ms for n in range(count + 1)]
        car.valid_count, car.valid_sum = 1, lap_ms
        engine._ranking.append(address)
    engine.stop()
    return race


def test_penalty_of_a_whole_lap_does_not_lose_to_a_slower_car_with_the_same_laps():
    race = finish([(10, 100_000, 10_000), (10, 114_000, 0)])
    assert race.order() == [0, 1]
    assert race.car(1).gap_to_leader_ms == 4000


def test_penalty_costs_places_to_lapped_cars_only_when_it_is_worth_the_laps():
    race = finish([(10, 100_000, 12_000), (9, 101_000, 0), (7, 103_000, 0)])
    assert race.order() == [1, 0, 2]
    # 9 laps in 101 s would be 10 laps in 111 s
    assert (race.car(0).gap_to_leader_ms, race.car(0).gap_to_leader_laps) == (1000, 0)
    assert (race.car(2).gap_to_leader_ms, race.car(2).gap_to_leader_laps) == (None, 2)
    assert finish([(10, 100_000, 9000), (9, 101_000, 0)]).order() == [0, 1]
    # A car in between without a penalty protects the place.
    assert finish([(10, 100_000, 12_000), (9, 101_000, 0), (10, 114_000, 0)]).order() == [0, 2, 1]


def test_final_gap_in_laps_is_the_difference_of_the_completed_laps():
    race = finish([(10, 100_000, 0), (7, 95_000, 0)])
    assert race.car(1).gap_to_leader_laps == 3 and race.car(1).gap_to_leader_ms is None


def test_final_order_is_consistent_for_any_field():
    rng = random.Random(7)
    for _ in range(3000):
        lap_ms = rng.randint(4000, 12_000)
        cars = [
            (
                rng.randint(1, 5),
                100_000 + rng.randint(0, 15_000),
                rng.choice([0, 0, 5000, 10_000, 30_000, 60_000]),
            )
            for _ in range(6)
        ]
        race = finish(cars, lap_ms)
        order = race.order()
        assert sorted(order) == list(range(6))
        for i, ahead in enumerate(order):
            for behind in order[i + 1 :]:  # every pair, not only neighbours: transitive
                (la, ta, pa), (lb, tb, pb) = cars[ahead], cars[behind]
                if la == lb:
                    assert ta + pa <= tb + pb
                if pa == pb:
                    assert (-la, ta) <= (-lb, tb)
                if la < lb:  # only a bigger penalty worth the laps loses to a car with fewer
                    assert (pb - pa) // lap_ms >= lb - la
        leader = race.car(order[0])
        for address in order[1:]:
            car = race.car(address)
            assert car.gap_to_leader_laps == max(0, leader.laps - car.laps)
            assert car.gap_to_leader_ms is None or car.gap_to_leader_ms >= 0
        # The numbers of the cars do not matter (no ties here, or only between equal cars).
        turned = finish(cars[::-1], lap_ms)
        assert [cars[::-1][a] for a in turned.order()] == [cars[a] for a in order]


def test_gap_is_unknown_while_the_overtaken_car_is_still_on_its_lap():
    race = Race(laps(20))
    race.cross(0, 0)
    race.cross(1, 500)
    race.cross(0, 8000)
    race.cross(1, 8500)
    race.cross(1, 15_000)  # car 1 got past; car 0 has not come round yet
    race.at(15_800)
    assert race.order() == [1, 0]
    car = race.car(0)
    assert (car.gap_to_leader_ms, car.gap_to_leader_laps, car.gap_to_ahead_ms) == (None, 0, None)
    race.cross(0, 16_200)
    assert race.car(0).gap_to_leader_ms == race.car(0).gap_to_ahead_ms == 1200


@pytest.mark.parametrize("light", [1, 2, 5])
def test_the_start_press_that_halted_a_race_does_not_replace_its_result(light):
    race = Race(laps(2))
    for n in range(2):
        race.cross(0, n * 8000)
        race.cross(1, n * 8000 + 500)
    race.cross(0, 16_000)
    race.engine.handle(status(light))
    assert race.engine.state.pause_reason == "cu_halt"
    assert of_type(race.cross(1, 16_500), RaceFinished)
    for _ in range(3):
        race.engine.handle(status(light))
    assert race.engine.phase is RacePhase.FINISHED and race.car(0).laps == 2
    race.engine.handle(status(0))
    assert race.engine.phase is RacePhase.FINISHED
    race.engine.handle(status(1))  # a new press is a new race
    assert race.engine.phase is RacePhase.STARTING


def test_a_car_without_a_lap_never_beats_one_with_laps():
    race = Race(laps(3))
    race.cross(0, 0)
    race.cross(1, 500)
    race.cross(0, 8000)
    race.engine._add_penalty(race.engine._cars[0], 30_000)
    race.cross(0, 16_000)
    race.cross(0, 24_000)
    race.tick(120_000)
    assert race.engine.phase is RacePhase.FINISHED
    assert race.order() == [0, 1]
