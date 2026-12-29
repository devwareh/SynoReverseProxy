import React from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import RuleGrid from "./RuleGrid";

const rule = (id, description, extra = {}) => ({
  UUID: id,
  description,
  frontend: { protocol: 1, port: 443, fqdn: `${id}.example.com`, https: { hsts: false } },
  backend: { protocol: 0, port: 3000, fqdn: "localhost" },
  customize_headers: [],
  ...extra,
});

const renderGrid = (props = {}) =>
  render(
    <RuleGrid
      rules={[rule("plain", "Plain"), rule("special", "Special", { proxy_read_timeout: 600, customize_headers: [{ name: "a", value: "b" }] })]}
      selectedRules={new Set(["plain"])}
      onSelectRule={jest.fn()}
      onToggleAll={jest.fn()}
      onEditRule={jest.fn()}
      onDeleteRule={jest.fn()}
      onDuplicateRule={jest.fn()}
      {...props}
    />
  );

test("a column heading sorts, and says which way the list runs", () => {
  const onSort = jest.fn();
  renderGrid({ onSort, sortBy: "frontend", sortOrder: "desc" });
  expect(screen.getByRole("columnheader", { name: "Frontend" })).toHaveAttribute("aria-sort", "descending");
  expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "none");
  fireEvent.click(screen.getByRole("button", { name: "Backend" }));
  expect(onSort).toHaveBeenCalledWith("backend");
});

test("select all shows when only some rules are selected", () => {
  renderGrid();
  expect(screen.getByRole("checkbox", { name: "Select all rules" })).toBePartiallyChecked();
});

test("a row lists only the settings that differ from the defaults", () => {
  renderGrid();
  expect(within(screen.getByRole("row", { name: "Plain" })).queryByRole("list")).not.toBeInTheDocument();
  const special = within(screen.getByRole("row", { name: "Special" }));
  expect(special.getByText("1 header")).toBeInTheDocument();
  expect(special.getByText("Timeouts 60/600/60 s")).toBeInTheDocument();
});

test("a rule open to a few says which profile it has, and plain HTTP is named", () => {
  renderGrid({
    rules: [
      rule("a", "Limited", { frontend: { protocol: 1, port: 443, fqdn: "a.example.com", acl: "p1" } }),
      rule("b", "Plain", { frontend: { protocol: 0, port: 80, fqdn: "b.example.com" } }),
    ],
    profileNames: { p1: "Home network" },
  });
  expect(within(screen.getByRole("row", { name: "Limited" })).getByText("Home network")).toBeInTheDocument();
  expect(within(screen.getByRole("row", { name: "Plain" })).getByText("Not encrypted")).toBeInTheDocument();
});
