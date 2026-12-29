import { isUnfinished } from "./operationText";
import { getAclWhenOn, getRuleId } from "./ruleFields";

// The server blocks a rule that is turned off with this profile, and refuses it otherwise
const OFF_PROFILE_NAME = "SynoReverseProxy Off";
export const isOffProfile = (profile) => profile?.name === OFF_PROFILE_NAME;

/**
 * A profile is checked from top to bottom and the first match wins. An entry without
 * an address matches everyone, so nothing below it ever applies.
 *
 * Split the list into the entries that apply, what happens to everyone else, and how
 * many entries are out of reach.
 */
export const splitEntries = (rules) => {
  const everyone = rules.findIndex((rule) => !rule.address);
  if (everyone === -1) return { entries: rules, allowOthers: true, unreachable: 0 };
  return {
    entries: rules.slice(0, everyone),
    allowOthers: rules[everyone].access,
    unreachable: rules.length - everyone - 1,
  };
};

export const joinEntries = (entries, allowOthers) => [...entries, { access: allowOthers, address: "" }];

const isEveryone = (address) => /^(0\.0\.0\.0|::)\/0$/.test(address);

/** First and last address of an IPv4 range. Null for IPv6, which is only compared as text. */
const toRange = (address) => {
  const match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:\/(\d+))?$/.exec(address);
  if (!match) return null;
  const number = match.slice(1, 5).reduce((sum, part) => sum * 256 + Number(part), 0);
  const size = 2 ** (32 - Number(match[5] ?? 32));
  const start = Math.floor(number / size) * size;
  return [start, start + size - 1];
};

const covers = (outer, inner) => {
  if (isEveryone(outer)) return true;
  const [a, b] = [toRange(outer), toRange(inner)];
  if (!a || !b) return outer.toLowerCase() === inner.toLowerCase();
  return a[0] <= b[0] && b[1] <= a[1];
};

/**
 * The position of the entry that decides before this one does, with the opposite answer.
 * Then this entry never applies, which is hardly what the user meant. -1 if there is none.
 */
export const findOverruling = (entries, index) => {
  const { access, address } = entries[index];
  if (!address) return -1;
  const first = entries.slice(0, index).findIndex((entry) => entry.address && covers(entry.address, address));
  return first !== -1 && entries[first].access !== access ? first : -1;
};

const listAddresses = (entries) => {
  const addresses = entries.map((entry) => entry.address);
  if (addresses.length <= 2) return addresses.join(" and ");
  return `${addresses[0]} and ${addresses.length - 1} others`;
};

/** What a profile comes to, in one sentence. */
export const describeAccess = (allEntries, allowOthers) => {
  let entries = allEntries.filter((entry) => entry.address);
  let others = allowOthers;
  const everyone = entries.findIndex((entry) => isEveryone(entry.address));
  if (everyone !== -1) {
    others = entries[everyone].access;
    entries = entries.slice(0, everyone);
  }
  entries = entries.filter((_, index) => findOverruling(entries, index) === -1);

  // The entries that differ from the rest, and those that are taken out of them again
  const main = entries.filter((entry) => entry.access !== others);
  const exceptions = entries.filter(
    (entry, index) =>
      entry.access === others &&
      entries.some((other, i) => i > index && other.access !== others && covers(other.address, entry.address))
  );
  const apart = exceptions.length > 0 ? `, apart from ${listAddresses(exceptions)}` : "";

  if (others) return main.length === 0 ? "Anyone who can reach your NAS can open it." : `Anyone who can reach your NAS can open it, except ${listAddresses(main)}${apart}.`;
  return main.length === 0 ? "Nobody can open it." : `Only ${listAddresses(main)} can open it${apart}.`;
};

/**
 * The names of the rules that use a profile, also the ones that are off for now, and the
 * ones that will use it once the waiting changes are saved.
 */
export const rulesUsing = (rules, changes, profileId) => {
  const now = rules.filter((rule) => getAclWhenOn(rule) === profileId);
  const known = new Set(now.map(getRuleId));
  // Of several changes of one rule, the last one counts
  const planned = new Map();
  changes.forEach((change) => {
    if (!isUnfinished(change.status)) return;
    if (change.kind === "delete") change.ids.forEach((id) => planned.delete(id));
    else if (change.payload?.rule) planned.set(change.ids[0] || change.id, change.payload.rule);
  });
  const soon = [...planned].filter(([id, rule]) => rule.acl === profileId && !known.has(id)).map(([, rule]) => rule);
  return [...now, ...soon].map((rule) => rule.description || "Unnamed Rule");
};

export const listNames = (names) => {
  if (names.length > 4) return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more rules`;
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};
