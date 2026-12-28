"""One server per DATA_DIR (app/lock.py)."""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.lock import DataDirInUse, data_dir_lock
from app.main import create_app
from app.race.models import RaceConfig, default_cars
from app.race.store import RaceStore
from tests.test_service import make_config

HOLD = """
import sys
from pathlib import Path
from app.lock import data_dir_lock
with data_dir_lock(Path(sys.argv[1])):
    print("locked", flush=True)
    sys.stdin.read()
"""


@contextmanager
def other_server(data_dir: Path) -> Iterator[subprocess.Popen[str]]:
    """Another process that holds the lock."""
    proc = subprocess.Popen(
        [sys.executable, "-c", HOLD, str(data_dir)],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    try:
        assert proc.stdout is not None and proc.stdout.readline().strip() == "locked"
        yield proc
    finally:
        proc.kill()
        proc.communicate()


def test_a_second_server_does_not_touch_the_running_race(tmp_path: Path) -> None:
    config = make_config(tmp_path)
    store = RaceStore(config.db_path)
    race = store.create_race(RaceConfig(), default_cars())  # running, no lap yet
    app = create_app(config, autoconnect=False, frontend_dist=None)
    with other_server(config.data_dir) as first:
        with pytest.raises(DataDirInUse, match="already running"), TestClient(app):
            pass
        assert [r["id"] for r in store.list_races()] == [race]
        first.kill()  # a crash frees the lock
        first.wait()
        with TestClient(app):
            assert store.list_races() == []  # now it is a leftover
    store.close()


def test_python_m_app_says_why_it_does_not_start(tmp_path: Path) -> None:
    with other_server(tmp_path):
        done = subprocess.run(
            [sys.executable, "-m", "app", "--port", "0"],
            env={**os.environ, "DATA_DIR": str(tmp_path)},
            capture_output=True,
            text=True,
            timeout=60,
        )
    assert done.returncode == 1
    assert "already running" in done.stderr and "Traceback" not in done.stderr
    assert not (tmp_path / "carrera.sqlite3").exists()


def test_one_process_can_open_the_directory_twice(tmp_path: Path) -> None:
    with data_dir_lock(tmp_path):
        with data_dir_lock(tmp_path):
            pass
        code = "import sys; from pathlib import Path; from app.lock import data_dir_lock\n"
        code += "with data_dir_lock(Path(sys.argv[1])): pass"
        command = [sys.executable, "-c", code, str(tmp_path)]
        assert subprocess.run(command, capture_output=True).returncode != 0  # still held
    assert subprocess.run(command, capture_output=True).returncode == 0
