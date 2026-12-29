import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import OperationsPanel from "./OperationsPanel";

const baseOperations = [
  {
    id: "op-running",
    kind: "update",
    targetLabel: "Plex",
    status: "running",
    attempts: 1,
    startedAt: Date.now() - 1500,
    finishedAt: null,
  },
  {
    id: "op-verifying",
    kind: "delete",
    targetLabel: "Old Rule",
    status: "verifying",
    attempts: 1,
    startedAt: Date.now() - 3000,
    finishedAt: null,
  },
  {
    id: "op-failed",
    kind: "create",
    targetLabel: "New Rule",
    status: "failed",
    recoverable: true,
    attempts: 1,
    startedAt: Date.now() - 5000,
    finishedAt: Date.now() - 2000,
    errorMessage: "Timeout",
  },
  {
    id: "op-done",
    kind: "create",
    targetLabel: "Done Rule",
    status: "succeeded",
    attempts: 1,
    startedAt: Date.now() - 7000,
    finishedAt: Date.now() - 1000,
  },
];

describe("OperationsPanel", () => {
  const renderPanel = (props = {}) =>
    render(
      <OperationsPanel
        operations={baseOperations}
        onRetryOperation={jest.fn()}
        onEditOperation={jest.fn()}
        onDismissOperation={jest.fn()}
        {...props}
      />
    );

  test("says in words what each change is doing", () => {
    renderPanel();
    expect(screen.getByText("Saving: Plex")).toBeInTheDocument();
    expect(screen.getByText("Old Rule: no clear answer, checking on your NAS")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("New Rule couldn't be created");
    expect(screen.getByRole("alert")).toHaveTextContent("Timeout");
    expect(screen.getByText("Created: Done Rule")).toBeInTheDocument();
  });

  test("a failed change can be tried again, corrected or dismissed, by its name", () => {
    const onRetryOperation = jest.fn();
    const onEditOperation = jest.fn();
    const onDismissOperation = jest.fn();
    renderPanel({ onRetryOperation, onEditOperation, onDismissOperation });
    fireEvent.click(screen.getByRole("button", { name: "Try again: New Rule" }));
    expect(onRetryOperation).toHaveBeenCalledWith("op-failed");
    fireEvent.click(screen.getByRole("button", { name: "Open the form again: New Rule" }));
    expect(onEditOperation).toHaveBeenCalledWith(baseOperations[2]);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss: New Rule" }));
    expect(onDismissOperation).toHaveBeenCalledWith("op-failed");
  });

  test("a change that is still running can't be dismissed", () => {
    renderPanel({ operations: baseOperations.slice(0, 1) });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
