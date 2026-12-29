import { fireEvent, render, screen } from "@testing-library/react";
import OperationsPanel from "./OperationsPanel";

const change = (id, kind, label, status, extra = {}) => ({
  id, kind, label, status, ids: kind.endsWith("create") ? [] : [`rule-${id}`], group: null, attempts: 0, seconds: null, error: null, ...extra,
});

const handlers = () => ({
  onRetry: jest.fn(), onEdit: jest.fn(), onDismiss: jest.fn(), onConnect: jest.fn(), onResume: jest.fn(), onPauseChange: jest.fn(),
});

const renderPanel = (props) => {
  const given = handlers();
  render(<OperationsPanel {...given} {...props} />);
  return given;
};

const saving = change("1", "update", "Plex", "saving", { seconds: 12, attempts: 1 });
const waiting = [change("2", "turn-off", "Photos", "waiting"), change("3", "create", "Wiki", "waiting")];

describe("the line", () => {
  test("says what is saved now, and that the time is a guess", () => {
    renderPanel({ changes: [saving, ...waiting], estimate: { usual: 45, current: 33, all: 123 } });
    expect(screen.getByText("Saving: Plex")).toBeInTheDocument();
    expect(screen.getByText("Probably about 35 seconds left, going by your last saves.")).toBeInTheDocument();
    expect(screen.getByText("All done in about 2 minutes, probably")).toBeInTheDocument();
    expect(screen.getByText("You can keep working, or close this page.")).toBeInTheDocument();
  });

  test("without a measured save it only counts", () => {
    renderPanel({ changes: [saving] });
    expect(screen.getByText("12 seconds so far.")).toBeInTheDocument();
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
  });

  test("a quick save isn't called slower than usual, because the usual time is rounded up", () => {
    renderPanel({ changes: [{ ...saving, seconds: 2 }], estimate: { usual: 2, current: null, all: 0 } });
    expect(screen.getByText("2 seconds so far.")).toBeInTheDocument();
  });

  test("a save that takes longer than usual says so", () => {
    renderPanel({ changes: [{ ...saving, seconds: 80 }], estimate: { usual: 45, current: 0, all: 0 } });
    expect(screen.getByText("Taking longer than usual: 80 seconds so far. Your last saves took about 45 seconds.")).toBeInTheDocument();
  });

  test("no answer in time isn't called saved or failed", () => {
    renderPanel({ changes: [{ ...saving, status: "checking" }] });
    expect(screen.getByText("Plex: no clear answer yet, looking on your NAS")).toBeInTheDocument();
  });

  test("what waits can be seen, cancelled, and changed when it is new", () => {
    const { onDismiss, onEdit } = renderPanel({ changes: [saving, ...waiting] });
    expect(screen.queryByText("Turn off: Photos")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "2 waiting" }));
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent("Turn off: Photos");
    expect(second).toHaveTextContent("Create: Wiki");
    fireEvent.click(screen.getByRole("button", { name: "Cancel: Photos" }));
    expect(onDismiss).toHaveBeenCalledWith("2");
    fireEvent.click(screen.getByRole("button", { name: "Edit Wiki" }));
    expect(onEdit).toHaveBeenCalledWith(waiting[1]);
    // What is being saved can't be stopped, so nothing offers it
    expect(screen.queryByRole("button", { name: "Cancel: Plex" })).not.toBeInTheDocument();
  });

  test("an ended login says what to do", () => {
    const { onConnect } = renderPanel({ changes: waiting, hold: { reason: "login", message: "Log in to go on." } });
    expect(screen.getByText("Your NAS wants a new login")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Connect to NAS" }));
    expect(onConnect).toHaveBeenCalled();
  });

  test("a NAS out of reach is tried again by itself, or now", () => {
    const { onResume } = renderPanel({ changes: waiting, hold: { reason: "unreachable", message: "Trying again by itself." } });
    expect(screen.getByText("Trying again by itself.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try now" }));
    expect(onResume).toHaveBeenCalled();
  });

  test("a lost server is named, without promising progress", () => {
    renderPanel({ changes: [saving], isOutOfReach: true, estimate: { usual: 45, current: 33, all: 33 } });
    expect(screen.getByText(/lost contact with this app's server/)).toBeInTheDocument();
    expect(screen.queryByText(/left/)).not.toBeInTheDocument();
  });
});

describe("the reports", () => {
  const failed = change("4", "create", "New Rule", "failed", { error: "Name is taken.", attempts: 2 });

  test("a failed change can be tried again, corrected or dismissed, by its name", () => {
    const { onRetry, onEdit, onDismiss } = renderPanel({ changes: [failed] });
    expect(screen.getByRole("alert")).toHaveTextContent("New Rule couldn't be created");
    expect(screen.getByRole("alert")).toHaveTextContent("Name is taken.");
    expect(screen.getByRole("alert")).toHaveTextContent("Tried 2 times.");
    fireEvent.click(screen.getByRole("button", { name: "Try again: New Rule" }));
    expect(onRetry).toHaveBeenCalledWith("4");
    fireEvent.click(screen.getByRole("button", { name: "Open the form again: New Rule" }));
    expect(onEdit).toHaveBeenCalledWith(failed);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: New Rule" }));
    expect(onDismiss).toHaveBeenCalledWith("4");
  });

  test("a rule on screen reports its own save, a new one is reported here", () => {
    renderPanel({ changes: [change("5", "update", "Plex", "done"), change("6", "create", "Wiki", "done")] });
    expect(screen.queryByText("Saved: Plex")).not.toBeInTheDocument();
    expect(screen.getByText("Created: Wiki")).toBeInTheDocument();
  });

  test("an import gets one line, once all of it is done", () => {
    const group = { id: "g", label: "Import", size: 3 };
    const done = [change("7", "create", "A", "done", { group }), change("8", "create", "B", "done", { group })];
    const { onDismiss } = renderPanel({ changes: [...done, change("9", "create", "C", "failed", { group, error: "No." })] });
    expect(screen.getByText("Added 2 of 3 rules")).toBeInTheDocument();
    expect(screen.queryByText("Created: A")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: Added 2 of 3 rules" }));
    expect(onDismiss.mock.calls).toEqual([["7"], ["8"]]);
  });
});
