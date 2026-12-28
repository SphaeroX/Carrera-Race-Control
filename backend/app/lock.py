"""One server per data directory: an exclusive lock on ``DATA_DIR/carrera.lock``.

The operating system holds the lock and drops it when the process ends, however it ends, so a
file left behind means nothing. The file is never deleted. Within one process the lock can be
taken several times (tests build several apps on one directory).
"""

from __future__ import annotations

import errno
import logging
import os
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

log = logging.getLogger(__name__)

LOCK_NAME = "carrera.lock"
_HELD_BY_OTHER = {errno.EACCES, errno.EAGAIN, errno.EDEADLK}


class DataDirInUse(RuntimeError):
    """Another server process works on this data directory."""


_guard = threading.Lock()
_held: dict[Path, tuple[int, int]] = {}  # directory -> (file descriptor, users)


def _try_lock(fd: int) -> None:
    """Lock without waiting; OSError when another process holds the lock."""
    if os.name == "nt":
        import msvcrt

        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)  # type: ignore[attr-defined]
    else:
        import fcntl

        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)


def _open_locked(directory: Path) -> int:
    directory.mkdir(parents=True, exist_ok=True)
    fd = os.open(directory / LOCK_NAME, os.O_RDWR | os.O_CREAT, 0o644)
    try:
        _try_lock(fd)
    except OSError as exc:
        if exc.errno in _HELD_BY_OTHER:
            os.close(fd)
            raise DataDirInUse(
                f"Carrera Race Control is already running with the data in {directory}. "
                "Close it first, or set DATA_DIR to another folder."
            ) from None
        # Some network drives know no locks: better to run without than not at all.
        log.warning("could not lock %s: %s", directory, exc)
    return fd


@contextmanager
def data_dir_lock(directory: Path) -> Iterator[None]:
    """Hold the lock on ``directory``; :class:`DataDirInUse` when another process has it."""
    key = directory.resolve()
    with _guard:
        fd, users = _held[key] if key in _held else (_open_locked(key), 0)
        _held[key] = (fd, users + 1)
    try:
        yield
    finally:
        with _guard:
            fd, users = _held[key]
            if users > 1:
                _held[key] = (fd, users - 1)
            else:
                del _held[key]
                os.close(fd)  # releases the lock
