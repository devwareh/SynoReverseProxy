import { countRules } from "./ruleList";

/** Offer the exported rules as a file. */
export const downloadRules = (data) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `reverse-proxy-rules-${new Date().toISOString().split("T")[0]}.json`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Safari reads the file a moment later
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

/** The rules in a file that was made with Export. Empty when it holds none. */
export const readRulesFile = async (file) => {
  try {
    const data = JSON.parse(await file.text());
    const rules = Array.isArray(data) ? data : data?.rules;
    return Array.isArray(rules) ? rules : [];
  } catch {
    return []; // Not JSON
  }
};

/**
 * What to say about the rules in a file that won't be added. Null when all of them will.
 * It stays on screen until it is closed, so it promises nothing about the others: the panel in
 * the corner tells how they are doing.
 */
export const describeImport = ({ queued = 0, failed = 0, skipped = 0, errors = [], skipped_rules: skippedRules = [] }) => {
  if (skipped === 0 && failed === 0) return null;
  const lines = queued > 0 ? [] : ["No rules to add."];
  if (skipped > 0) {
    const names = skippedRules.slice(0, 5).map(({ rule }) => rule).join(", ");
    lines.push(`${countRules(skipped)} skipped, because the address is already in use${names ? `: ${names}` : ""}${skipped > 5 && names ? " and more" : ""}.`);
  }
  if (failed > 0) lines.push(`${countRules(failed)} can't be imported.`);
  errors.forEach(({ rule, error }) => lines.push(`${rule}: ${error}`.replace(/\bFQDN\b/g, "host")));
  return lines.join("\n");
};
