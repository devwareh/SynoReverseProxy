import { rulesUsing, describeAccess, findOverruling, splitEntries } from "./accessProfiles";

const allow = (address) => ({ access: true, address });
const deny = (address) => ({ access: false, address });

test.each([
  ["Only 192.168.1.0/24 can open it.", [allow("192.168.1.0/24")], false],
  ["Nobody can open it.", [], false],
  ["Nobody can open it.", [deny("10.0.0.1")], false],
  ["Anyone who can reach your NAS can open it.", [], true],
  ["Anyone who can reach your NAS can open it, except 10.0.0.1.", [deny("10.0.0.1")], true],
  // The first match wins, so the order decides what is true
  ["Only 192.168.1.0/24 can open it, apart from 192.168.1.50.", [deny("192.168.1.50"), allow("192.168.1.0/24")], false],
  ["Only 192.168.1.0/24 can open it.", [allow("192.168.1.0/24"), deny("192.168.1.50")], false],
  ["Anyone who can reach your NAS can open it, except 10.0.0.0/8, apart from 10.0.0.7.", [allow("10.0.0.7"), deny("10.0.0.0/8")], true],
  // The widest range is everyone, whatever comes after it
  ["Anyone who can reach your NAS can open it.", [allow("0.0.0.0/0")], false],
  ["Nobody can open it.", [deny("0.0.0.0/0"), allow("10.0.0.1")], true],
  ["Only 10.0.0.1 and 2 others can open it.", [allow("10.0.0.1"), allow("10.0.0.2"), allow("fd00::1")], false],
])("%s", (sentence, entries, allowOthers) => {
  expect(describeAccess(entries, allowOthers)).toBe(sentence);
});

test("the last change of a rule says whether it will use a profile", () => {
  const change = (kind, ids, acl, status = "waiting") =>
    ({ id: `${kind}-${acl}`, kind, ids, status, payload: kind === "delete" ? {} : { rule: { description: ids[0] || "New", acl } } });
  const rules = [{ UUID: "now", description: "now", frontend: { acl: "p1" } }];
  const names = (...changes) => rulesUsing(rules, changes, "p1");
  expect(names()).toEqual(["now"]);
  expect(names(change("create", [], "p1"), change("update", ["a"], "p1", "failed"))).toEqual(["now", "New"]);
  expect(names(change("update", ["a"], "p1", "saving"), change("update", ["a"], "p1"))).toEqual(["now", "a"]);
  expect(names(change("update", ["a"], "p1", "saving"), change("update", ["a"], null))).toEqual(["now"]);
  expect(names(change("update", ["a"], "p1", "saving"), change("delete", ["a"]))).toEqual(["now"]);
  expect(names(change("update", ["now"], null))).toEqual(["now"]);
});

test("finds the line that decides before a contradicting one", () => {
  const entries = [allow("10.0.0.0/8"), deny("10.1.2.3"), deny("192.168.1.1"), allow("10.9.9.9")];
  expect(entries.map((_, index) => findOverruling(entries, index))).toEqual([-1, 0, -1, -1]);
});

test("nothing below everyone applies", () => {
  expect(splitEntries([allow("10.0.0.1"), deny(""), allow("10.0.0.2")])).toEqual({
    entries: [allow("10.0.0.1")], allowOthers: false, unreachable: 1,
  });
});
