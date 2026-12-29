import { useCallback, useState } from "react";

const read = (key) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // blocked by the settings of the browser
  }
};

/** A choice that this browser remembers. An unknown stored value counts as the first option. */
export default function useSavedChoice(key, options) {
  const [choice, setChoice] = useState(() => {
    const stored = read(key);
    return options.includes(stored) ? stored : options[0];
  });

  const choose = useCallback((next) => {
    setChoice(next);
    try {
      window.localStorage.setItem(key, next);
    } catch {
      // It still holds until the page is closed
    }
  }, [key]);

  return [choice, choose];
}
