import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import RuleCard from "./RuleCard";

const rule = {
  UUID: "rule-1",
  description: "Plex",
  frontend: {
    protocol: 1,
    port: 443,
    fqdn: "plex.example.com",
    https: { hsts: false },
  },
  backend: {
    protocol: 0,
    port: 32400,
    fqdn: "localhost",
  },
  customize_headers: [],
};

const renderCard = (props = {}) =>
  render(
    <RuleCard rule={rule} onSelect={jest.fn()} onEdit={jest.fn()} onDelete={jest.fn()} onDuplicate={jest.fn()} {...props} />
  );

describe("RuleCard operation state", () => {
  test("says on the row what didn't work", () => {
    renderCard({ operationState: { kind: "delete", status: "failed", operationId: "op-1" } });
    expect(screen.getByText("Not deleted")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /edit rule/i })).not.toHaveAttribute("aria-disabled");
  });

  test("while a change runs, the buttons do nothing but keep the focus", () => {
    const onEdit = jest.fn();
    renderCard({ onEdit, operationState: { kind: "update", status: "running", operationId: "op-2" } });
    expect(screen.getByText("Saving")).toBeInTheDocument();
    const edit = screen.getByRole("button", { name: /edit rule/i });
    edit.focus();
    fireEvent.click(edit);
    expect(onEdit).not.toHaveBeenCalled();
    expect(edit).toHaveFocus();
    expect(edit).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: /delete rule/i })).toHaveAttribute("aria-disabled", "true");
  });

  test("on a phone the actions have words, in a menu", () => {
    const onDelete = jest.fn();
    renderCard({ compact: true, onDelete, onToggleEnabled: jest.fn() });
    expect(screen.queryByRole("button", { name: "Delete rule" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(screen.getByRole("button", { name: "Turn off rule" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Delete rule" }));
    expect(onDelete).toHaveBeenCalledWith("rule-1", "Plex");
    expect(screen.queryByRole("button", { name: "Delete rule" })).not.toBeInTheDocument();
  });
});
