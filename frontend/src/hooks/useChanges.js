import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { changesAPI } from "../utils/api";
import { toErrorString } from "../utils/errors";
import { isActive, isUnfinished } from "../utils/operationText";

const POLL_MS = 1000;
const POLL_ON_HOLD_MS = 4000;
// While nothing waits: another page or person may add something
const POLL_IDLE_MS = 10000;
const POLL_HIDDEN_MS = 30000;
// How long a finished change stays on screen, and the part of it that fades
const SHOW_DONE_MS = 5000;
const FADE_MS = 450;

/** The groups that aren't finished. Their changes were made with one click, so they are reported and leave together. */
const getBusyGroups = (changes) =>
  new Set(changes.filter((change) => change.group && isUnfinished(change.status)).map((change) => change.group.id));

const isReportable = (change, busyGroups) => change.status === "done" && !busyGroups.has(change.group?.id);

const EMPTY = { changes: [], hold: null, estimate: null, revision: null };

/**
 * The line of changes that the server saves to the NAS, one at a time.
 *
 * The server keeps the line, so every open page shows the same one, and it goes on when
 * this page is closed.
 *
 * @param {Object} options
 * @param {boolean} options.enabled - Whether the user is logged in.
 * @param {Function} options.onSaved - Called with the changes when something on the NAS changed.
 */
export default function useChanges({ enabled, onSaved }) {
  const [line, setLine] = useState(EMPTY);
  // Finished changes that this page has shown for long enough, or that ended before it was opened
  const [gone, setGone] = useState(() => new Set());
  const [fading, setFading] = useState(() => new Set());
  const [paused, setPaused] = useState(false);
  const [isOutOfReach, setIsOutOfReach] = useState(false);

  const revisionRef = useRef(null);
  const latestRef = useRef(0);
  const failuresRef = useRef(0);
  const onSavedRef = useRef(onSaved);
  useEffect(() => { onSavedRef.current = onSaved; });

  const show = useCallback((next) => {
    failuresRef.current = 0;
    setIsOutOfReach(false);
    const before = revisionRef.current;
    revisionRef.current = next.revision;
    if (before === null) {
      const busyGroups = getBusyGroups(next.changes);
      const old = next.changes.filter((change) => isReportable(change, busyGroups)).map((change) => change.id);
      if (old.length > 0) setGone((prev) => new Set([...prev, ...old]));
    }
    setLine(next);
    if (before !== null && before !== next.revision) onSavedRef.current(next.changes);
  }, []);

  /** Send something to the line and show the line that comes back. */
  const send = useCallback(async (request) => {
    latestRef.current += 1;
    const id = latestRef.current;
    try {
      const res = await request();
      // An answer that was overtaken by a newer one says what the line was like before
      if (id === latestRef.current && res?.data?.changes) show(res.data);
      return { success: true, data: res?.data };
    } catch (err) {
      return { success: false, error: toErrorString(err, "Request failed"), status: err?.response?.status };
    }
  }, [show]);

  const refresh = useCallback(async () => {
    const result = await send(() => changesAPI.getAll());
    if (!result.success && result.status !== 401) {
      failuresRef.current += 1;
      // One missed answer is normal: this page may itself come through the web server that restarts
      if (failuresRef.current >= 3) setIsOutOfReach(true);
    }
    return result;
  }, [send]);

  const add = useCallback((change) => send(() => changesAPI.add(change)), [send]);
  const resume = useCallback(() => send(() => changesAPI.resume()), [send]);

  // Whatever was wrong with these, the line on the server is the answer
  const act = useCallback(async (request) => {
    const result = await send(request);
    if (!result.success) await refresh();
    return result;
  }, [send, refresh]);
  const retry = useCallback((id) => act(() => changesAPI.retry(id)), [act]);

  const changesRef = useRef(line.changes);
  useEffect(() => { changesRef.current = line.changes; });
  const remove = useCallback((id) => {
    if (changesRef.current.find((change) => change.id === id)?.status === "done") {
      setGone((prev) => new Set(prev).add(id));
      return Promise.resolve({ success: true });
    }
    return act(() => changesAPI.remove(id));
  }, [act]);

  // -- asking again ---------------------------------------------------------
  const isBusy = line.changes.some((change) => isUnfinished(change.status));
  const isOnHold = Boolean(line.hold) && !line.changes.some((change) => isActive(change.status));
  useEffect(() => {
    if (!enabled) return undefined;
    let timer;
    let stopped = false;
    const next = () => {
      const pause = !isBusy
        ? document.visibilityState === "hidden" ? POLL_HIDDEN_MS : POLL_IDLE_MS
        : isOnHold || document.visibilityState === "hidden" ? POLL_ON_HOLD_MS : POLL_MS;
      timer = setTimeout(async () => {
        await refresh();
        if (!stopped) next();
      }, pause);
    };
    const look = () => {
      if (document.visibilityState !== "hidden") refresh();
    };
    next();
    document.addEventListener("visibilitychange", look);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [enabled, isBusy, isOnHold, refresh]);

  useEffect(() => {
    if (enabled) {
      refresh();
      return;
    }
    // Logged out: the line goes on, but this page shows nothing of it
    latestRef.current += 1;
    revisionRef.current = null;
    failuresRef.current = 0;
    setLine(EMPTY);
    setGone(new Set());
    setIsOutOfReach(false);
  }, [enabled, refresh]);

  // -- finished changes leave the screen ------------------------------------
  const busyGroups = getBusyGroups(line.changes);
  const shownDone = line.changes
    .filter((change) => isReportable(change, busyGroups) && !gone.has(change.id))
    .map((change) => change.id)
    .join(" ");
  const timersRef = useRef(new Map());
  useEffect(() => {
    const timers = timersRef.current;
    const wanted = new Set(paused ? [] : shownDone.split(" ").filter(Boolean));
    [...timers.keys()].filter((id) => !wanted.has(id)).forEach((id) => {
      timers.get(id).forEach(clearTimeout);
      timers.delete(id);
    });
    wanted.forEach((id) => {
      if (timers.has(id)) return;
      timers.set(id, [
        setTimeout(() => setFading((prev) => new Set(prev).add(id)), SHOW_DONE_MS - FADE_MS),
        setTimeout(() => setGone((prev) => new Set(prev).add(id)), SHOW_DONE_MS),
      ]);
    });
  }, [shownDone, paused]);
  useEffect(() => () => timersRef.current.forEach((timers) => timers.forEach(clearTimeout)), []);
  // The pointer or the focus is on the last one when it goes, so nothing tells that it left
  useEffect(() => { if (!shownDone) setPaused(false); }, [shownDone]);

  const changes = useMemo(
    () => line.changes
      .filter((change) => !gone.has(change.id))
      .map((change) => (fading.has(change.id) ? { ...change, isFading: true } : change)),
    [line.changes, gone, fading]
  );

  return {
    changes,
    hold: line.hold,
    estimate: line.estimate,

    isOutOfReach,
    add,
    retry,
    remove,
    resume,
    refresh,
    setPaused,
  };
}
