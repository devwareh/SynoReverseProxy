"""The waiting line for everything that changes the NAS.

DSM redoes the certificate files of every rule after each change, which takes about two
seconds per rule. So a change waits here for its turn, one thread sends one at a time,
and the page asks how it is going instead of waiting for the answer.

The line is kept in ``data/changes.json``, so a restart of the app loses nothing. This
module doesn't know how a change is made: app/api/saves.py does.
"""
import json
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field, fields
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from app.core import nas_session
from app.core.rule_match import address_key
from app.utils.files import write_private_file

_logger = logging.getLogger(__name__)

WAITING = "waiting"
SAVING = "saving"
CHECKING = "checking"  # No clear answer: looking on the NAS
DONE = "done"
FAILED = "failed"

# How long a finished change is still listed, so that every open page can report it
_KEEP_DONE = 60
# Seconds between two tries while the NAS can't be reached
_TRY_AGAIN_AFTER = 20
# After a restart in the middle of a save, DSM may still be working on it
_QUIET_AFTER_RESTART = 60
_LONGEST_QUIET = 300
_MOST_RESTARTS = 3
_DAY = 24 * 60 * 60
# A change that waited longer isn't made by itself, because the rule may have been changed elsewhere since
_ASK_AFTER = _DAY

# Changes of one topic replace each other while they wait
_TOPIC = {
    "update": "edit", "profile-update": "edit",
    "turn-on": "switch", "turn-off": "switch",
    "delete": "delete", "profile-delete": "delete",
}


def _is_about_the_same(change: "Change", other: "Change") -> bool:
    """Whether the newer one of these makes the older one pointless."""
    topic = _TOPIC.get(change.kind)
    return topic is not None and topic == _TOPIC.get(other.kind) and set(change.ids) == set(other.ids)


def _address(change: "Change") -> Tuple[str, str]:
    rule = change.payload.get("rule") or {}
    return address_key(rule.get("frontend_fqdn"), rule.get("frontend_port"))


class LineError(Exception):
    """The line can't take this change. ``str()`` is written for the user."""


@dataclass
class Problem:
    """Why a change wasn't made.

    ``hold`` stops the whole line instead of failing the change: "login" until the app is
    connected to the NAS again, "unreachable" until the NAS answers.
    """
    message: str
    hold: Optional[str] = None


@dataclass
class Change:
    kind: str
    label: str
    payload: Dict[str, Any]
    ids: List[str] = field(default_factory=list)  # The rules or the profile it is about
    group: Optional[Dict[str, Any]] = None        # Changes that were made with one click
    id: str = field(default_factory=lambda: uuid.uuid4().hex)
    status: str = WAITING
    error: Optional[str] = None
    attempts: int = 0
    created_at: float = field(default_factory=time.time)  # When someone last asked for it
    started_at: Optional[float] = None
    finished_at: Optional[float] = None
    # A request waits for the outcome, so it can't go on hold and nobody can replace it
    awaited: bool = False
    result: Optional[Dict[str, Any]] = None
    exception: Optional[Exception] = None

    @property
    def is_finished(self) -> bool:
        return self.status in (DONE, FAILED)


_NOT_STORED = {"awaited", "result", "exception"}
_STORED = [f.name for f in fields(Change) if f.name not in _NOT_STORED]


class SaveLine:
    def __init__(
        self,
        file: Path,
        open_manager: Callable[[], Any],
        save: Callable[[Any, List[Change]], Dict[str, Any]],
        explain: Callable[[Exception], Problem],
    ):
        """
        Args:
            save: Makes the changes on the NAS. Gets more than one only for deletes.
            explain: Turns what ``save`` or ``open_manager`` raised into a Problem.
        """
        self.file = file
        self._open_manager = open_manager
        self._save = save
        self._explain = explain
        self._cond = threading.Condition()
        self._changes: List[Change] = []
        self._hold: Optional[Dict[str, Any]] = None
        self._seconds: List[float] = []  # What the last few changes took
        self._quiet_until = 0.0
        self._revision = 0
        self._run_id = uuid.uuid4().hex[:8]
        self._thread: Optional[threading.Thread] = None

    # -- for requests -----------------------------------------------------
    def add(self, new: List[Change]) -> List[Change]:
        """Put changes in the line. Returns the ones that stand for them.

        That can be an older one: a second edit of a rule replaces the edit that still
        waits, because saving both would only take twice as long.
        """
        with self._cond:
            self._stop_old(time.time())  # A new change must not bring an old one back
            for change in new:
                self._check_deleted(change)
            added = [self._join(change) for change in new]
            self._changed()
            self._ensure_thread()
            return added

    def wait(self, change: Change) -> Dict[str, Any]:
        """Wait for an awaited change. Raises what went wrong."""
        with self._cond:
            self._cond.wait_for(lambda: change.is_finished)
            self._changes = [c for c in self._changes if c is not change]
        if change.exception:
            raise change.exception
        return change.result or {"success": True}

    def retry(self, change_id: str) -> None:
        with self._cond:
            change = self._find(change_id)
            if change.status != FAILED:
                raise LineError("This change isn't one that failed.")
            self._check_deleted(change)
            self._changes.remove(change)
            change.status, change.error, change.finished_at, change.created_at = WAITING, None, None, time.time()
            self._changes.append(change)
            self._changed()
            self._ensure_thread()

    def remove(self, change_id: str) -> None:
        """Cancel a change that waits, or stop showing a finished one."""
        with self._cond:
            change = self._find(change_id)
            if change.status in (SAVING, CHECKING):
                raise LineError("Your NAS is already saving this change, so it can't be cancelled.")
            if change.awaited:
                raise LineError("Another program waits for this change, so it can't be cancelled here.")
            self._changes.remove(change)
            self._changed()

    def resume(self) -> None:
        """Go on after the app was connected to the NAS again."""
        with self._cond:
            self._hold = None
            self._cond.notify_all()

    def unfinished(self) -> List[Change]:
        """What is still going to change on the NAS, in this order."""
        with self._cond:
            return [change for change in self._changes if not change.is_finished]

    def is_busy(self) -> bool:
        return any(change.status in (SAVING, CHECKING) for change in self.unfinished())

    def snapshot(self) -> Dict[str, Any]:
        """The line as the page shows it."""
        with self._cond:
            self._drop_old()
            now = time.time()
            return {
                "changes": [self._describe(change, now) for change in self._changes],
                "hold": {k: self._hold[k] for k in ("reason", "message")} if self._hold else None,
                "estimate": self._estimate(now),
                # Different whenever something on the NAS changed, so that a page knows when to load the rules
                "revision": f"{self._run_id}-{self._revision}",
            }

    # -- the parts of a request -------------------------------------------
    def _find(self, change_id: str) -> Change:
        for change in self._changes:
            if change.id == change_id:
                return change
        raise KeyError(change_id)

    def _check_deleted(self, new: Change) -> None:
        if _TOPIC.get(new.kind) == "delete":
            return
        for change in self._changes:
            if not change.is_finished and _TOPIC.get(change.kind) == "delete" and set(change.ids) & set(new.ids):
                raise LineError("This is already waiting to be deleted. Cancel that first if you want to keep it.")

    def _join(self, new: Change) -> Change:
        """Add one change, and sort out the older ones that it makes pointless."""
        topic, ids = _TOPIC.get(new.kind), set(new.ids)
        waits = None
        for old in list(self._changes):
            if old.awaited or new.awaited or old.status not in (WAITING, FAILED):
                continue
            if topic is None:
                if old.kind == new.kind and old.payload == new.payload and old.status == WAITING:
                    old.created_at = new.created_at
                    return old  # The same new rule, sent twice
            elif topic == "delete":
                if old.status == WAITING and _TOPIC.get(old.kind) == "delete" and ids <= set(old.ids):
                    if ids == set(old.ids):
                        old.created_at = new.created_at
                    return old
                if old.ids and set(old.ids) <= ids:
                    self._changes.remove(old)
            elif _is_about_the_same(old, new):
                if old.status == FAILED:
                    self._changes.remove(old)  # Trying it again would undo the new one
                else:
                    waits = old
        # Another address may only be free after what waits in between. Then the new edit goes last.
        if waits and (_address(waits) == _address(new) or self._is_last(waits)):
            waits.kind, waits.label, waits.payload, waits.group = new.kind, new.label, new.payload, new.group
            waits.created_at = new.created_at
            return waits
        self._changes.append(new)
        return new

    def _is_last(self, change: Change) -> bool:
        """Whether nothing else waits behind this one."""
        return change is [c for c in self._changes if not c.is_finished][-1]

    def _drop_old(self) -> None:
        """Changes made with one click stay until the last of them is old, so that they can be counted."""
        def group_of(change: Change) -> str:
            return change.group["id"] if change.group else change.id

        limit = time.time() - _KEEP_DONE
        recent = {group_of(c) for c in self._changes if not c.is_finished or (c.finished_at or 0) > limit}
        self._changes = [c for c in self._changes if c.status != DONE or group_of(c) in recent]

    @staticmethod
    def _describe(change: Change, now: float) -> Dict[str, Any]:
        described = {name: getattr(change, name) for name in ("id", "kind", "label", "ids", "group", "status", "error", "attempts")}
        described["seconds"] = round(now - change.started_at) if change.status in (SAVING, CHECKING) and change.started_at else None
        # What was entered, for opening the form again
        described["payload"] = None if change.status == DONE else change.payload
        return described

    def _estimate(self, now: float) -> Optional[Dict[str, Any]]:
        """How long the line may take, from what the last changes took. None until one is known."""
        if not self._seconds:
            return None
        usual = sorted(self._seconds)[len(self._seconds) // 2]
        busy = [c for c in self._changes if c.status in (SAVING, CHECKING)]
        waiting = [c for c in self._changes if c.status == WAITING]
        # Deletes go together
        saves = sum(1 for c in waiting if c.kind != "delete") + any(c.kind == "delete" for c in waiting)
        current = None
        if busy:
            started = min(c.started_at or now for c in busy)
            current = usual - (now - started)
        return {
            "usual": round(usual),
            # None once it takes longer than usual, because nobody can tell then
            "current": round(current) if current is not None and current > 0 else None,
            "all": round(max(current or 0, 0) + saves * usual),
        }

    # -- the thread that saves ----------------------------------------------
    def start(self) -> None:
        """Read what was waiting when the app stopped, and go on with it."""
        with self._cond:
            self._load()
            if self.unfinished():
                self._ensure_thread()

    def _ensure_thread(self) -> None:
        if self._thread is None or not self._thread.is_alive():
            self._thread = threading.Thread(target=self._work, name="save-line", daemon=True)
            self._thread.start()
        self._cond.notify_all()

    def _stop_old(self, now: float) -> None:
        """Leave it to the user whether a change that waited very long is still wanted.

        It counts as failed, so it can be tried again or dismissed, and stops nothing else.
        """
        old = [c for c in self._changes
               if c.status in (WAITING, CHECKING) and not c.awaited and now - c.created_at > _ASK_AFTER]
        for change in old:
            later = self._changes[self._changes.index(change) + 1:]
            if any(not c.is_finished and _is_about_the_same(c, change) for c in later):
                self._changes.remove(change)  # Trying it again would undo the newer one
                continue
            days = int((now - change.created_at) // _DAY)
            change.error = (
                f"This has waited for {days} {'day' if days == 1 else 'days'}. "
                + ("It may already have been made. " if change.status == CHECKING else "")
                + "Try again to make it now, even if you changed something since. Or dismiss it."
            )
            change.status, change.finished_at = FAILED, now
        if old:
            self._changed()

    def _next(self) -> List[Change]:
        """The changes to make now. Empty when the thread has to wait."""
        now = time.time()
        self._stop_old(now)
        if self._quiet_until > now:
            return []
        on_hold = self._hold and (self._hold["until"] is None or self._hold["until"] > now)
        # Someone waits for an awaited change, so that one is tried and may fail
        first = next((c for c in self._changes if c.status in (WAITING, CHECKING) and (c.awaited or not on_hold)), None)
        if first is None:
            return []
        if first.kind == "delete" and not first.awaited:
            # DSM takes several rules in one delete, and redoes the certificate files only once
            return [c for c in self._changes if c.kind == "delete" and c.status in (WAITING, CHECKING) and not c.awaited]
        return [first]

    def _pause(self) -> Optional[float]:
        """Seconds until the thread should look again on its own."""
        times = [t for t in (self._quiet_until, (self._hold or {}).get("until")) if t and t > time.time()]
        return max(times) - time.time() + 0.01 if times else None

    def _work(self) -> None:
        while True:
            with self._cond:
                batch = self._next()
                while not batch:
                    self._cond.wait(self._pause())
                    batch = self._next()
                for change in batch:
                    change.status, change.started_at = SAVING, time.time()
                    change.attempts += 1
                self._changed()
            result, exception, seconds = self._make(batch)
            with self._cond:
                self._finish(batch, result, exception)
                self._seconds = (self._seconds + seconds)[-5:]
                self._changed()

    def _make(self, batch: List[Change]):
        """Make the changes. Returns the answer or what went wrong, and how long DSM took."""
        mgr = None
        result, exception = None, None
        try:
            mgr = self._open_manager()
            mgr.on_unclear = lambda: self._set_status(batch, CHECKING)
            nas_session.mark_saving(mgr.sid)
            result = self._save(mgr, batch)
        except Exception as exc:  # One bad change must not end the thread
            exception = exc
        finally:
            nas_session.mark_saving(None)
        return result, exception, list(mgr.change_seconds) if mgr else []

    def _set_status(self, batch: List[Change], status: str) -> None:
        with self._cond:
            for change in batch:
                change.status = status
            self._changed()

    def _finish(self, batch: List[Change], result: Optional[Dict[str, Any]], exception: Optional[Exception]) -> None:
        problem = self._explain(exception) if exception else None
        now = time.time()
        if problem is None:
            self._hold = None
        elif problem.hold and not any(change.awaited for change in batch):
            # Every change after this one would fail in the same way
            self._hold = {
                "reason": problem.hold,
                "message": problem.message,
                "until": now + _TRY_AGAIN_AFTER if problem.hold == "unreachable" else None,
            }
            for change in batch:
                if change.status == SAVING:
                    change.attempts -= 1  # The NAS never got it
                change.status, change.started_at = WAITING, None
            return
        for change in batch:
            change.status = FAILED if problem else DONE
            change.error = problem.message if problem else None
            change.result, change.exception = result, exception
            change.finished_at = now
            if problem and any(c.status == WAITING and _is_about_the_same(c, change) for c in self._changes):
                self._changes.remove(change)  # Trying it again would undo the newer one
        # Also after a failure: the NAS may have done part of it
        self._revision += 1

    # -- the file -----------------------------------------------------------
    def _changed(self) -> None:
        """Save the line and wake everyone who waits for it."""
        self._cond.notify_all()
        stored = {
            "changes": [
                {name: getattr(change, name) for name in _STORED}
                for change in self._changes if not change.awaited and change.status != DONE
            ],
            "seconds": self._seconds,
        }
        try:
            write_private_file(self.file, json.dumps(stored, indent=2).encode("utf-8"))
        except OSError as exc:
            _logger.error("The waiting changes can't be saved to %s, so a restart would lose them: %s",
                          self.file.name, exc.strerror)

    def _load(self) -> None:
        try:
            stored = json.loads(self.file.read_bytes())
            changes = [Change(**{k: v for k, v in item.items() if k in _STORED}) for item in stored["changes"]]
            seconds = [float(value) for value in stored.get("seconds") or []]
        except FileNotFoundError:
            return
        except OSError as exc:
            _logger.error("The waiting changes (%s) can't be read: %s", self.file.name, exc.strerror)
            return
        except (ValueError, KeyError, TypeError, AttributeError):
            _logger.error("The waiting changes (%s) are damaged. They are kept as %s.damaged.",
                          self.file.name, self.file.stem)
            self.file.replace(self.file.with_suffix(".damaged"))
            return
        self._seconds = seconds
        for change in changes:
            if change.status in (SAVING, CHECKING) and change.attempts >= _MOST_RESTARTS:
                change.status = FAILED
                change.error = "This app stopped every time it made this change. Look on your NAS whether it was made."
            elif change.status in (SAVING, CHECKING):
                # Nobody knows whether the NAS got this one. Give it the time to finish, then look.
                change.status = CHECKING
                usual = max(seconds, default=_QUIET_AFTER_RESTART)
                quiet = min((change.started_at or time.time()) + 1.5 * usual, time.time() + _LONGEST_QUIET)
                self._quiet_until = max(self._quiet_until, quiet)
        self._changes = changes + self._changes
        if any(not change.is_finished for change in changes):
            _logger.info("Going on with %d change(s) that waited when the app stopped",
                         sum(not change.is_finished for change in changes))

    def reset(self) -> None:
        """Forget everything (for tests)."""
        with self._cond:
            self._changes = [c for c in self._changes if c.status in (SAVING, CHECKING) and c.attempts]
            self._hold, self._quiet_until = None, 0.0
            self._cond.wait_for(lambda: not self.is_busy(), timeout=5)
            self._changes, self._seconds, self._hold, self._quiet_until = [], [], None, 0.0
            self.file.unlink(missing_ok=True)
