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
WORDS["bulk-delete"] = WORDS.delete;

const FALLBACK = ["Working", "Done", "Failed", "changed"];

export const isActive = (status) => status === "queued" || status === "running" || status === "verifying";

export const getRowText = (kind, status) => {
  const [running, done, failed] = WORDS[kind] || FALLBACK;
  if (status === "verifying") return "Checking";
  if (status === "succeeded") return done;
  if (status === "failed") return failed;
  return running;
};

export const getOperationMessage = ({ kind, status, targetLabel }) => {
  const [running, done, , participle] = WORDS[kind] || FALLBACK;
  if (status === "verifying") return `${targetLabel}: no clear answer, checking on your NAS`;
  if (status === "succeeded") return `${done}: ${targetLabel}`;
  if (status === "failed") return `${targetLabel} couldn't be ${participle}`;
  return `${running}: ${targetLabel}`;
};
