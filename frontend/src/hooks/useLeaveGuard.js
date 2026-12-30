import { useEffect, useRef } from "react";

let leaveTimer = null;

/**
 * Keeps a half-filled form when the user leaves by way of the browser.
 *
 * "Back" closes the form, like Cancel does. That matters on a phone, where the form
 * covers the list and a swipe back would otherwise leave the app. Closing or reloading
 * the page asks first when something would be lost.
 */
export default function useLeaveGuard({ isOpen, isDirty, onBack }) {
  const onBackRef = useRef(onBack);
  useEffect(() => { onBackRef.current = onBack; });

  useEffect(() => {
    if (!isOpen) return undefined;
    // One extra step in the history stands for the open form. It may still be there from
    // a form that closed a moment ago.
    const { href } = window.location;
    const enter = () => {
      clearTimeout(leaveTimer);
      if (window.history.state?.form) return;
      // Going back must not scroll to where the page was when the form opened
      window.history.scrollRestoration = "manual";
      window.history.pushState({ form: true }, "");
    };
    enter();
    const handleBack = () => {
      // A link within the page, such as "Skip to main content", ends up here as well
      if (window.history.state?.form || window.location.href !== href) return;
      enter(); // the form may stay; when it closes, the cleanup takes this step back
      onBackRef.current();
    };
    window.addEventListener("popstate", handleBack);
    return () => {
      window.removeEventListener("popstate", handleBack);
      leaveTimer = setTimeout(() => {
        if (window.history.state?.form) window.history.back();
        leaveTimer = setTimeout(() => { window.history.scrollRestoration = "auto"; }, 200);
      });
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isDirty) return undefined;
    const ask = (e) => {
      e.preventDefault();
      e.returnValue = ""; // older browsers
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [isDirty]);
}
