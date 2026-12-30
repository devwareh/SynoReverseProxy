// What a change on the NAS is called while it runs, when it worked and when it didn't.
// "row" is short, for the rule itself. "message" stands alone and names the rule.
const WORDS = {
  create: ["Creating", "Created", "Not created", "created"],
  update: ["Saving", "Saved", "Not saved", "saved"],
  delete: ["Deleting", "Deleted", "Not deleted", "deleted"],
  "turn-on": ["Turning on", "Turned on", "Not turned on", "turned on"],
  open: ["Opening", "Opened", "Not opened", "opened"],
  "turn-off": ["Turning off", "Turned off", "Not turned off", "turned off"],
};
WORDS["profile-create"] = WORDS.create;
WORDS["profile-update"] = WORDS.update;
WORDS["profile-delete"] = WORDS.delete;

const FALLBACK = ["Working", "Done", "Failed", "changed"];

/** Something is going on right now, so a spinner turns. */
export const isActive = (status) => status === "saving" || status === "checking" || status === "opening";
export const isUnfinished = (status) => status === "waiting" || isActive(status);

export const isProfileChange = ({ kind }) => kind.startsWith("profile-");

const nameOf = (change) => (isProfileChange(change) ? `access profile ${change.label}` : change.label);

export const getRowText = (kind, status) => {
  const [running, done, failed] = WORDS[kind] || FALLBACK;
  if (status === "waiting") return "Waiting";
  if (status === "checking") return "Checking";
  if (status === "done") return done;
  if (status === "failed") return failed;
  return running;
};

export const getOperationMessage = (change) => {
  const { kind, status } = change;
  const [running, done, , participle] = WORDS[kind] || FALLBACK;
  const name = nameOf(change);
  if (status === "checking") return `${name}: no clear answer yet, looking on your NAS`;
  if (status === "done") return `${done}: ${name}`;
  if (status === "failed") return `${name.charAt(0).toUpperCase()}${name.slice(1)} couldn't be ${participle}`;
  return `${running}: ${name}`;
};

const roundSeconds = (seconds) =>
  seconds < 90 ? Math.max(5, Math.round(seconds / 5) * 5) : Math.round(seconds / 60) * 60;

/** "about 45 seconds". Rounded, because it is a guess. */
export const describeSeconds = (seconds) => {
  const rounded = roundSeconds(seconds);
  return seconds < 90 ? `about ${rounded} seconds` : `about ${rounded / 60} minutes`;
};

/** What to say about the time that the change on the NAS takes. */
export const describeTime = (seconds, estimate) => {
  if (seconds === null || seconds === undefined) return null;
  const soFar = `${seconds} ${seconds === 1 ? "second" : "seconds"} so far.`;
  if (!estimate) return soFar;
  if (estimate.current) return `Probably ${describeSeconds(estimate.current)} left, going by your last saves.`;
  // The usual time is shown rounded, so only call it longer when it is longer than that
  if (seconds <= roundSeconds(estimate.usual)) return soFar;
  return `Taking longer than usual: ${seconds} seconds so far. Your last saves took ${describeSeconds(estimate.usual)}.`;
};
