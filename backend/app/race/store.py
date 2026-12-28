"""SQLite persistence for races, laps, settings and counters.

Plain sqlite3, no ORM. The connection is shared between threads
(check_same_thread=False) and every operation holds a lock, so the methods can be
called from the asyncio thread. All operations are small and fast.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Literal

from app.race.models import (
    CarConfig,
    CarState,
    Driver,
    EventProgram,
    EventState,
    Lap,
    Logo,
    RaceConfig,
    RaceMode,
    RaceState,
    Settings,
    TrackLayout,
    TrackRecordInfo,
    utcnow,
)

SCHEMA_VERSION = 9

Outcome = Literal["finished", "stopped"]

# Version 1 baseline (also what a fresh database starts from before migrating).
_SCHEMA = """
CREATE TABLE IF NOT EXISTS schema_version (
    version INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS races (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    mode TEXT NOT NULL,
    config_json TEXT NOT NULL,
    cars_json TEXT NOT NULL,
    winner_name TEXT,
    results_json TEXT
);
CREATE TABLE IF NOT EXISTS laps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    race_id INTEGER NOT NULL REFERENCES races(id) ON DELETE CASCADE,
    address INTEGER NOT NULL,
    lap_number INTEGER NOT NULL,
    lap_ms INTEGER NOT NULL,
    race_time_ms INTEGER NOT NULL,
    valid INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS laps_race ON laps(race_id, id);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS counters (
    key TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
"""

# Upgrade steps: target version -> statements (idempotent), applied in order on open.
_MIGRATIONS: dict[int, tuple[str, ...]] = {
    2: (
        """
        CREATE TABLE IF NOT EXISTS track_records (
            layout TEXT PRIMARY KEY,
            lap_ms INTEGER NOT NULL,
            address INTEGER NOT NULL,
            holder_name TEXT NOT NULL,
            race_id INTEGER,
            set_at TEXT NOT NULL
        )
        """,
    ),
    3: (
        """
        CREATE TABLE IF NOT EXISTS track_layouts (
            name TEXT PRIMARY KEY,
            json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
    ),
    4: (
        """
        CREATE TABLE IF NOT EXISTS drivers (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            json TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS programs (
            id TEXT PRIMARY KEY,
            json TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE TABLE IF NOT EXISTS event_state (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            json TEXT NOT NULL
        )
        """,
    ),
    5: (
        """
        CREATE TABLE IF NOT EXISTS logos (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            json TEXT NOT NULL
        )
        """,
    ),
    # 6: the garage stats need the layout and the track mode of every race (old rows: NULL).
    # ALTER TABLE ADD COLUMN is not idempotent: see _add_missing_columns.
    6: (),
    # 7: every lap knows who drove it (old laps: filled in by _backfill_drivers).
    7: (),
    # 8: how a race ended (old rows: NULL); winners get their driver's name (_backfill_winners).
    8: (),
    # 9: did the best lap decide (old rows: NULL)?
    9: (),
}
_ADDED_COLUMNS: dict[int, tuple[tuple[str, str, str], ...]] = {
    6: (("races", "layout", "TEXT"), ("races", "track_mode", "TEXT")),
    7: (("laps", "driver_id", "TEXT"), ("laps", "driver_name", "TEXT")),
    8: (("races", "outcome", "TEXT"),),
    9: (("races", "by_best_lap", "INTEGER"),),
}

# One row per race with derived lap count and best valid lap. Used by list and detail.
_SUMMARY_SQL = """
SELECT
    r.id AS id,
    r.started_at AS started_at,
    r.finished_at AS finished_at,
    r.mode AS mode,
    r.outcome AS outcome,
    r.track_mode AS track_mode,
    r.layout AS layout,
    r.winner_name AS winner_name,
    r.by_best_lap AS by_best_lap,
    (SELECT COUNT(*) FROM laps l WHERE l.race_id = r.id) AS laps,
    (SELECT MIN(l.lap_ms) FROM laps l WHERE l.race_id = r.id AND l.valid = 1) AS best_lap_ms
FROM races r
"""


class RaceStore:
    """Single-file SQLite store. Use ``":memory:"`` for an in-process database."""

    def __init__(self, path: str | Path) -> None:
        self._lock = threading.RLock()
        self._in_transaction = False
        if str(path) == ":memory:":
            db_target = ":memory:"
        else:
            db_path = Path(path)
            db_path.parent.mkdir(parents=True, exist_ok=True)
            db_target = str(db_path)
        self._conn = sqlite3.connect(db_target, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA foreign_keys = ON")
        self._init_schema()

    # ------------------------------------------------------------------ transactions

    @contextmanager
    def _write(self) -> Iterator[None]:
        """Lock + commit for one write; inside :meth:`transaction` just the (re-entrant) lock."""
        with self._lock:
            if self._in_transaction:
                yield
            else:
                with self._conn:
                    yield

    @contextmanager
    def transaction(self, *, commit: bool = True) -> Iterator[None]:
        """Run several store calls atomically, holding the store lock throughout.

        Commits on success when ``commit`` is true; rolls back when it is false (dry run) or
        when the block raises. The store's write methods do not commit on their own inside.
        """
        with self._lock:
            if self._in_transaction:
                raise RuntimeError("Nested store transactions are not supported")
            self._conn.commit()
            self._conn.execute("BEGIN")
            self._in_transaction = True
            try:
                yield
            except BaseException:
                self._conn.rollback()
                raise
            else:
                if commit:
                    self._conn.commit()
                else:
                    self._conn.rollback()
            finally:
                self._in_transaction = False

    # ------------------------------------------------------------------ setup

    def _init_schema(self) -> None:
        with self._write():
            self._conn.executescript(_SCHEMA)
            row = self._conn.execute("SELECT version FROM schema_version").fetchone()
            if row is None:
                self._conn.execute("INSERT INTO schema_version (version) VALUES (1)")
                version = 1
            else:
                version = int(row["version"])
            if version > SCHEMA_VERSION:
                raise RuntimeError(
                    f"Database schema version {version} is newer than supported ({SCHEMA_VERSION})"
                )
            for target in range(version + 1, SCHEMA_VERSION + 1):
                for statement in _MIGRATIONS[target]:
                    self._conn.execute(statement)
                for table, column, kind in _ADDED_COLUMNS.get(target, ()):
                    have = {r["name"] for r in self._conn.execute(f"PRAGMA table_info({table})")}
                    if column not in have:
                        self._conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
                if target == 7:
                    self._backfill_drivers()
                elif target == 8:
                    self._backfill_winners()
                self._conn.execute("UPDATE schema_version SET version = ?", (target,))

    def _backfill_drivers(self) -> None:
        """Name the drivers of laps and records from before schema 7.

        The only trace is the final classification of a race: the drivers assigned when it
        ended. Races without one keep the car.
        """
        rows = self._conn.execute(
            "SELECT id, results_json FROM races WHERE results_json IS NOT NULL"
        ).fetchall()
        for row in rows:
            for car in json.loads(row["results_json"]):
                name = car.get("driver_name")
                if not name:
                    continue
                self._conn.execute(
                    "UPDATE laps SET driver_id = ?, driver_name = ? "
                    "WHERE race_id = ? AND address = ? AND driver_name IS NULL",
                    (car.get("driver_id"), name, row["id"], car["address"]),
                )
                self._conn.execute(
                    "UPDATE track_records SET holder_name = ? WHERE race_id = ? AND address = ?",
                    (name, row["id"], car["address"]),
                )

    def _backfill_winners(self) -> None:
        """Results from before schema 8 named the car as winner, and the driver assigned at the
        end even when somebody else drove the laps: the laps know better."""
        rows = self._conn.execute(
            "SELECT id, cars_json, results_json FROM races WHERE results_json IS NOT NULL"
        ).fetchall()
        for row in rows:
            results = json.loads(row["results_json"])
            drivers = self._lap_drivers(row["id"])
            for car in results:
                if car.get("address") in drivers:
                    car["driver_id"], car["driver_name"] = drivers[car["address"]]
            winner = next((c for c in results if c.get("position") == 1 and c.get("laps")), None)
            self._conn.execute(
                "UPDATE races SET winner_name = ?, results_json = ? WHERE id = ?",
                (_winner_name(winner, row["cars_json"]), json.dumps(results), row["id"]),
            )

    def _lap_drivers(self, race_id: int) -> dict[int, tuple[str | None, str | None]]:
        """Who drove each car of a race according to its laps, see :func:`joined_drivers`."""
        found: dict[int, dict[str, str]] = {}
        for lap in self._conn.execute(
            "SELECT address, driver_id, driver_name FROM laps WHERE race_id = ? ORDER BY id",
            (race_id,),
        ):
            names = found.setdefault(lap["address"], {})
            if lap["driver_name"]:
                names[lap["driver_id"] or lap["driver_name"]] = lap["driver_name"]
        return {address: joined_drivers(names) for address, names in found.items()}

    def tidy_races(self) -> None:
        """Clean up what an app that was closed (or crashed) mid-race left behind.

        Races without a lap are removed. Races with laps that were never closed get the time of
        their last lap as the end and results rebuilt from their laps.
        """
        with self._write():
            self._conn.execute("DELETE FROM races WHERE id NOT IN (SELECT race_id FROM laps)")
            rows = self._conn.execute("SELECT * FROM races WHERE finished_at IS NULL").fetchall()
            for row in rows:
                laps = self._conn.execute(
                    "SELECT * FROM laps WHERE race_id = ? ORDER BY id", (row["id"],)
                ).fetchall()
                results = _rebuild_results(row, laps, self._lap_drivers(row["id"]))
                ended = datetime.fromisoformat(row["started_at"]) + timedelta(
                    milliseconds=max(lap["race_time_ms"] for lap in laps)
                )
                self._conn.execute(
                    "UPDATE races SET finished_at = ?, outcome = ?, winner_name = ?, "
                    "results_json = ? WHERE id = ?",
                    (
                        ended.isoformat(),
                        stopped_outcome(RaceMode(row["mode"])),
                        _winner_name(results[0], row["cars_json"]),
                        json.dumps(results),
                        row["id"],
                    ),
                )

    def close(self) -> None:
        """Close the underlying connection. Safe to call more than once."""
        with self._lock:
            self._conn.close()

    # ------------------------------------------------------------------ races

    def create_race(
        self,
        config: RaceConfig,
        cars: list[CarConfig],
        layout: str | None = None,
        track_mode: str | None = None,
    ) -> int:
        """Insert a new race and return its id (``layout`` / ``track_mode`` feed the garage)."""
        cars_json = json.dumps([c.model_dump(mode="json") for c in cars])
        with self._write():
            cursor = self._conn.execute(
                "INSERT INTO races (started_at, mode, config_json, cars_json, layout, track_mode) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (
                    utcnow().isoformat(),
                    config.mode.value,
                    config.model_dump_json(),
                    cars_json,
                    layout,
                    track_mode,
                ),
            )
            race_id = cursor.lastrowid
        if race_id is None:  # pragma: no cover - sqlite always sets lastrowid on INSERT
            raise RuntimeError("SQLite did not return a race id")
        return race_id

    def add_lap(self, race_id: int, lap: Lap, driver: Driver | None = None) -> None:
        """Append a completed lap to a race. Raises sqlite3.IntegrityError for unknown races."""
        with self._write():
            self._conn.execute(
                "INSERT INTO laps (race_id, address, lap_number, lap_ms, race_time_ms, valid, "
                "driver_id, driver_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    race_id,
                    lap.address,
                    lap.lap_number,
                    lap.lap_ms,
                    lap.race_time_ms,
                    int(lap.valid),
                    driver.id if driver is not None else None,
                    (driver.nickname or driver.name) if driver is not None else None,
                ),
            )

    def update_race_config(self, race_id: int, config: RaceConfig) -> None:
        """The format of a race changed before its countdown."""
        with self._write():
            self._conn.execute(
                "UPDATE races SET mode = ?, config_json = ? WHERE id = ?",
                (config.mode.value, config.model_dump_json(), race_id),
            )

    def finish_race(self, race_id: int, state: RaceState, outcome: Outcome = "finished") -> None:
        """Mark a race finished and store the final standings (cars by position).

        The winner is the driver's name when there is one, else the car's; nobody wins without
        a completed lap.
        """
        results = sorted(state.cars, key=lambda c: (c.position is None, c.position or 0))
        dumped = [c.model_dump(mode="json") for c in results]
        winner = next((c for c in dumped if c["position"] == 1 and c["laps"]), None)
        with self._write():
            row = self._conn.execute(
                "SELECT cars_json FROM races WHERE id = ?", (race_id,)
            ).fetchone()
            if row is None:
                raise KeyError(f"Unknown race id {race_id}")
            self._conn.execute(
                "UPDATE races SET finished_at = ?, outcome = ?, winner_name = ?, "
                "by_best_lap = ?, results_json = ? WHERE id = ?",
                (
                    utcnow().isoformat(),
                    outcome,
                    _winner_name(winner, row["cars_json"]),
                    int(state.by_best_lap),
                    json.dumps(dumped),
                    race_id,
                ),
            )

    def delete_race(self, race_id: int) -> None:
        """Remove a race with its laps; KeyError when unknown.

        A track record set in that race falls back to the best lap left on its layout (or is
        removed).
        """
        with self.transaction():
            # The lap is compared too: an imported record carries another machine's race id. The
            # layout is not: it can change during a race, and old races have none.
            records = self._conn.execute(
                "SELECT t.layout AS layout FROM track_records t WHERE t.race_id = ? AND EXISTS "
                "(SELECT 1 FROM laps l WHERE l.race_id = t.race_id AND l.address = t.address "
                "AND l.lap_ms = t.lap_ms)",
                (race_id,),
            ).fetchall()
            deleted = self._conn.execute("DELETE FROM races WHERE id = ?", (race_id,))
            if deleted.rowcount == 0:
                raise KeyError(f"Unknown race id {race_id}")
            for record in records:
                layout = str(record["layout"])
                self.delete_record(layout)
                best = next(iter(self.best_laps(layout)), None)
                if best is not None:
                    self.set_record(self._record_from_lap(layout, best))

    def _record_from_lap(self, layout: str, lap: dict[str, Any]) -> TrackRecordInfo:
        """The record a lap (a row of :meth:`best_laps`) stands for."""
        holder = lap["driver_name"]
        if holder is None:
            row = self._conn.execute(
                "SELECT cars_json FROM races WHERE id = ?", (lap["race_id"],)
            ).fetchone()
            holder = _car_name(row["cars_json"], lap["address"])
        return TrackRecordInfo(
            layout=layout,
            lap_ms=lap["lap_ms"],
            address=lap["address"],
            holder_name=holder,
            race_id=lap["race_id"],
            set_at=datetime.fromisoformat(lap["raced_at"]),
        )

    def list_races(self) -> list[dict[str, Any]]:
        """RaceSummary dicts, newest first."""
        with self._lock:
            rows = self._conn.execute(_SUMMARY_SQL + " ORDER BY r.id DESC").fetchall()
        return [_summary_from_row(row) for row in rows]

    def get_race(self, race_id: int) -> dict[str, Any] | None:
        """RaceDetail dict (summary + config, results, laps chronological), or None."""
        with self._lock:
            row = self._conn.execute(_SUMMARY_SQL + " WHERE r.id = ?", (race_id,)).fetchone()
            if row is None:
                return None
            config_row = self._conn.execute(
                "SELECT config_json, results_json FROM races WHERE id = ?", (race_id,)
            ).fetchone()
            lap_rows = self._conn.execute(
                "SELECT address, lap_number, lap_ms, race_time_ms, valid FROM laps "
                "WHERE race_id = ? ORDER BY id",
                (race_id,),
            ).fetchall()
        results_json = config_row["results_json"]
        return {
            **_summary_from_row(row),
            "config": json.loads(config_row["config_json"]),
            "results": json.loads(results_json) if results_json is not None else [],
            "laps": [
                {
                    "address": lap["address"],
                    "lap_number": lap["lap_number"],
                    "lap_ms": lap["lap_ms"],
                    "race_time_ms": lap["race_time_ms"],
                    "valid": bool(lap["valid"]),
                }
                for lap in lap_rows
            ],
        }

    def garage_stats(self) -> dict[int, dict[str, Any]]:
        """Per controller address: races with a lap, laps, all-time best valid lap and layout.

        Simulator races are excluded (as from the track records); rows from before schema 6
        have no track mode and count. The history has no car identity, only the address.
        """
        where = "(r.track_mode IS NULL OR r.track_mode <> 'simulator')"
        with self._lock:
            totals = self._conn.execute(
                "SELECT l.address AS address, COUNT(DISTINCT l.race_id) AS races, "
                "COUNT(*) AS laps FROM laps l JOIN races r ON r.id = l.race_id "
                f"WHERE {where} GROUP BY l.address"
            ).fetchall()
            bests = self._conn.execute(
                "SELECT l.address AS address, l.lap_ms AS lap_ms, r.layout AS layout "
                "FROM laps l JOIN races r ON r.id = l.race_id "
                f"WHERE l.valid = 1 AND {where} ORDER BY l.lap_ms ASC, l.id ASC"
            ).fetchall()
        stats: dict[int, dict[str, Any]] = {
            row["address"]: {
                "races": row["races"],
                "laps": row["laps"],
                "best_lap_ms": None,
                "best_lap_layout": None,
            }
            for row in totals
        }
        for row in bests:  # fastest first: the first row of an address is its best
            entry = stats[row["address"]]
            if entry["best_lap_ms"] is None:
                entry["best_lap_ms"] = row["lap_ms"]
                entry["best_lap_layout"] = row["layout"]
        return stats

    def best_laps(self, layout: str) -> list[dict[str, Any]]:
        """The best valid lap of every driver on a layout, fastest first.

        Laps without a driver are grouped per car (``driver_name`` None). Simulator races are
        excluded (as from the track records).
        """
        with self._lock:
            # SQLite takes the other columns from the row that holds the MIN().
            rows = self._conn.execute(
                "SELECT MIN(l.lap_ms) AS lap_ms, l.address AS address, l.driver_id AS driver_id, "
                "l.driver_name AS driver_name, l.race_id AS race_id, r.started_at AS raced_at "
                "FROM laps l JOIN races r ON r.id = l.race_id "
                "WHERE l.valid = 1 AND r.layout = ? "
                "AND (r.track_mode IS NULL OR r.track_mode <> 'simulator') "
                "GROUP BY COALESCE('d:' || l.driver_id, 'c:' || l.address) "
                "ORDER BY MIN(l.lap_ms), l.id",
                (layout,),
            ).fetchall()
        return [dict(row) for row in rows]

    # ------------------------------------------------------------------ settings

    def has_settings(self) -> bool:
        with self._lock:
            row = self._conn.execute("SELECT 1 FROM settings WHERE key = 'settings'").fetchone()
        return row is not None

    def load_settings(self) -> Settings:
        """Persisted settings, or defaults when nothing was saved yet."""
        with self._lock:
            row = self._conn.execute(
                "SELECT value_json FROM settings WHERE key = 'settings'"
            ).fetchone()
        if row is None:
            return Settings()
        return Settings.model_validate_json(row["value_json"])

    def save_settings(self, settings: Settings) -> None:
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO settings (key, value_json) VALUES ('settings', ?)",
                (settings.model_dump_json(),),
            )

    # ------------------------------------------------------------------ track records

    def get_record(self, layout: str) -> TrackRecordInfo | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM track_records WHERE layout = ?", (layout,)
            ).fetchone()
        return _record_from_row(row) if row is not None else None

    def list_records(self) -> list[TrackRecordInfo]:
        """All records, sorted by layout name."""
        with self._lock:
            rows = self._conn.execute("SELECT * FROM track_records ORDER BY layout").fetchall()
        return [_record_from_row(row) for row in rows]

    def set_record(self, info: TrackRecordInfo) -> None:
        """Insert or replace the record of ``info.layout``."""
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO track_records "
                "(layout, lap_ms, address, holder_name, race_id, set_at) VALUES (?, ?, ?, ?, ?, ?)",
                (
                    info.layout,
                    info.lap_ms,
                    info.address,
                    info.holder_name,
                    info.race_id,
                    info.set_at.isoformat(),
                ),
            )

    def delete_record(self, layout: str) -> bool:
        """Remove a layout's record; False when there was none."""
        with self._write():
            cursor = self._conn.execute("DELETE FROM track_records WHERE layout = ?", (layout,))
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ track layouts

    def get_layout(self, name: str) -> TrackLayout | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT json FROM track_layouts WHERE name = ?", (name,)
            ).fetchone()
        return TrackLayout.model_validate_json(row["json"]) if row is not None else None

    def list_layouts(self) -> list[TrackLayout]:
        """All saved layouts, sorted by name."""
        with self._lock:
            rows = self._conn.execute("SELECT json FROM track_layouts ORDER BY name").fetchall()
        return [TrackLayout.model_validate_json(row["json"]) for row in rows]

    def save_layout(self, layout: TrackLayout) -> TrackLayout:
        """Insert or replace a layout; ``updated_at`` is stamped now."""
        saved = layout.model_copy(update={"updated_at": utcnow()})
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO track_layouts (name, json, updated_at) VALUES (?, ?, ?)",
                (saved.name, saved.model_dump_json(), saved.updated_at.isoformat()),
            )
        return saved

    def delete_layout(self, name: str) -> bool:
        """Remove a layout; False when there was none."""
        with self._write():
            cursor = self._conn.execute("DELETE FROM track_layouts WHERE name = ?", (name,))
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ drivers (event mode)

    def get_driver(self, driver_id: str) -> Driver | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT json FROM drivers WHERE id = ?", (driver_id,)
            ).fetchone()
        return Driver.model_validate_json(row["json"]) if row is not None else None

    def list_drivers(self) -> list[Driver]:
        """All drivers, sorted by name (case-insensitive)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT json FROM drivers ORDER BY name COLLATE NOCASE, id"
            ).fetchall()
        return [Driver.model_validate_json(row["json"]) for row in rows]

    def save_driver(self, driver: Driver) -> Driver:
        """Insert or replace a driver by id."""
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO drivers (id, name, json) VALUES (?, ?, ?)",
                (driver.id, driver.name, driver.model_dump_json()),
            )
        return driver

    def delete_driver(self, driver_id: str) -> bool:
        with self._write():
            cursor = self._conn.execute("DELETE FROM drivers WHERE id = ?", (driver_id,))
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ logos

    def get_logo(self, logo_id: str) -> Logo | None:
        with self._lock:
            row = self._conn.execute("SELECT json FROM logos WHERE id = ?", (logo_id,)).fetchone()
        return Logo.model_validate_json(row["json"]) if row is not None else None

    def list_logos(self) -> list[Logo]:
        """All logos, sorted by name (case-insensitive)."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT json FROM logos ORDER BY name COLLATE NOCASE, id"
            ).fetchall()
        return [Logo.model_validate_json(row["json"]) for row in rows]

    def save_logo(self, logo: Logo) -> Logo:
        """Insert or replace a logo by id."""
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO logos (id, name, json) VALUES (?, ?, ?)",
                (logo.id, logo.name, logo.model_dump_json()),
            )
        return logo

    def delete_logo(self, logo_id: str) -> bool:
        with self._write():
            cursor = self._conn.execute("DELETE FROM logos WHERE id = ?", (logo_id,))
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ event programs

    def get_program(self, program_id: str) -> EventProgram | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT json FROM programs WHERE id = ?", (program_id,)
            ).fetchone()
        return EventProgram.model_validate_json(row["json"]) if row is not None else None

    def list_programs(self) -> list[EventProgram]:
        """All programs, most recently updated first."""
        with self._lock:
            rows = self._conn.execute(
                "SELECT json FROM programs ORDER BY updated_at DESC, id"
            ).fetchall()
        return [EventProgram.model_validate_json(row["json"]) for row in rows]

    def save_program(self, program: EventProgram) -> EventProgram:
        """Insert or replace a program; ``updated_at`` is stamped now."""
        saved = program.model_copy(update={"updated_at": utcnow()})
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO programs (id, json, updated_at) VALUES (?, ?, ?)",
                (saved.id, saved.model_dump_json(), saved.updated_at.isoformat()),
            )
        return saved

    def delete_program(self, program_id: str) -> bool:
        with self._write():
            cursor = self._conn.execute("DELETE FROM programs WHERE id = ?", (program_id,))
        return cursor.rowcount > 0

    # ------------------------------------------------------------------ event state

    def load_event_state(self) -> EventState:
        with self._lock:
            row = self._conn.execute("SELECT json FROM event_state WHERE id = 1").fetchone()
        return EventState.model_validate_json(row["json"]) if row is not None else EventState()

    def save_event_state(self, state: EventState) -> None:
        with self._write():
            self._conn.execute(
                "INSERT OR REPLACE INTO event_state (id, json) VALUES (1, ?)",
                (state.model_dump_json(),),
            )

    # ------------------------------------------------------------------ counters

    def get_counter(self, key: str) -> int:
        with self._lock:
            row = self._conn.execute("SELECT value FROM counters WHERE key = ?", (key,)).fetchone()
        return int(row["value"]) if row is not None else 0

    def add_to_counter(self, key: str, amount: int) -> int:
        """Add ``amount`` to the counter (created at 0 if missing); return the new value."""
        with self._write():
            self._conn.execute(
                "INSERT INTO counters (key, value) VALUES (?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = value + excluded.value",
                (key, amount),
            )
            row = self._conn.execute("SELECT value FROM counters WHERE key = ?", (key,)).fetchone()
        return int(row["value"])


def stopped_outcome(mode: RaceMode) -> Outcome:
    """How a race ends when it is cut short: open-ended practice has no other end."""
    return "finished" if mode is RaceMode.PRACTICE else "stopped"


def joined_drivers(names: dict[str, str]) -> tuple[str | None, str | None]:
    """(driver id, name) of a car driven by these people (id -> name, in driving order).

    A car that changed hands has no single id and shows everybody: "Anna / Ben".
    """
    if len(names) == 1:
        ((driver_id, name),) = names.items()
        return driver_id, name
    return None, " / ".join(names.values()) or None


def _car_name(cars_json: str, address: int) -> str:
    car = next((c for c in json.loads(cars_json) if c["address"] == address), None)
    return (car.get("nickname") or car["name"]) if car is not None else f"Car {address + 1}"


def _winner_name(winner: dict[str, Any] | None, cars_json: str) -> str | None:
    """Display name of a result row: driver, else the nickname or name of the car."""
    if winner is None:
        return None
    if winner.get("driver_name"):
        return str(winner["driver_name"])
    cars = {c["address"]: c for c in json.loads(cars_json)}
    return cars.get(winner["address"], {}).get("nickname") or winner.get("name")


def _rebuild_results(
    race: sqlite3.Row,
    laps: list[sqlite3.Row],
    drivers: dict[int, tuple[str | None, str | None]],
) -> list[dict[str, Any]]:
    """Final standings from the laps alone (no pit stops, penalties or sectors)."""
    colors = {c["address"]: c["color"] for c in json.loads(race["cars_json"])}
    names = {c["address"]: c["name"] for c in json.loads(race["cars_json"])}
    cars: list[CarState] = []
    for address in sorted({lap["address"] for lap in laps}):
        own = [lap for lap in laps if lap["address"] == address]
        valid = [lap["lap_ms"] for lap in own if lap["valid"]]
        driver_id, driver_name = drivers.get(address, (None, None))
        cars.append(
            CarState(
                address=address,
                name=names.get(address, f"Car {address + 1}"),
                color=colors.get(address, "#888888"),
                laps=len(own),
                last_lap_ms=own[-1]["lap_ms"],
                best_lap_ms=min(valid, default=None),
                avg_lap_ms=round(sum(valid) / len(valid)) if valid else None,
                total_time_ms=own[-1]["race_time_ms"],
                lap_times=[lap["lap_ms"] for lap in own],
                driver_id=driver_id,
                driver_name=driver_name,
            )
        )
    if race["mode"] == RaceMode.PRACTICE.value:
        cars.sort(key=lambda c: (c.best_lap_ms is None, c.best_lap_ms or 0, -c.laps))
    else:
        cars.sort(key=lambda c: (-c.laps, c.total_time_ms or 0))
    for position, car in enumerate(cars, start=1):
        car.position = position
    return [car.model_dump(mode="json") for car in cars]


def _summary_from_row(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "mode": row["mode"],
        "outcome": row["outcome"],
        "track_mode": row["track_mode"],
        "layout": row["layout"],
        "winner_name": row["winner_name"],
        # NULL (before schema 9, still open or closed after a crash): only practice is known.
        "by_best_lap": bool(row["by_best_lap"]) or row["mode"] == RaceMode.PRACTICE.value,
        "laps": row["laps"],
        "best_lap_ms": row["best_lap_ms"],
    }


def _record_from_row(row: sqlite3.Row) -> TrackRecordInfo:
    return TrackRecordInfo(
        layout=row["layout"],
        lap_ms=row["lap_ms"],
        address=row["address"],
        holder_name=row["holder_name"],
        race_id=row["race_id"],
        set_at=datetime.fromisoformat(row["set_at"]),
    )
