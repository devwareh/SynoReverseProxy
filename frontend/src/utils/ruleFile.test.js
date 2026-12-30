import { describeImport } from "./ruleFile";

// This message stays until it is closed, long after the import is done
test("says which rules were left out, and leaves the added ones to the panel in the corner", () => {
  const message = describeImport({ queued: 1, skipped: 1, skipped_rules: [{ rule: "Photos" }] });
  expect(message).toBe("1 rule skipped, because the address is already in use: Photos.");
});

test("says when nothing is added, and nothing at all when every rule is", () => {
  expect(describeImport({ queued: 0, skipped: 2 })).toBe("No rules to add.\n2 rules skipped, because the address is already in use.");
  expect(describeImport({ queued: 2 })).toBeNull();
});
