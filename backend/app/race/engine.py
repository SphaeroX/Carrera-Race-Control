"""Race engine: turns raw Control Unit messages into :class:`RaceState` and domain events.

Pure logic: no IO, no asyncio. The controller feeds it ``Timer``/``Status`` messages via
:meth:`RaceEngine.handle` and calls :meth:`RaceEngine.tick` periodically.

Design notes
------------
* **Clock.** The CU buffers timers, so poll arrival time is *not* crossing time. All inter-car
  math (lap times, ordering, gaps, ``total_time_ms``) uses CU timestamps only. The CU timestamp
  is mapped to race time through ``cu_origin``, anchored once at the first Timer after go:
  ``cu_origin = ts - host_ms_since_go``. Between crossings the race clock is extrapolated from
  the injected host clock (monotonic clamp: it never goes backwards; crossings only re-sync it
  forward). Before the first Timer the race clock is host time elapsed since go. After a
  reconnect (``resync_clock``) the next Timer is checked against the race clock: if the CU
  was power-cycled (new timestamp domain) ``cu_origin`` is re-anchored on the race clock and
  each car's next crossing only sets a new reference; a plain link drop changes nothing.
* **Phases.** ``prepare()`` -> STARTING; the engine goes RUNNING when it sees ``Status.start``
  reach 0 or 7 after having been 1..6. Timers in STARTING/IDLE/FINISHED are ignored. Laps keep
  counting (and events keep flowing) while PAUSED: in Carrera the pace car does not stop timing.
  A stop or reset in STARTING goes back to IDLE without a ``RaceFinished``. The race clock
  stands still once the race is FINISHED, and ``config`` stays the one that race was run with:
  the next race's config (:meth:`set_idle_config`) is held separately until prepare / reset.
* **Pauses.** A pause has reasons (``pace_car``, ``link``, ``cu_halt``) that are set and cleared
  independently; the race runs again when none is left. The race clock keeps running, because
  laps, chart and map live on it; *active* time is the race clock without the pauses and drives
  the end of a TIMED race, ``remaining_ms`` and the finish grace. A lap that overlaps a pause
  counts but is not valid, and nothing is learned or recorded from such a sector. ``cu_halt``:
  START pressed on the CU while RUNNING, seen as an observed light 0 -> 1..6 (an assumption, not
  verified on the real CU); light 0 or 7 resumes the race.
* **Cancelled countdown.** After a stop / reset at lights 2..6 the CU counts on by itself: its
  lights are ignored until it reports 0, 7, 8 or 9. A light 1 that was showing is ignored as
  long as it stays. ``pressed=True`` says that the app has just sent START: the lights this
  press brings up within ``PRESS_SETTLE_S`` belong to the cancelled countdown too.
* **Cars in the state.** Every configured car with address 0..5 (placed or not), plus any car
  that has crossed the line (e.g. a configured pace-car address 6/7 or an unconfigured one).
  Timers from addresses 6/7 are ignored unless that address is configured in ``cars``.
  Fuel and pit data are only tracked once a car has crossed the line (the CU reports fuel 0
  for empty slots), so ``fuel`` stays None and no LowFuel/Pit events fire for absent cars.
* **BestLap events.** A new overall record emits one ``overall=True`` event (``previous_ms`` =
  the old record), even on a car's first valid lap; only the very first valid lap of the whole
  race is silent. Personal-best events (``overall=False``) are emitted only when a lap improves
  an existing personal best, so a car's first lap never produces one.
* **Finishing.** LAPS: when a car completes ``target_laps`` the race enters a "finishing"
  state. TIMED: finishing starts when the active time reaches the duration, seen at a crossing
  or at ``tick``. Every car is marked ``finished`` on its next crossing at or after that moment
  *in CU time* (that lap is counted); a crossing from before it, delivered late, is an ordinary
  lap. ``FinishingStarted`` is emitted once, unless the same crossing closes the race.
  ``RaceFinished`` fires when every car that has crossed the line is finished, or after a grace
  time of 2x the slowest typical (median) lap of the cars still out, at least 10 s and at most
  ``max_lap_ms``. The grace never runs out while PAUSED. PRACTICE never finishes by itself.
  A stop before the finishing state of a LAPS / TIMED race is ``aborted``: no missed pit stop
  penalties. Nobody wins without a completed lap.
* **Free run.** :meth:`begin_free_run` (called by the controller when a car crosses the line in
  IDLE) times laps as an open-ended PRACTICE without a start sequence: phase RUNNING with
  ``free_run`` set. A START on the CU replaces it with the idle config's race. No overdue
  incidents and no ``Idle`` events (cars stop whenever they like), and a crossing after more
  than ``max_lap_ms`` is a new start pass instead of an invalid lap.
* **Sectors (Check Lanes).** ``Timer.sector`` 2/3 are Check Lane crossings (1 = start/finish).
  Sector numbering is stable for the whole race and never shifts: the sensors are kept in a
  driving ``order``. With a declared layout (:meth:`RaceEngine.set_declared_sensors`) the order
  is the declared one (plus any extra sensor number seen, appended by number). Without it the
  slots are fixed by sensor NUMBER: ``order = [2, 3][:max sensor seen - 1]``, so if sensor 3
  shows up before 2 was ever seen the order is already [2, 3] and sector 2 simply stays None.
  Sector ``i`` (1-based) ends at ``order[i-1]``; the last sector (``len(order) + 1``) ends at the
  line, so ``num_sectors = 1 + len(order)``. Splits come from CU timestamps; the line-to-first-
  sensor split starts at the lap reference ``last_ts``. A missed sensor leaves ``None`` entries,
  never an invented value. Sensor crossings never touch ``last_ts`` (lap reference), are ignored
  for cars awaiting a CU re-anchor, and ``SectorCompleted.lap_number`` is the lap in progress.
  When the sector order changes (declared layout changed or a new sensor number appears) the
  data of every stretch whose start/end sensors changed is dropped (others are kept).
  Without Check Lanes ``num_sectors`` is 1: ``last_sectors`` / ``best_sectors`` hold the lap
  time / best lap, ``current_sectors`` is ``[None]`` and no ``SectorCompleted`` is emitted.
  Overall-best flags follow the BestLap rule: ``overall_best`` only when an existing race best
  of that sector is beaten (the very first split of a sector is silent); ``personal_best`` only
  when an existing personal best is beaten without being an overall best.
* **Ranking.** PRACTICE, free run and every event session that is not a race (``by_best_lap`` of
  :meth:`RaceEngine.set_session_rules`): best
  valid lap asc, cars without one after them (by laps / time); gaps are best-lap deltas and no
  ``PositionChange`` is emitted. Races keep a running order: the car that completes a lap (or
  gets a penalty) moves past a neighbour when it is ahead of it. Two cars are compared at the
  last lap both completed (crossing time plus ``penalty_ms``), unless one is a lap down or has
  completed a lap the other can no longer complete earlier. Without penalties this is exactly
  "laps desc, last crossing asc". A gap is a time at that last common lap, or whole laps for a
  car that is really lapped; it is None while unknown (the car ahead got past since that lap).
  ``PositionChange`` is emitted at a lap that changes the order, not for places lost to a
  penalty. Final order: cars with the same laps by time plus penalty. A car with fewer laps
  only gets past one with a bigger penalty, when the difference, converted into laps at the
  average lap of the whole field, makes up for the laps. Final gaps count completed laps.
* **False start.** The CU aborts the sequence by itself (``Status.start`` 8/9) and does not say
  which car jumped. A start/finish crossing while STARTING with lights 2..6 marks the first
  such car as the candidate (light 1 = cars being placed, ignored). On the transition into 8/9
  the session's :class:`FalseStartRule` decides (``warn`` without one): ``ignore`` no event;
  ``warn`` a ``FalseStart`` event; ``penalty`` adds ``penalty_s`` to the candidate's
  ``penalty_ms`` (a ``warn`` event without address when there is no candidate); ``restart``
  an event (the controller presses START again). ``start_aborted`` / ``jumped_address`` stay
  in the state until the next countdown light (2..6) or start; :meth:`rearm` starts over and
  keeps the penalties.
* **Overdue cars.** Once a second car is in the race, a car is only flagged when another one
  crossed a sensor after the late car should have come round: cars that were all halted
  together are never flagged. On a stretch the car has not driven yet it is measured against
  1.5x the slowest estimate of the others.
* **Segment learning.** Per car, ``segment_estimates["a>b"]`` (sensors in driving order, line =
  1, the last one wrapping to the line; with no Check Lanes just ``"1>1"``, the full lap) is an
  EWMA (alpha 0.3) of valid segment times, seeded by the first one. Segments longer than 1.8x
  the current estimate (crash) and segments that included a pit stop or a pause are not learned.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from statistics import median
from typing import Literal

from app.race.models import (
    BestLap,
    BestLapRecord,
    CarConfig,
    CarState,
    Crossing,
    FalseStart,
    FalseStartRule,
    FinishingStarted,
    FuelStrategy,
    Idle,
    Incident,
    IncidentCleared,
    IncidentStarted,
    Lap,
    LapCompleted,
    LowFuel,
    PitEntry,
    PitExit,
    PitMissed,
    PositionChange,
    RaceConfig,
    RaceEvent,
    RaceFinished,
    RaceMode,
    RacePhase,
    RaceStarted,
    RaceState,
    SectorCompleted,
    default_cars,
)
from app.track.base import (
    MODE_FUEL,
    MODE_PIT_LANE,
    TIMESTAMP_MODULO,
    Status,
    Timer,
    ts_diff,
)

_HALF_MODULO = TIMESTAMP_MODULO // 2


# Consecutive Status frames (~180 ms each on the real CU) needed to confirm a pit change.
PIT_CONFIRM_FRAMES = 2
# Same car triggering the same Check Lane again within this window is a double trigger.
SENSOR_DEBOUNCE_MS = 300
SEGMENT_ALPHA = 0.3
SEGMENT_OUTLIER_FACTOR = 1.8
# Lights that show up this soon after our own START press were caused by it.
PRESS_SETTLE_S = 2.0
# Finish grace: this multiple of the slowest typical lap still out, but never shorter than MIN.
GRACE_FACTOR = 2.0
GRACE_MIN_MS = 10_000
# Overdue cars: another car must have crossed this much (x expected time) after the late one.
LIVE_TRACK_FACTOR = 1.2
BORROWED_ESTIMATE_FACTOR = 1.5

PauseReason = Literal["pace_car", "link", "cu_halt"]
_PAUSE_REASONS: tuple[PauseReason, ...] = ("link", "cu_halt", "pace_car")  # shown first to last


@dataclass
class _Car:
    address: int
    laps: int = 0
    last_ts: int | None = None  # CU timestamp of the last counted crossing (None = not crossed)
    last_lap_ms: int | None = None
    best_lap_ms: int | None = None
    valid_sum: int = 0
    valid_count: int = 0
    lap_times: list[int] = field(default_factory=list)
    total_time_ms: int | None = None
    line_ms: list[int] = field(default_factory=list)  # race time of the start pass, lap 1, ...
    fuel: int | None = None
    in_pit: bool = False
    pit_entered_ms: int = 0
    pit_change_ms: int | None = None  # race time of the first frame of a pending pit change
    pit_change_frames: int = 0
    pit_stops: int = 0
    penalty_ms: int = 0  # time penalties (false start), part of the ranking
    low_fuel_armed: bool = True
    finished: bool = False
    # sectors
    marks: dict[int, int] = field(default_factory=dict)  # sensor -> CU ts, current lap
    sensor_ts: dict[int, int] = field(default_factory=dict)  # sensor -> last accepted CU ts
    cur: dict[int, int | None] = field(default_factory=dict)  # closing sensor -> split
    last: dict[int, int | None] = field(default_factory=dict)
    best_sec: dict[int, int] = field(default_factory=dict)
    seg_est: dict[str, int] = field(default_factory=dict)
    line_ok: bool = True  # last_ts is this lap's start (False after a missed line crossing)
    seg_pit: bool = False  # the segment in progress included a pit stop
    last_crossing: Crossing | None = None
    # Roadmap wave 1 (docs/PROTOCOL.md). Incidents (brief IB):
    incident: Incident | None = None
    incidents: int = 0
    incident_lost_ms: int = 0
    watch_from_ms: int = 0  # overdue detection anchor (see PROTOCOL "Incidents")
    watch_after_crossing: bool = False  # no detection until the next counted crossing
    # Fuel strategy (brief F):
    fuel_laps: list[int | None] = field(default_factory=list)  # level at the end of each lap
    fuel_strategy: FuelStrategy | None = None
    lap_pit: bool = False  # the lap in progress included a pit stop
    stint_start_laps: int = 0  # laps counted when the current stint began (race start / pit exit)
    stint_start_fuel: int | None = None  # fuel level at that moment (None = not known yet)
    fuel_rate: float | None = None  # last per-lap rate measured over a stint

    @property
    def crossed(self) -> bool:
        return self.last_ts is not None

    @property
    def ranked_time_ms(self) -> int:
        """Race time used for the ranking: last crossing plus time penalties."""
        return (self.total_time_ms or 0) + self.penalty_ms


class RaceEngine:
    def __init__(
        self,
        cars: list[CarConfig],
        config: RaceConfig | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._clock = clock
        self.config = config or RaceConfig()
        self.race_id: int | None = None
        self._configs: dict[int, CarConfig] = {c.address: c for c in cars}
        self._phase = RacePhase.IDLE
        # Light 1 was showing when the race was stopped / reset: a CU that keeps reporting it
        # has not been pressed again, so it must not auto-prepare a new race.
        self._stale_light: int | None = None
        self._cancelled_sequence = False  # ignore the rest of a countdown that was stopped
        self._press_until: float | None = None  # host clock: our last START may still show up
        self._idle_config = self.config  # config of the next race
        self._declared: list[int] = []
        # Session rules (event mode): kept across races until changed by the controller.
        self._by_best_lap = False
        self._false_start_rule: FalseStartRule | None = None
        self._next_rules: tuple[bool, FalseStartRule | None] = (False, None)
        self._reset_runtime()

    # ------------------------------------------------------------------ lifecycle

    def _reset_runtime(self) -> None:
        self._cars: dict[int, _Car] = {a: _Car(a) for a in self._configs}
        self._laps: list[Lap] = []
        self._best: BestLapRecord | None = None
        self._free_run = False
        self._start_light = 0
        self._fuel_mode = False
        self._pit_lane = False
        self._sequence_seen = False
        self._jump_candidate: int | None = None  # first car crossing during lights 2..6
        self._go_host: float | None = None
        self._cu_origin: int | None = None
        self._resync: set[int] = set()  # cars whose next crossing re-anchors (after resync)
        self._pending_resync = False  # check the CU timestamp domain on the next Timer
        self._race_ms = 0
        self._sync_race_ms = 0
        self._sync_host: float | None = None
        self._last_crossing_ms = 0
        self._idle_emitted = False
        self._finishing = False
        self._finish_started_ms = 0  # race clock (CU time) of the end of the race time / flag
        self._grace_ms = 0
        self._aborted = False
        self._start_aborted = False
        self._jumped: int | None = None
        self._pause_reasons: set[PauseReason] = set()
        self._pauses: list[tuple[int, int | None]] = []  # race clock (from, to); None = open
        self._zero_seen = False  # the last Status of the running race showed light 0
        self._ranking: list[int] = []  # running order of a race (addresses that have crossed)
        self._ranking_ms = 0  # latest line crossing the running order knows about
        self._seen_sensors: set[int] = set()
        self._best_sec: dict[int, int] = {}  # closing sensor -> overall best split
        self._order: list[int] = []
        self._rebuild_order()

    # ------------------------------------------------------------------ sectors setup

    def set_declared_sensors(self, sensors: list[int]) -> None:
        """Declare the Check Lane sensors of the layout in DRIVING order (e.g. ``[2, 3]``).

        Values other than 2/3 and duplicates are dropped. An empty list means "undeclared":
        the order is then fixed by sensor number as sensors are seen. Safe to call at any
        time; if the resulting sector order changes, data of the redefined stretches is
        dropped (see module docstring).
        """
        seen: list[int] = []
        for sensor in sensors:
            if sensor in (2, 3) and sensor not in seen:
                seen.append(sensor)
        self._declared = seen
        self._rebuild_order()

    def _rebuild_order(self) -> None:
        top = max(self._seen_sensors, default=1)
        order = list(self._declared)
        order += [n for n in range(2, top + 1) if n not in order]
        if order != self._order:
            old = self._stretches(self._order)
            self._order = order
            self._drop_redefined(old, self._stretches(order))

    @staticmethod
    def _stretches(order: list[int]) -> dict[int, int]:
        """Sector closing sensor -> sensor it starts from (the line is 1)."""
        return dict(zip([*order, 1], [1, *order], strict=True))

    def _drop_redefined(self, old: dict[int, int], new: dict[int, int]) -> None:
        """Forget sector data and segment estimates of stretches whose endpoints changed.

        Stretches that still run between the same two sensors keep their data, so discovering
        sensor 3 does not wipe what was learned for line -> sensor 2.
        """
        stale = {k for k, start in old.items() if new.get(k) != start}
        stale_segments = {f"{start}>{k}" for k, start in old.items() if k in stale}
        for key in stale:
            self._best_sec.pop(key, None)
        for car in self._cars.values():
            for key in stale:
                car.cur.pop(key, None)
                car.last.pop(key, None)
                car.best_sec.pop(key, None)
            for seg in stale_segments:
                car.seg_est.pop(seg, None)

    def set_session_rules(
        self, *, by_best_lap: bool = False, false_start: FalseStartRule | None = None
    ) -> None:
        """Ranking and false start accounting of the event session (defaults: no event).

        They take effect at the next :meth:`prepare` (also the automatic one when START is
        pressed on the CU) or :meth:`reset`, right away while IDLE: a race in progress or a
        finished one keeps the rules it ran with (its final order does not change).
        """
        self._next_rules = (by_best_lap, false_start)
        if self._phase is RacePhase.IDLE:
            self._apply_rules()

    def _apply_rules(self) -> None:
        self._by_best_lap, self._false_start_rule = self._next_rules

    @property
    def by_best_lap(self) -> bool:
        return self._by_best_lap

    @property
    def false_start_rule(self) -> FalseStartRule | None:
        return self._false_start_rule

    def prepare(self, config: RaceConfig) -> None:
        """Arm a new race (phase STARTING) and clear all race data."""
        self.config = config
        self._stale_light = None
        self._cancelled_sequence = False
        self._press_until = None
        self._apply_rules()
        self._reset_runtime()
        self._phase = RacePhase.STARTING

    def rearm(self) -> bool:
        """Start over after a false start (the caller presses START again).

        Same race, same config, and the penalties of the false start stay. Returns False (and
        does nothing) unless the CU aborted the countdown (``RaceState.start_aborted``).
        """
        if self._phase is not RacePhase.STARTING or not self._start_aborted:
            return False
        self._clear_false_start()
        self._sequence_seen = False
        return True

    def _clear_false_start(self) -> None:
        self._start_aborted = False
        self._jumped = None
        self._jump_candidate = None

    @property
    def free_run(self) -> bool:
        return self._free_run

    @staticmethod
    def _free_config(config: RaceConfig) -> RaceConfig:
        incidents = config.incidents.model_copy(update={"detect": False, "auto_pace_car": False})
        return config.model_copy(update={"mode": RaceMode.PRACTICE, "incidents": incidents})

    def begin_free_run(self) -> list[RaceEvent]:
        """Start timing without a start sequence (only from IDLE, see the module docstring)."""
        if self._phase is not RacePhase.IDLE or self.start_ignored:
            return []
        light, fuel, pit = self._start_light, self._fuel_mode, self._pit_lane
        self._reset_runtime()
        self._start_light, self._fuel_mode, self._pit_lane = light, fuel, pit
        self.config = self._free_config(self._idle_config)
        self._free_run = True
        return self._begin_running()

    @property
    def armed_only(self) -> bool:
        """STARTING, but the countdown has not begun: the race format can still change."""
        return self._phase is RacePhase.STARTING and not self._sequence_seen

    def set_idle_config(self, config: RaceConfig) -> None:
        """The config of the next race; a free run in progress takes over its limits.

        A race that is on or finished keeps its own config until prepare / reset.
        """
        self._idle_config = config
        if self._free_run:
            self.config = self._free_config(config)
        elif self._phase is RacePhase.IDLE:
            self.config = config

    def reset(self, *, pressed: bool = False) -> None:
        """Back to IDLE without any event; also the way to abandon a start.

        ``pressed``: the app has just sent START, see the module docstring.
        """
        self.config = self._idle_config
        self._apply_rules()
        self._cancel_lights(pressed)
        self._reset_runtime()
        self._phase = RacePhase.IDLE

    @property
    def start_ignored(self) -> bool:
        """The CU may still be counting down a start that was stopped or reset."""
        return self._cancelled_sequence or (
            self._press_until is not None and self._clock() <= self._press_until
        )

    def _cancel_lights(self, pressed: bool) -> None:
        """Remember what the CU is showing, so that it does not start a race by itself.

        Only ever adds: a reset right after a stop must not forget what the stop noted.
        """
        if 2 <= self._start_light <= 6:
            self._cancelled_sequence = True
        elif self._start_light == 1:
            self._stale_light = 1
        if pressed:
            self._press_until = self._clock() + PRESS_SETTLE_S

    def _start_pressed_on_cu(self, light: int) -> bool:
        """Is this light a START press on the CU, not the rest of a countdown we gave up?"""
        if self._cancelled_sequence and not 1 <= light <= 6:
            self._cancelled_sequence = False
        if self._stale_light is not None and light != self._stale_light:
            self._stale_light = None  # the CU's light changed: levels count again
        if self._press_until is not None:
            if self._clock() > self._press_until:
                self._press_until = None
            elif light == 1:
                self._stale_light = 1  # our own press armed the CU
            elif 2 <= light <= 6:
                self._cancelled_sequence = True
        return 1 <= light <= 6 and self._stale_light is None and not self._cancelled_sequence

    def resync_clock(self) -> None:
        """The link to the CU was re-established: verify its timestamp domain on the next Timer.

        A plain link drop keeps the CU running, so its timestamps continue in the same domain
        and laps keep counting normally. If the CU was power-cycled its clock restarted: the
        next Timer then lands far from the race clock, ``cu_origin`` is re-anchored and each
        car's next crossing only sets a new reference (no lap). See :meth:`_check_resync`.
        """
        self._pending_resync = True
        self._cancelled_sequence = False
        self._press_until = None
        self._zero_seen = False
        if self._phase is RacePhase.STARTING:
            self._start_light = 0  # unknown: a 0 seen now does not mean "START taken back"
        if self._emitting():  # the silence of the link is not a stalled car
            self._advance_clock()
            self._restart_watch()

    def update_cars(self, cars: list[CarConfig]) -> None:
        """Names/colors may change at any time; runtime data of existing cars is kept."""
        self._configs = {c.address: c for c in cars}
        for address in self._configs:
            self._cars.setdefault(address, _Car(address))

    def start_now(self) -> list[RaceEvent]:
        """Go to RUNNING immediately (fallback when the start lights are not observed)."""
        if self._phase in (RacePhase.RUNNING, RacePhase.PAUSED):
            return []
        if self._phase in (RacePhase.IDLE, RacePhase.FINISHED):
            self.prepare(self._idle_config)
        return self._begin_running()

    def set_paused(self, paused: bool, reason: PauseReason = "pace_car") -> list[RaceEvent]:
        """Set or clear one reason to pause; the race runs again when no reason is left.

        ``pace_car``: the controller toggled the pace car (Status has no pace-car flag);
        ``link``: the track was disconnected.
        """
        if not self._emitting():
            return []
        if paused:
            self._pause_reasons.add(reason)
            if self._phase is RacePhase.RUNNING:
                self._advance_clock()
                self._phase = RacePhase.PAUSED
                self._pauses.append((self._race_ms, None))
        elif self._phase is RacePhase.PAUSED:
            self._pause_reasons.discard(reason)
            if not self._pause_reasons:
                self._advance_clock()
                self._phase = RacePhase.RUNNING
                self._pauses[-1] = (self._pauses[-1][0], self._race_ms)
                self._last_crossing_ms = self._race_ms  # the pause was not idle time
                self._restart_watch()  # cars were held: watch them from now
        return []

    @property
    def pause_reason(self) -> PauseReason | None:
        if self._phase is not RacePhase.PAUSED:
            return None
        return next((r for r in _PAUSE_REASONS if r in self._pause_reasons), None)

    def _paused_ms(self, until: int) -> int:
        """Paused time on the race clock before ``until``."""
        return sum(
            max(0, (until if end is None else min(end, until)) - start)
            for start, end in self._pauses
        )

    def _active_ms(self, at: int) -> int:
        """Race time without the pauses: the clock of a TIMED race."""
        return at - self._paused_ms(at)

    def _overlaps_pause(self, start: int, end: int) -> bool:
        return any(a < end and (b is None or b > start) for a, b in self._pauses)

    def stop(self, *, pressed: bool = False) -> list[RaceEvent]:
        """End the race. In STARTING there is none yet: like :meth:`reset`, without events."""
        if self._phase in (RacePhase.IDLE, RacePhase.FINISHED):
            return []
        if self._phase is RacePhase.STARTING:
            self.reset(pressed=pressed)
            return []
        self._cancel_lights(pressed)
        self._advance_clock()
        regular = (
            self.config.mode is RaceMode.PRACTICE
            or self._finishing
            or self._time_is_up(self._race_ms)
        )
        return self._finish_race(aborted=not regular)

    @property
    def phase(self) -> RacePhase:
        return self._phase

    def _begin_running(self) -> list[RaceEvent]:
        self._phase = RacePhase.RUNNING
        self._clear_false_start()
        self._go_host = self._clock()
        self._race_ms = 0
        self._sync_race_ms = 0
        self._sync_host = self._go_host
        self._last_crossing_ms = 0
        addresses = sorted(a for a in self._configs if a <= 5)
        return [
            RaceStarted(
                mode=self.config.mode,
                addresses=addresses,
                free_run=self._free_run,
                race_time_ms=0,
            )
        ]

    # ------------------------------------------------------------------ clock

    def _advance_clock(self) -> None:
        """Extrapolate the race clock with the host clock (monotonic clamp)."""
        if self._go_host is None or self._sync_host is None:
            return
        now = self._clock()
        if self._cu_origin is None:
            candidate = (now - self._go_host) * 1000
        else:
            candidate = self._sync_race_ms + (now - self._sync_host) * 1000
        self._race_ms = max(self._race_ms, int(candidate))

    def _anchor(self, ts: int) -> None:
        """Map ``ts`` to the current race clock (call :meth:`_advance_clock` first)."""
        self._cu_origin = (ts - self._race_ms) % TIMESTAMP_MODULO

    def _check_resync(self, ts: int) -> None:
        """First Timer after :meth:`resync_clock`: keep or re-anchor the CU timestamp domain.

        The domain is intact when ``ts`` maps to (about) the current race clock. Otherwise the
        CU restarted: re-anchor ``cu_origin`` on the CU-synced race clock (so the clock stays
        monotonic and host/CU skew is not reintroduced) and make every car that has crossed
        re-anchor its reference on its next crossing (including the car of this Timer).
        """
        self._pending_resync = False
        if self._cu_origin is None:  # no Timer seen yet: the first one anchors normally
            return
        self._advance_clock()
        diff = ts_diff(ts, self._cu_origin)  # unsigned: a small backward jump is ~2**32
        tolerance = max(60_000, 2 * self.config.max_lap_ms)
        if diff < _HALF_MODULO and abs(diff - self._race_ms) <= tolerance:
            return
        self._anchor(ts)
        self._resync |= {a for a, c in self._cars.items() if c.crossed}

    def _race_time_for(self, ts: int) -> int:
        """Race time of a CU timestamp; anchors ``cu_origin`` on the first call."""
        assert self._go_host is not None
        if self._pending_resync:
            self._check_resync(ts)
        if self._cu_origin is None:
            self._advance_clock()  # before the first Timer: host time elapsed since go
            self._anchor(ts)
        diff = ts_diff(ts, self._cu_origin)
        if diff >= _HALF_MODULO:  # crossing older than the anchor (buffered): clamp
            diff = 0
        if diff >= self._race_ms:  # re-sync forward only
            self._race_ms = diff
            self._sync_race_ms = diff
            self._sync_host = self._clock()
        return diff

    # ------------------------------------------------------------------ state

    @property
    def _ranks_by_best_lap(self) -> bool:
        return self._by_best_lap or self.config.mode is RaceMode.PRACTICE

    def _standings(self) -> list[_Car]:
        if not self._ranks_by_best_lap:
            return [self._cars[a] for a in self._ranking]
        # Best valid lap asc; cars without one after them, by laps and time.
        return sorted(
            (c for c in self._cars.values() if c.crossed),
            key=lambda c: (
                c.best_lap_ms is None,
                c.best_lap_ms or 0,
                -c.laps,
                c.ranked_time_ms,
                c.address,
            ),
        )

    @staticmethod
    def _laps_down(car: _Car, other: _Car) -> int:
        """Whole laps ``car`` is behind ``other`` on the track.

        A lap that ``other`` completed after ``car``'s last crossing is the one ``car`` is still
        driving, so it does not count yet.
        """
        laps = other.laps - car.laps
        if laps > 0 and other.line_ms[-1] > car.line_ms[-1]:
            laps -= 1
        return max(0, laps)

    def _is_ahead(self, car: _Car, other: _Car) -> bool:
        """Is ``car`` ahead of ``other`` in a race (see "Ranking" in the module docstring)?"""
        if car.laps < other.laps:
            return not self._is_ahead(other, car)
        common = other.laps
        if car.laps > common:
            if self._laps_down(other, car) > 0:
                return True
            # ``other`` has not completed the next lap by now, so it can only be later there.
            if car.line_ms[common + 1] + car.penalty_ms <= self._ranking_ms + other.penalty_ms:
                return True
        mine = (car.line_ms[common] + car.penalty_ms, car.address)
        return mine < (other.line_ms[common] + other.penalty_ms, other.address)

    def _rerank(self, car: _Car) -> None:
        """Move ``car`` to its place in the running order, past one neighbour at a time."""
        order = self._ranking
        if car.address not in order:
            order.append(car.address)
        i = order.index(car.address)
        while i > 0 and self._is_ahead(car, self._cars[order[i - 1]]):
            order[i - 1], order[i] = order[i], order[i - 1]
            i -= 1
        while i + 1 < len(order) and self._is_ahead(self._cars[order[i + 1]], car):
            order[i], order[i + 1] = order[i + 1], order[i]
            i += 1

    def _line_crossed(self, car: _Car, race_t: int) -> None:
        """The start pass or a completed lap (``car.laps`` is up to date)."""
        car.total_time_ms = race_t
        car.line_ms.append(race_t)
        self._ranking_ms = max(self._ranking_ms, race_t)
        self._rerank(car)

    def _add_penalty(self, car: _Car, penalty_ms: int) -> None:
        car.penalty_ms += penalty_ms
        if car.crossed:
            self._rerank(car)

    def _position_changes(self, old: list[int], race_t: int) -> list[RaceEvent]:
        """One event per car that gained places since the order ``old``."""
        if self._ranks_by_best_lap or old == self._ranking:
            return []
        before = {a: i + 1 for i, a in enumerate(old)}
        events: list[RaceEvent] = []
        for index, address in enumerate(self._ranking):
            was = before[address]
            if index + 1 >= was:
                continue
            passed = next((a for a in self._ranking[index + 1 :] if before[a] < was), None)
            events.append(
                PositionChange(
                    address=address,
                    old_position=was,
                    new_position=index + 1,
                    passed_address=passed,
                    race_time_ms=race_t,
                )
            )
        return events

    def _field_lap_ms(self) -> int:
        """Average valid lap of the whole field (0 = none): what a lap is worth in time."""
        count = sum(c.valid_count for c in self._cars.values())
        return round(sum(c.valid_sum for c in self._cars.values()) / count) if count else 0

    def _final_order(self) -> list[int]:
        """The result of a race (see "Ranking" in the module docstring).

        Every car starts behind the cars with more laps and moves up past those it beats, but
        never past a car it does not beat. So equal penalties never change the order.
        """
        lap_ms = self._field_lap_ms()

        def beats(car: _Car, other: _Car) -> bool:
            """Does ``car`` get past ``other``, which has more laps, thanks to the penalties?"""
            extra = other.penalty_ms - car.penalty_ms
            # Without a completed lap nobody is classified ahead of a car that has one.
            if not car.laps or other.laps == car.laps or extra <= 0 or not lap_ms:
                return False
            lost, rest = divmod(extra, lap_ms)
            theirs = (lost - other.laps, (other.total_time_ms or 0) + rest)
            return (-car.laps, car.total_time_ms or 0) < theirs

        cars = [self._cars[a] for a in self._ranking]
        result: list[_Car] = []
        for car in sorted(cars, key=lambda c: (-c.laps, c.ranked_time_ms, c.address)):
            i = len(result)
            while i > 0 and beats(car, result[i - 1]):
                i -= 1
            result.insert(i, car)
        return [c.address for c in result]

    def _gap(self, car: _Car, other: _Car) -> tuple[int | None, int]:
        """(gap in ms, gap in laps) of ``car`` behind ``other`` in the current ranking."""
        if self._ranks_by_best_lap:
            if car.best_lap_ms is None or other.best_lap_ms is None:
                return None, 0
            return car.best_lap_ms - other.best_lap_ms, 0
        if self._phase is RacePhase.FINISHED:
            return self._final_gap(car, other)
        laps = self._laps_down(car, other)
        if laps > 0:
            return None, laps
        common = min(car.laps, other.laps)
        gap = car.line_ms[common] + car.penalty_ms - other.line_ms[common] - other.penalty_ms
        # Negative: ``other`` got past since then. The gap is known at ``car``'s next crossing.
        return (gap if gap >= 0 else None), 0

    def _final_gap(self, car: _Car, other: _Car) -> tuple[int | None, int]:
        """:meth:`_gap` in the result of a race: completed laps, else time plus penalties."""
        laps = other.laps - car.laps
        if laps > 0:
            return None, laps
        # More laps, but behind because of a penalty: the time ``other`` would need for them.
        gap = car.ranked_time_ms - other.ranked_time_ms + laps * self._field_lap_ms()
        return (gap if gap >= 0 else None), 0

    def _name_color(self, address: int) -> tuple[str, str]:
        cfg = self._configs.get(address)
        if cfg is not None:
            return cfg.name, cfg.color
        defaults = default_cars()
        if address < len(defaults):
            return defaults[address].name, defaults[address].color
        return f"Car {address + 1}", "#888888"

    @property
    def laps(self) -> list[Lap]:
        return [lap.model_copy() for lap in self._laps]

    @property
    def state(self) -> RaceState:
        if self._phase in (RacePhase.RUNNING, RacePhase.PAUSED):
            self._advance_clock()
        standings = self._standings()
        cars: list[CarState] = []
        leader = standings[0] if standings else None
        for index, car in enumerate(standings):
            ahead = standings[index - 1] if index > 0 else None
            gap_leader: int | None = None
            gap_laps = 0
            gap_ahead: int | None = None
            if leader is not None and car is not leader:
                gap_leader, gap_laps = self._gap(car, leader)
            if ahead is not None:
                gap_ahead, _ = self._gap(car, ahead)
            cars.append(self._car_state(car, index + 1, gap_leader, gap_laps, gap_ahead))
        unplaced = sorted(
            a for a, c in self._cars.items() if not c.crossed and (a <= 5 and a in self._configs)
        )
        cars.extend(self._car_state(self._cars[a], None, None, 0, None) for a in unplaced)

        remaining_ms = None
        remaining_laps = None
        if self.config.mode is RaceMode.TIMED and self._phase is not RacePhase.IDLE:
            remaining_ms = self._time_left_ms()
        if self.config.mode is RaceMode.LAPS and self._phase is not RacePhase.IDLE:
            remaining_laps = max(0, self.config.target_laps - self._most_laps())
        return RaceState(
            race_id=self.race_id,
            phase=self._phase,
            free_run=self._free_run,
            config=self.config.model_copy(),
            start_light=self._start_light,
            race_time_ms=self._race_ms,
            remaining_ms=remaining_ms,
            remaining_laps=remaining_laps,
            fuel_mode=self._fuel_mode,
            pit_lane=self._pit_lane,
            cars=cars,
            best_lap=self._best.model_copy() if self._best else None,
            num_sectors=self._num_sectors,
            best_sectors=self._overall_best_sectors(),
            finishing=self._finishing and self._emitting(),
            finishing_ends_ms=self._finishing_ends_ms(),
            pause_reason=self.pause_reason,
            aborted=self._aborted,
            start_aborted=self._start_aborted,
            jumped_address=self._jumped,
            by_best_lap=self._ranks_by_best_lap,
        )

    def _most_laps(self) -> int:
        return max((c.laps for c in self._cars.values()), default=0)

    @property
    def _num_sectors(self) -> int:
        return 1 + len(self._order)

    def _sector_keys(self) -> list[int]:
        """Closing sensor of each sector in order; the last sector closes at the line (1)."""
        return [*self._order, 1]

    def _overall_best_sectors(self) -> list[int | None]:
        if not self._order:
            return [self._best.lap_ms if self._best else None]
        return [self._best_sec.get(k) for k in self._sector_keys()]

    def _car_state(
        self,
        car: _Car,
        position: int | None,
        gap_leader: int | None,
        gap_laps: int,
        gap_ahead: int | None,
    ) -> CarState:
        name, color = self._name_color(car.address)
        avg = round(car.valid_sum / car.valid_count) if car.valid_count else None
        keys = self._sector_keys()
        if self._order:
            current = [car.cur.get(k) for k in keys]
            last = [car.last.get(k) for k in keys]
            best = [car.best_sec.get(k) for k in keys]
        else:
            current = [None]
            last = [car.last_lap_ms]
            best = [car.best_lap_ms]
        return CarState(
            address=car.address,
            name=name,
            color=color,
            laps=car.laps,
            last_lap_ms=car.last_lap_ms,
            best_lap_ms=car.best_lap_ms,
            avg_lap_ms=avg,
            total_time_ms=car.total_time_ms,
            position=position,
            gap_to_leader_ms=gap_leader,
            gap_to_leader_laps=gap_laps,
            gap_to_ahead_ms=gap_ahead,
            fuel=car.fuel if self._fuel_mode else None,
            in_pit=car.in_pit,
            pit_stops=car.pit_stops,
            finished=car.finished,
            lap_times=list(car.lap_times),
            line_ms=list(car.line_ms),
            current_sectors=current,
            last_sectors=last,
            best_sectors=best,
            last_crossing=car.last_crossing.model_copy() if car.last_crossing else None,
            segment_estimates=dict(car.seg_est),
            penalty_ms=car.penalty_ms,
            logo_id=self._configs[car.address].logo_id if car.address in self._configs else None,
            incident=car.incident.model_copy() if car.incident else None,
            incidents=car.incidents,
            incident_lost_ms=car.incident_lost_ms,
            fuel_strategy=(
                car.fuel_strategy.model_copy() if car.fuel_strategy and self._fuel_mode else None
            ),
            fuel_laps=list(car.fuel_laps) if self._fuel_mode else [],
        )

    # ------------------------------------------------------------------ input

    def handle(self, msg: Timer | Status) -> list[RaceEvent]:
        if isinstance(msg, Timer):
            return self._on_timer(msg)
        return self._on_status(msg)

    def _emitting(self) -> bool:
        return self._phase in (RacePhase.RUNNING, RacePhase.PAUSED)

    # ---- status

    def _on_status(self, msg: Status) -> list[RaceEvent]:
        events: list[RaceEvent] = []
        previous_light = self._start_light
        self._start_light = msg.start
        self._fuel_mode = bool(msg.mode & MODE_FUEL)
        self._pit_lane = bool(msg.mode & MODE_PIT_LANE)

        pressed = self._start_pressed_on_cu(msg.start)
        if pressed and (self._free_run or self._phase in (RacePhase.IDLE, RacePhase.FINISHED)):
            # The user pressed START on the CU itself (an observed transition into the light
            # sequence, not what is left over from before a stop): do not drop the race.
            self.prepare(self._idle_config)
            self._start_light = msg.start
            self._fuel_mode = bool(msg.mode & MODE_FUEL)
            self._pit_lane = bool(msg.mode & MODE_PIT_LANE)
        if self._phase is RacePhase.STARTING:
            if 2 <= msg.start <= 6:  # light 1 is only "armed": no countdown yet
                self._sequence_seen = True
                self._start_aborted = False
                self._jumped = None
            elif msg.start in (0, 7) and self._sequence_seen:
                events.extend(self._begin_running())
            elif msg.start == 0 and previous_light == 1:
                self.reset()  # START was taken back on the CU before the countdown
                self._fuel_mode = bool(msg.mode & MODE_FUEL)
                self._pit_lane = bool(msg.mode & MODE_PIT_LANE)
            elif msg.start in (8, 9):
                self._sequence_seen = False  # false start: stay in STARTING
                if previous_light not in (8, 9):  # once per false start, not per frame
                    events.extend(self._false_start())
        self._watch_cu_halt(msg.start)

        emit = self._emitting()
        if emit:  # the clock of a finished race stands still
            self._advance_clock()
        threshold = self.config.low_fuel_threshold
        for address in range(min(len(msg.fuel), len(msg.pit))):
            car = self._cars.get(address)
            if car is None or not car.crossed:
                # Empty slots report fuel 0: ignore fuel/pit until the car has crossed the line.
                continue
            if self._fuel_mode:
                fuel = msg.fuel[address]
                car.fuel = fuel
                if fuel <= threshold:
                    if car.low_fuel_armed:
                        car.low_fuel_armed = False
                        if emit:
                            events.append(
                                LowFuel(address=address, fuel=fuel, race_time_ms=self._race_ms)
                            )
                else:
                    car.low_fuel_armed = True
            in_pit = bool(msg.pit[address])
            if in_pit == car.in_pit:
                car.pit_change_ms = None  # back to the settled value: it was a blip
                car.pit_change_frames = 0
                continue
            # Debounce: a corrupted / transient frame must not make a phantom pit stop, so a
            # change counts only after PIT_CONFIRM_FRAMES consecutive frames with the new value.
            if car.pit_change_ms is None:
                car.pit_change_ms = self._race_ms  # first frame of the new state
                car.pit_change_frames = 0
            car.pit_change_frames += 1
            if car.pit_change_frames < PIT_CONFIRM_FRAMES:
                continue
            changed_ms = car.pit_change_ms
            car.pit_change_ms = None
            car.pit_change_frames = 0
            if in_pit:
                car.in_pit = True
                car.pit_entered_ms = changed_ms
                car.seg_pit = True
                if emit:  # a drive into the pit after the flag is not part of the result
                    car.pit_stops += 1
                car.lap_pit = True
                if emit:
                    events.append(PitEntry(address=address, race_time_ms=self._race_ms))
            else:
                car.in_pit = False
                car.watch_from_ms = self._race_ms  # incident watch restarts at the pit exit
                # A new stint starts at the pit exit, from the refuelled level (if known).
                car.stint_start_laps = car.laps
                car.stint_start_fuel = car.fuel if self._fuel_mode else None
                if emit:
                    events.append(
                        PitExit(
                            address=address,
                            duration_ms=max(0, changed_ms - car.pit_entered_ms),
                            fuel=car.fuel if self._fuel_mode else None,
                            race_time_ms=self._race_ms,
                        )
                    )
        self._update_fuel_strategy()
        return events

    def _watch_cu_halt(self, light: int) -> None:
        """START on the CU during the race halts it; the race goes on at light 0 or 7.

        Only the observed change 0 -> 1..6 counts: ``start_now`` can begin a race while light 1
        is still showing.
        """
        if not self._emitting():
            return
        if self._phase is RacePhase.RUNNING and self._zero_seen and 1 <= light <= 6:
            self.set_paused(True, "cu_halt")
        elif light in (0, 7):
            self.set_paused(False, "cu_halt")
        self._zero_seen = light == 0

    def _false_start(self) -> list[RaceEvent]:
        """Apply the false start rule to the inferred candidate (see the module docstring)."""
        candidate, self._jump_candidate = self._jump_candidate, None
        self._start_aborted = True
        rule = self._false_start_rule or FalseStartRule(action="warn")
        if rule.action == "ignore":
            return []
        self._jumped = candidate
        if rule.action == "penalty":
            if candidate is None:
                return [FalseStart(address=None, action="warn")]
            penalty = rule.penalty_s * 1000
            car = self._cars.get(candidate)
            if car is None:
                car = self._cars[candidate] = _Car(candidate)
            self._add_penalty(car, penalty)
            return [FalseStart(address=candidate, action="penalty", penalty_ms=penalty)]
        return [FalseStart(address=candidate, action=rule.action)]

    # ---- timer

    def _note_jump(self, msg: Timer) -> None:
        """A line crossing during the countdown (lights 2..6): remember the first car."""
        if (
            self._phase is RacePhase.STARTING
            and 2 <= self._start_light <= 6
            and msg.sector == 1
            and self._jump_candidate is None
            and (msg.address <= 5 or msg.address in self._configs)
        ):
            self._jump_candidate = msg.address

    def _on_timer(self, msg: Timer) -> list[RaceEvent]:
        if not self._emitting():
            self._note_jump(msg)
            return []
        race_t = self._race_time_for(msg.timestamp)  # anchors the clock on the first Timer
        if msg.sector not in (1, 2, 3):
            return []
        address = msg.address
        if address not in self._configs and address > 5:
            return []  # autonomous / pace car
        car = self._cars.get(address)
        if car is None:
            car = self._cars[address] = _Car(address)
        if car.finished:
            return []
        if msg.sector != 1:
            return self._on_sensor(car, msg.sector, msg.timestamp, race_t)

        if car.last_ts is None:  # start pass: not a lap
            car.last_ts = msg.timestamp
            self._line_crossed(car, race_t)
            self._new_lap_marks(car, race_t)
            return self._clear_incident(car, "crossing", race_t)
        if address in self._resync:  # first crossing after a CU restart: new reference
            self._resync.discard(address)
            car.last_ts = msg.timestamp
            self._new_lap_marks(car, race_t)
            return self._clear_incident(car, "crossing", race_t)

        lap_ms = ts_diff(msg.timestamp, car.last_ts)
        if lap_ms < self.config.min_lap_ms:
            return []  # double trigger: ignored, reference timestamp not moved
        if self._free_run and lap_ms > self.config.max_lap_ms:  # the car took a break
            car.last_ts = msg.timestamp
            self._new_lap_marks(car, race_t)
            return self._clear_incident(car, "crossing", race_t)

        events: list[RaceEvent] = self._clear_incident(car, "crossing", race_t)
        valid = lap_ms <= self.config.max_lap_ms and not self._overlaps_pause(
            race_t - lap_ms, race_t
        )
        sector_events = self._close_lap(car, msg.timestamp, lap_ms, valid, race_t)
        car.last_ts = msg.timestamp
        car.laps += 1
        old_order = list(self._ranking)
        self._line_crossed(car, race_t)
        car.last_lap_ms = lap_ms
        car.lap_times.append(lap_ms)
        self._record_fuel_lap(car)
        self._last_crossing_ms = race_t
        self._idle_emitted = False
        self._laps.append(
            Lap(
                address=address,
                lap_number=car.laps,
                lap_ms=lap_ms,
                race_time_ms=race_t,
                valid=valid,
            )
        )

        best_event: BestLap | None = None
        if valid:
            previous = car.best_lap_ms
            car.valid_sum += lap_ms
            car.valid_count += 1
            if previous is None or lap_ms < previous:
                car.best_lap_ms = lap_ms
            overall_prev = self._best.lap_ms if self._best else None
            is_overall = overall_prev is None or lap_ms < overall_prev
            if is_overall:
                self._best = BestLapRecord(address=address, lap_ms=lap_ms, lap_number=car.laps)
            if is_overall and overall_prev is not None:
                best_event = BestLap(
                    address=address,
                    lap_ms=lap_ms,
                    previous_ms=overall_prev,
                    overall=True,
                    race_time_ms=race_t,
                )
            elif not is_overall and previous is not None and lap_ms < previous:
                best_event = BestLap(
                    address=address,
                    lap_ms=lap_ms,
                    previous_ms=previous,
                    overall=False,
                    race_time_ms=race_t,
                )

        events.extend(sector_events)
        events.append(
            LapCompleted(
                address=address,
                lap_number=car.laps,
                lap_ms=lap_ms,
                position=self._standings().index(car) + 1,
                valid=valid,
                race_time_ms=race_t,
            )
        )
        if best_event is not None:
            events.append(best_event)

        events.extend(self._position_changes(old_order, race_t))
        events.extend(self._update_finishing(car, race_t))
        self._update_fuel_strategy()
        return events

    # ---- sectors

    def _new_lap_marks(self, car: _Car, race_t: int) -> None:
        """A line crossing that starts a fresh lap without closing one (start pass / re-anchor)."""
        car.marks.clear()
        car.cur.clear()
        car.sensor_ts.clear()  # a re-anchored CU clock makes old sensor timestamps meaningless
        car.line_ok = True
        car.seg_pit = car.in_pit
        car.last_crossing = Crossing(sensor=1, race_time_ms=race_t)
        self._watch_from_crossing(car, race_t)

    def _record_sector(self, car: _Car, key: int, split: int) -> tuple[bool, bool]:
        """Update personal/overall bests; returns (personal_best, overall_best) flags."""
        previous = car.best_sec.get(key)
        overall_prev = self._best_sec.get(key)
        is_overall = overall_prev is None or split < overall_prev
        if previous is None or split < previous:
            car.best_sec[key] = split
        if is_overall:
            self._best_sec[key] = split
        overall_flag = is_overall and overall_prev is not None
        personal_flag = not is_overall and previous is not None and split < previous
        return personal_flag, overall_flag

    def _learn_segment(self, car: _Car, a: int, b: int, duration: int, tainted: bool) -> None:
        """EWMA of valid segment times; ignores outliers, pit stops and pauses (``tainted``)."""
        if tainted or duration <= 0:
            return
        key = f"{a}>{b}"
        estimate = car.seg_est.get(key)
        if estimate is None:
            car.seg_est[key] = duration
        elif duration <= SEGMENT_OUTLIER_FACTOR * estimate:
            car.seg_est[key] = round(SEGMENT_ALPHA * duration + (1 - SEGMENT_ALPHA) * estimate)

    def _on_sensor(self, car: _Car, sensor: int, ts: int, race_t: int) -> list[RaceEvent]:
        """A Check Lane crossing (sensor 2 or 3)."""
        if not car.crossed or car.address in self._resync:
            return []
        previous_same = car.sensor_ts.get(sensor)
        if previous_same is not None and ts_diff(ts, previous_same) < SENSOR_DEBOUNCE_MS:
            return []  # double trigger
        if sensor not in self._seen_sensors:
            self._seen_sensors.add(sensor)
            self._rebuild_order()
        if sensor not in self._order:  # cannot happen: the order covers every seen number
            return []
        index = self._order.index(sensor)
        prev_sensor = self._order[index - 1] if index > 0 else 1
        if sensor in car.marks:  # the line crossing of this lap was missed
            car.marks.clear()
            car.cur.clear()
            car.line_ok = False
        if prev_sensor == 1:
            prev_ts = car.last_ts if car.line_ok else None
        else:
            prev_ts = car.marks.get(prev_sensor)
        split: int | None = None
        if prev_ts is not None:
            split = ts_diff(ts, prev_ts)
            if split > self.config.max_lap_ms:
                return []  # impossible split
        tainted = car.seg_pit or car.in_pit
        car.sensor_ts[sensor] = ts
        car.marks[sensor] = ts
        car.cur[sensor] = split
        car.last_crossing = Crossing(sensor=sensor, race_time_ms=race_t)
        self._watch_from_crossing(car, race_t)
        events = self._clear_incident(car, "crossing", race_t)
        car.seg_pit = car.in_pit
        if split is None:
            return events
        personal = overall = False
        if not self._overlaps_pause(race_t - split, race_t):
            self._learn_segment(car, prev_sensor, sensor, split, tainted)
            personal, overall = self._record_sector(car, sensor, split)
        return events + [
            SectorCompleted(
                address=car.address,
                lap_number=car.laps + 1,
                sector=index + 1,
                split_ms=split,
                personal_best=personal,
                overall_best=overall,
                race_time_ms=race_t,
            )
        ]

    def _close_lap(
        self, car: _Car, ts: int, lap_ms: int, valid: bool, race_t: int
    ) -> list[RaceEvent]:
        """Line crossing that completes a lap: closes the last sector and rolls the lap data.

        Called before ``car.laps`` is incremented and before ``last_ts`` moves.
        """
        events: list[RaceEvent] = []
        tainted = car.seg_pit or car.in_pit
        if not self._order:
            if valid:
                self._learn_segment(car, 1, 1, lap_ms, tainted)
        else:
            last_sensor = self._order[-1]
            split: int | None = None
            mark = car.marks.get(last_sensor)
            if mark is not None:
                split = ts_diff(ts, mark)
                if split > self.config.max_lap_ms:
                    split = None
            car.cur[1] = split
            if split is not None:
                personal = overall = False
                if valid:
                    self._learn_segment(car, last_sensor, 1, split, tainted)
                    personal, overall = self._record_sector(car, 1, split)
                events.append(
                    SectorCompleted(
                        address=car.address,
                        lap_number=car.laps + 1,  # not yet incremented: the lap just closed
                        sector=len(self._order) + 1,
                        split_ms=split,
                        personal_best=personal,
                        overall_best=overall,
                        race_time_ms=race_t,
                    )
                )
        car.last = dict(car.cur)
        car.cur.clear()
        car.marks.clear()
        car.line_ok = True
        car.seg_pit = car.in_pit
        car.last_crossing = Crossing(sensor=1, race_time_ms=race_t)
        self._watch_from_crossing(car, race_t)
        return events

    # ---- finishing

    def _time_left_ms(self) -> int:
        """TIMED: what is left of the race time; it stands still during a pause."""
        return max(0, self.config.duration_s * 1000 - self._active_ms(self._race_ms))

    def _time_is_up(self, race_ms: int) -> bool:
        duration_ms = self.config.duration_s * 1000
        return self.config.mode is RaceMode.TIMED and self._active_ms(race_ms) >= duration_ms

    def _begin_finishing(self, started_ms: int, leader: _Car | None) -> FinishingStarted:
        self._finishing = True
        self._finish_started_ms = started_ms
        self._grace_ms = self._finish_grace_ms(leader if leader and leader.finished else None)
        return FinishingStarted(
            mode=self.config.mode,
            leader=leader.address if leader else None,
            race_time_ms=self._race_ms,
        )

    def _begin_timed_finish(self, race_ms: int) -> FinishingStarted:
        """The race time ran out, at the latest at ``race_ms``: find the exact moment."""
        overtime = self._active_ms(race_ms) - self.config.duration_s * 1000
        standings = self._standings()
        return self._begin_finishing(race_ms - overtime, standings[0] if standings else None)

    def _update_finishing(self, car: _Car, race_t: int) -> list[RaceEvent]:
        """Called after a counted crossing of ``car``."""
        started: list[RaceEvent] = []
        if self.config.mode is RaceMode.LAPS and car.laps >= self.config.target_laps:
            car.finished = True
            if not self._finishing:
                started.append(self._begin_finishing(race_t, car))
            # Messages can arrive out of order: the flag fell at the earliest full distance.
            self._finish_started_ms = min(self._finish_started_ms, race_t)
        elif not self._finishing and self._time_is_up(race_t):
            started.append(self._begin_timed_finish(race_t))
        if self._finishing and race_t >= self._finish_started_ms:
            car.finished = True
        return self._maybe_finish() or started

    def _finish_grace_ms(self, done: _Car | None) -> int:
        """How long the race waits for the cars that still have to complete their lap."""

        def slowest(addresses: set[int]) -> float:
            laps: dict[int, list[int]] = {}
            for lap in self._laps:
                if lap.valid and lap.address in addresses:
                    laps.setdefault(lap.address, []).append(lap.lap_ms)
            return max((median(times) for times in laps.values()), default=0)

        everybody = {c.address for c in self._cars.values()}
        typical = slowest(everybody - {done.address} if done else everybody) or slowest(everybody)
        longest = self.config.max_lap_ms
        return min(max(GRACE_MIN_MS, int(GRACE_FACTOR * typical)), longest) if typical else longest

    def _finishing_ends_ms(self) -> int | None:
        """Race clock when the race closes without the stragglers (None while PAUSED)."""
        if not self._finishing or self._phase is not RacePhase.RUNNING:
            return None
        start = self._finish_started_ms
        held = self._paused_ms(self._race_ms) - self._paused_ms(start)
        return start + self._grace_ms + held

    def _maybe_finish(self) -> list[RaceEvent]:
        if not self._finishing or self._phase is RacePhase.FINISHED:
            return []
        ends_ms = self._finishing_ends_ms()
        timed_out = ends_ms is not None and self._race_ms >= ends_ms
        if timed_out or all(c.finished for c in self._cars.values() if c.crossed):
            return self._finish_race()
        return []

    def _finish_race(self, *, aborted: bool = False) -> list[RaceEvent]:
        # A START that halted this race is not a START for the next one.
        self._cancel_lights(False)
        events = self._close_incidents_at_end()
        if not aborted:
            events += self._apply_pit_penalties()
        if not self._ranks_by_best_lap:
            self._ranking = self._final_order()
        order = self._standings()
        self._phase = RacePhase.FINISHED
        self._aborted = aborted
        self._free_run = False
        return events + [
            RaceFinished(
                winner=order[0].address if order and order[0].laps > 0 else None,
                order=[c.address for c in order],
                race_time_ms=self._race_ms,
                aborted=aborted,
            )
        ]

    # ------------------------------------------------------------------ time-based

    def tick(self) -> list[RaceEvent]:
        if not self._emitting():
            return []
        self._advance_clock()
        events: list[RaceEvent] = self._check_incidents()
        started: list[RaceEvent] = []
        if not self._finishing and self._time_is_up(self._race_ms):
            started.append(self._begin_timed_finish(self._race_ms))
        if self._finishing:
            return events + (self._maybe_finish() or started)
        if (
            self._phase is RacePhase.RUNNING
            and not self._free_run
            and not self._idle_emitted
            and self._race_ms - self._last_crossing_ms >= self.config.idle_after_s * 1000
        ):
            self._idle_emitted = True
            events.append(
                Idle(
                    seconds=(self._race_ms - self._last_crossing_ms) // 1000,
                    race_time_ms=self._race_ms,
                )
            )
        return events

    # ------------------------------------------------------------------ roadmap wave 1 hooks
    # Call sites are fixed (contract commit); briefs IB and F fill in the bodies.

    # ---- incidents (brief IB; docs/PROTOCOL.md "Incidents")

    def _watch_from_crossing(self, car: _Car, race_t: int) -> None:
        """A counted crossing (it updated ``last_crossing``) restarts the incident watch."""
        car.watch_from_ms = race_t
        car.watch_after_crossing = False

    def _restart_watch(self) -> None:
        """Resume from PAUSED / CU resync: every car is watched from the current race time."""
        for car in self._cars.values():
            car.watch_from_ms = self._race_ms

    def _stretch(self, car: _Car) -> tuple[int, int] | None:
        """(from sensor, to sensor) of the stretch the car is driving; the line is 1."""
        crossing = car.last_crossing
        if crossing is None:
            return None
        if not self._order:
            return (1, 1)
        if crossing.sensor == 1:
            return (1, self._order[0])
        if crossing.sensor in self._order:
            index = self._order.index(crossing.sensor)
            following = self._order[index + 1] if index + 1 < len(self._order) else 1
            return (crossing.sensor, following)
        return None

    def _expected_ms(self, car: _Car) -> int | None:
        """Time the car needs for its current stretch (None = nobody has driven it yet)."""
        stretch = self._stretch(car)
        if stretch is None:
            return None
        key = f"{stretch[0]}>{stretch[1]}"  # "1>1" without Check Lanes: the lap
        if key in car.seg_est:
            return car.seg_est[key]  # outlier-protected
        # First lap: measure it against the slowest of the others, with room for a slow car.
        others = [c.seg_est[key] for c in self._cars.values() if key in c.seg_est]
        return round(BORROWED_ESTIMATE_FACTOR * max(others)) if others else None

    def _track_is_live(self, car: _Car, since_ms: float) -> bool:
        """Did another car pass a sensor after ``since_ms``? A car on its own is always live."""
        others = [c for c in self._cars.values() if c is not car and c.last_crossing is not None]
        if all(c.finished for c in others):
            return True
        return any(c.last_crossing.race_time_ms > since_ms for c in others if c.last_crossing)

    def _open_incident(self, car: _Car, source: Literal["overdue", "marshal"]) -> list[RaceEvent]:
        stretch = self._stretch(car)
        incident = Incident(
            started_race_ms=self._race_ms,
            source=source,
            from_sensor=stretch[0] if stretch else None,
            to_sensor=stretch[1] if stretch else None,
        )
        car.incident = incident
        car.incidents += 1
        penalty_ms = self.config.incidents.penalty_s * 1000
        self._add_penalty(car, penalty_ms)
        return [
            IncidentStarted(
                address=car.address,
                source=source,
                from_sensor=incident.from_sensor,
                to_sensor=incident.to_sensor,
                count=car.incidents,
                penalty_ms=penalty_ms,
                race_time_ms=self._race_ms,
            )
        ]

    def _check_incidents(self) -> list[RaceEvent]:
        """Open overdue incidents (tick, RUNNING only, also while finishing)."""
        rules = self.config.incidents
        if self._phase is not RacePhase.RUNNING or not rules.detect:
            return []
        overdue: list[_Car] = []
        for car in sorted(self._cars.values(), key=lambda c: c.address):
            if (
                car.last_crossing is None
                or car.in_pit
                or car.finished
                or car.incident is not None
                or car.watch_after_crossing
            ):
                continue
            expected = self._expected_ms(car)
            if expected is None:
                continue
            anchor = max(car.last_crossing.race_time_ms, car.watch_from_ms)
            if self._race_ms - anchor > rules.overdue_factor * expected and self._track_is_live(
                car, anchor + LIVE_TRACK_FACTOR * expected
            ):  # otherwise everybody stands still (a deliberate halt / a CU hiccup)
                overdue.append(car)
        events: list[RaceEvent] = []
        for car in overdue:
            events.extend(self._open_incident(car, "overdue"))
        return events

    def report_incident(self, address: int) -> list[RaceEvent]:
        """The marshal reports a car off the track (no-op when it already has an incident).

        Raises :class:`KeyError` for an address with no car.
        """
        car = self._cars.get(address)
        if car is None:
            raise KeyError(address)
        if not self._emitting() or car.incident is not None:
            return []
        self._advance_clock()
        return self._open_incident(car, "marshal")

    def marshal_clear_incident(self, address: int) -> list[RaceEvent]:
        """The marshal puts the car back on track.

        Raises :class:`KeyError` when there is no such car or it has no open incident.
        """
        car = self._cars.get(address)
        if car is None or car.incident is None:
            raise KeyError(address)
        self._advance_clock()
        return self._clear_incident(car, "marshal", self._race_ms)

    def has_open_incident(self) -> bool:
        return any(car.incident is not None for car in self._cars.values())

    def _clear_incident(
        self, car: _Car, by: Literal["crossing", "marshal", "race_end"], race_t: int
    ) -> list[RaceEvent]:
        """Close ``car``'s open incident (a counted crossing, the marshal, the race end)."""
        if car.incident is None:
            return []
        lost = max(0, race_t - car.incident.started_race_ms)
        car.incident = None
        car.incident_lost_ms += lost
        if by == "marshal":
            car.watch_after_crossing = True  # not watched again until its next crossing
        return [IncidentCleared(address=car.address, by=by, lost_ms=lost, race_time_ms=race_t)]

    def _close_incidents_at_end(self) -> list[RaceEvent]:
        """Close every open incident with ``by="race_end"`` before RaceFinished."""
        events: list[RaceEvent] = []
        for car in sorted(self._cars.values(), key=lambda c: c.address):
            events.extend(self._clear_incident(car, "race_end", self._race_ms))
        return events

    # ---- fuel strategy / pit rules (brief F)

    def _apply_pit_penalties(self) -> list[RaceEvent]:
        """Brief F: mandatory pit stop penalties (PitMissed) before the final order.

        Only in LAPS and TIMED mode, at the regular end (not when aborted). A drive-through counts
        as a stop (``pit_stops`` is incremented on every pit entry).
        """
        pits = self.config.pits
        if pits.min_stops <= 0 or self.config.mode is RaceMode.PRACTICE:
            return []
        events: list[RaceEvent] = []
        for car in sorted(self._cars.values(), key=lambda c: c.address):
            if not car.crossed or car.pit_stops >= pits.min_stops:
                continue
            missing = pits.min_stops - car.pit_stops
            penalty = missing * pits.missed_penalty_s * 1000
            car.penalty_ms += penalty
            events.append(
                PitMissed(
                    address=car.address,
                    stops=car.pit_stops,
                    required=pits.min_stops,
                    penalty_ms=penalty,
                    race_time_ms=self._race_ms,
                )
            )
        return events

    def _record_fuel_lap(self, car: _Car) -> None:
        """Brief F: append the fuel level at the end of the lap just counted."""
        car.fuel_laps.append(car.fuel if self._fuel_mode else None)
        car.lap_pit = False

    def _update_fuel_strategy(self) -> None:
        """Brief F: refresh every car's FuelStrategy (see PROTOCOL "Fuel strategy")."""
        if not self._fuel_mode:
            for car in self._cars.values():
                car.fuel_strategy = None
                car.stint_start_fuel = None
                car.fuel_rate = None
            return
        phase = self._phase
        if phase not in (RacePhase.RUNNING, RacePhase.PAUSED, RacePhase.FINISHED):
            return
        mode = self.config.mode
        finishing = self._finishing or phase is RacePhase.FINISHED
        leader_laps = self._most_laps()
        for car in self._cars.values():
            if not car.crossed or car.fuel is None:
                car.fuel_strategy = None
                continue
            if car.stint_start_fuel is None and not car.in_pit:
                car.stint_start_fuel = car.fuel
                car.stint_start_laps = car.laps
            stint_laps = car.laps - car.stint_start_laps
            if not car.in_pit and car.stint_start_fuel is not None and stint_laps >= 2:
                drop = car.stint_start_fuel - car.fuel
                if drop >= 1:
                    car.fuel_rate = drop / stint_laps
            per_lap = car.fuel_rate
            laps_left = car.fuel / per_lap if per_lap else None
            laps_to_go: int | None
            if mode is RaceMode.PRACTICE:
                laps_to_go = None
            elif finishing or car.finished:
                laps_to_go = 0
            elif mode is RaceMode.LAPS:
                laps_to_go = max(0, self.config.target_laps - leader_laps)
            else:
                avg = car.valid_sum / car.valid_count if car.valid_count else None
                if avg:
                    laps_to_go = math.ceil(self._time_left_ms() / avg)
                else:
                    laps_to_go = None
            must_pit = (
                not car.in_pit
                and laps_to_go is not None
                and laps_left is not None
                and laps_left < laps_to_go
            )
            car.fuel_strategy = FuelStrategy(
                per_lap=per_lap,
                laps_left=laps_left,
                laps_to_go=laps_to_go,
                must_pit=must_pit,
                pit_by_lap=car.laps + math.floor(laps_left or 0) if must_pit else None,
            )
