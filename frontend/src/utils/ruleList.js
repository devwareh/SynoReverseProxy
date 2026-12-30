import { getAclWhenOn } from "./ruleFields";

/** "https://app.example.com:443" of one end of a rule, in lower case. */
export const addressOf = (end) =>
  `${end?.protocol === 0 ? "http" : "https"}://${end?.fqdn || ""}${end?.port ? `:${end.port}` : ""}`.toLowerCase();

export const countRules = (count) => `${count} ${count === 1 ? "rule" : "rules"}`;

/** The first few names, one on each line. */
export const listNames = (names) =>
  names.slice(0, 5).join("\n") + (names.length > 5 ? `\nand ${names.length - 5} more` : "");

/** The rules that a search finds. `profileNames`: the names of the access profiles by ID, or null. */
export const searchRules = (rules, searchTerm, profileNames) => {
  const term = searchTerm.trim().toLowerCase();
  if (!term) return rules;
  const address = term.replace(/\/$/, "");
  return rules.filter((rule) => {
    const texts = [rule.description, rule.frontend?.fqdn, rule.backend?.fqdn, rule.frontend?.port, rule.backend?.port];
    // The words that the row shows, such as "off" or the name of an access profile
    const settings = term.length > 2 ? [
      rule.enabled === false && "off",
      rule.frontend?.https?.hsts && "hsts",
      rule.enabled !== false && rule.frontend?.protocol === 0 && "not encrypted",
      profileNames?.[getAclWhenOn(rule)],
    ] : [];
    return (
      [...texts, ...settings].some((text) => text && String(text).toLowerCase().includes(term)) ||
      // A whole address, as copied from the list or a browser
      [rule.frontend, rule.backend].some((end) => addressOf(end).includes(address))
    );
  });
};

/** A sorted copy. `sortBy` is "description", "frontend" or "backend"; `sortOrder` is "asc" or "desc". */
export const sortRules = (rules, sortBy, sortOrder) => {
  const direction = sortOrder === "asc" ? 1 : -1;
  const byName = sortBy === "description";
  const textOf = (rule) => ((byName ? rule.description : rule[sortBy]?.fqdn) || "").toLowerCase();
  // Many services share a host such as localhost, so the port decides next
  const portOf = (rule) => (byName ? 0 : rule[sortBy]?.port || 0);
  return [...rules].sort((a, b) => {
    const [textA, textB] = [textOf(a), textOf(b)];
    if (textA !== textB) return textA < textB ? -direction : direction;
    return (portOf(a) - portOf(b)) * direction;
  });
};
