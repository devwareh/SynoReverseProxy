import { getAclWhenOn } from "./ruleFields";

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

const listAddresses = (entries) => {
  const addresses = entries.map((entry) => entry.address);
  if (addresses.length <= 2) return addresses.join(" and ");
  return `${addresses[0]} and ${addresses.length - 1} others`;
};

/** What a profile comes to, in one sentence. */
export const describeAccess = (entries, allowOthers) => {
  const filled = entries.filter((entry) => entry.address);
  const allowed = filled.filter((entry) => entry.access);
  const denied = filled.filter((entry) => !entry.access);
  if (allowOthers) {
    return denied.length === 0 ? "Everyone can open it." : `Everyone except ${listAddresses(denied)} can open it.`;
  }
  if (allowed.length === 0) return "Nobody can open it.";
  const exception = denied.length > 0 ? `, apart from ${listAddresses(denied)}` : "";
  return `Only ${listAddresses(allowed)} can open it${exception}.`;
};

/** The names of the rules that use a profile, also the ones that are off for now. */
export const rulesUsing = (rules, profileId) =>
  rules.filter((rule) => getAclWhenOn(rule) === profileId).map((rule) => rule.description || "Unnamed Rule");
