import { render, screen } from "@testing-library/react";
import RuleAddress from "./RuleAddress";

test.each([
  // side, protocol, port, what is on screen, the title with the whole address
  ["frontend", 1, 443, "a.example.com", "Open https://a.example.com:443 in a new tab"],
  ["frontend", 1, 8443, "a.example.com:8443", "Open https://a.example.com:8443 in a new tab"],
  ["frontend", 0, 80, "http://a.example.com", "Open http://a.example.com:80 in a new tab"],
  ["backend", 0, 80, "a.example.com:80", "http://a.example.com:80"],
  ["backend", 1, 9443, "https://a.example.com:9443", "https://a.example.com:9443"],
])("%s %i %i leaves out only what is usual, and keeps the rest in the title", (side, protocol, port, shown, title) => {
  render(<RuleAddress side={side} rule={{ [side]: { protocol, fqdn: "a.example.com", port } }} />);
  expect(screen.getByTitle(title)).toHaveTextContent(new RegExp(`^${shown}$`));
  expect(screen.queryAllByRole("link")).toHaveLength(side === "frontend" ? 1 : 0);
});

test("a wildcard has no address to open", () => {
  render(<RuleAddress side="frontend" rule={{ frontend: { protocol: 1, fqdn: "*.example.com", port: 443 } }} />);
  expect(screen.getByTitle("https://*.example.com:443")).toBeInTheDocument();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
});
