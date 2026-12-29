import React from "react";
import { render, screen } from "@testing-library/react";
import RuleAddress from "./RuleAddress";

test.each([
  // side, protocol, port, what is on screen, the whole address
  ["frontend", "HTTPS", 443, "a.example.com", "https://a.example.com:443"],
  ["frontend", "HTTPS", 8443, "a.example.com:8443", "https://a.example.com:8443"],
  ["frontend", "HTTP", 80, "http://a.example.com", "http://a.example.com:80"],
  ["backend", "HTTP", 80, "a.example.com:80", "http://a.example.com:80"],
  ["backend", "HTTPS", 9443, "https://a.example.com:9443", "https://a.example.com:9443"],
])("%s %s %i leaves out only what is usual, and keeps the rest in the title", (side, protocol, port, shown, full) => {
  render(<RuleAddress side={side} protocol={protocol} fqdn="a.example.com" port={port} />);
  expect(screen.getByTitle(full)).toHaveTextContent(new RegExp(`^${shown}$`));
});

test("a link says where it goes", () => {
  render(<RuleAddress side="frontend" protocol="HTTPS" fqdn="a.example.com" port={443} href="https://a.example.com" />);
  expect(screen.getByRole("link", { name: "a.example.com" })).toHaveAttribute("title", "Open https://a.example.com:443 in a new tab");
});
