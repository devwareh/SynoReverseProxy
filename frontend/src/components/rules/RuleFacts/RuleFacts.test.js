import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import RuleFacts from "./RuleFacts";

const makeRule = ({ frontend, backend, ...rest } = {}) => ({
  UUID: "r1",
  frontend: { protocol: 1, port: 443, fqdn: "books.example.com", https: { hsts: false }, ...frontend },
  backend: { protocol: 0, port: 13378, fqdn: "localhost", ...backend },
  customize_headers: [],
  proxy_connect_timeout: 60,
  proxy_read_timeout: 60,
  proxy_send_timeout: 60,
  ...rest,
});

const facts = (rule, props) => {
  render(<RuleFacts rule={makeRule(rule)} {...props} />);
  const labels = screen.getAllByRole("term").map((element) => element.textContent);
  const values = screen.getAllByRole("definition").map((element) => element.textContent);
  return Object.fromEntries(labels.map((label, index) => [label, values[index]]));
};

test("a plain rule shows only what sets it apart", () => {
  expect(facts()).toEqual({ Address: "books.example.com", "Goes to": "localhost:13378", Access: "Not limited" });
  const link = screen.getByRole("link");
  expect(link).toHaveAttribute("href", "https://books.example.com");
  expect(link).toHaveAttribute("title", "Open https://books.example.com:443 in a new tab");
});

test("an unusual port and scheme stay in view", () => {
  expect(facts({ frontend: { port: 8443 }, backend: { protocol: 1, port: 9443 } })).toMatchObject({
    Address: "books.example.com:8443",
    "Goes to": "https://localhost:9443",
  });
});

test("an address without encryption says so twice", () => {
  expect(facts({ frontend: { protocol: 0, port: 80 } })).toMatchObject({
    Address: "http://books.example.com",
    Also: "Not encrypted",
  });
});

test("plain http on port 443 shows the port, because it isn't the usual one", () => {
  expect(facts({ frontend: { protocol: 0, port: 443 } }).Address).toBe("http://books.example.com:443");
});

test("the rest is on one line", () => {
  expect(
    facts({
      frontend: { https: { hsts: true } },
      customize_headers: [{ name: "a", value: "b" }],
      proxy_read_timeout: 600,
      proxy_send_timeout: 600,
    }).Also
  ).toBe("HSTS, 1 header, read and send 600\u00a0s");
});

test("Access names the profile, a missing one, and a rule that is off", () => {
  const access = (rule, props) => {
    const text = facts(rule, { hasProfile: true, ...props }).Access;
    cleanup();
    return text;
  };
  expect(access({}, { accessProfileName: "Family" })).toBe("Family");
  expect(access({})).toBe("Access profile");
  expect(access({}, { isProfileMissing: true })).toBe("Access profile deleted");
  expect(access({ enabled: false }, { accessProfileName: "Family" })).toBe("Nobody while it is off");
});
