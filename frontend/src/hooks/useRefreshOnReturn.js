import { useEffect, useRef } from "react";

// How long the list may be out of date before a look at the page loads it again
const REFRESH_AFTER_MS = 30000;

/** Rules can also change in DSM. Look again when the user comes back to the page. */
export default function useRefreshOnReturn({ enabled, rules, fetchRules }) {
  const lastLoadRef = useRef(0);
  useEffect(() => { lastLoadRef.current = Date.now(); }, [rules]);
  useEffect(() => {
    if (!enabled) return undefined;
    const refresh = () => {
      if (document.visibilityState === "hidden" || Date.now() - lastLoadRef.current < REFRESH_AFTER_MS) return;
      lastLoadRef.current = Date.now();
      fetchRules({ quiet: true });
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [enabled, fetchRules]);
}
