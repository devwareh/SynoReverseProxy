/**
 * The control that was used may be gone after the change, and the keyboard focus with it.
 * Then the heading of the list takes over, so Tab doesn't start at the top of the page.
 */
export const keepFocus = () =>
  setTimeout(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    (document.getElementById("rules-heading") || document.getElementById("new-rule"))?.focus();
  });
