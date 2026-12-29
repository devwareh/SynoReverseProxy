import { fireEvent, renderHook } from "@testing-library/react";
import useKeyboardShortcuts from "./useKeyboardShortcuts";

const press = (init, target = document.body) => fireEvent.keyDown(target, init);

describe("useKeyboardShortcuts", () => {
  test.each([
    ["Ctrl", { key: "k", ctrlKey: true }],
    ["Cmd", { key: "k", metaKey: true }],
  ])("ctrl+k fires with %s", (_name, event) => {
    const handler = jest.fn();
    renderHook(() => useKeyboardShortcuts({ "ctrl+k": handler }));
    press(event);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  test("other modifiers don't match", () => {
    const handler = jest.fn();
    renderHook(() => useKeyboardShortcuts({ "ctrl+k": handler }));
    press({ key: "k" });
    press({ key: "k", ctrlKey: true, shiftKey: true });
    press({ key: "k", altKey: true, ctrlKey: true });
    expect(handler).not.toHaveBeenCalled();
  });

  test("a plain letter is ignored while typing, Escape is not", () => {
    const letter = jest.fn();
    const escape = jest.fn();
    renderHook(() => useKeyboardShortcuts({ n: letter, Escape: escape }));
    const input = document.createElement("input");
    document.body.appendChild(input);
    press({ key: "n" }, input);
    press({ key: "Escape" }, input);
    expect(letter).not.toHaveBeenCalled();
    expect(escape).toHaveBeenCalledTimes(1);
    press({ key: "n" });
    expect(letter).toHaveBeenCalledTimes(1);
    input.type = "checkbox";
    press({ key: "n" }, input);
    expect(letter).toHaveBeenCalledTimes(2);
    input.remove();
  });
});
