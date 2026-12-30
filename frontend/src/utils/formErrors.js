// The server answers with sentences. Those about one field belong beside that field.
const FIELD_PATTERNS = [
  [/^Frontend FQDN (.*)$/, "frontend_fqdn", "The host"],
  [/^Backend FQDN (.*)$/, "backend_fqdn", "The host"],
  [/^Frontend port (.*)$/, "frontend_port", "The port"],
  [/^Backend port (.*)$/, "backend_port", "The port"],
];

/** Sort the answer of a check into messages for fields and messages for the whole form. */
export const toFormErrors = ({ errors = [], conflicts = [] } = {}) => {
  const fields = {};
  const messages = [];

  errors.forEach((error) => {
    const text = String(error);
    const found = FIELD_PATTERNS.find(([pattern]) => pattern.test(text));
    if (found && !fields[found[1]]) fields[found[1]] = `${found[2]} ${text.match(found[0])[1]}.`.replace(/\.\.$/, ".");
    else messages.push(text);
  });

  if (conflicts.length > 0) {
    const names = conflicts.map((conflict) => `"${conflict.description}"`).join(", ");
    fields.frontend_fqdn = `${names} already uses this host and port.`;
  }

  return { fields, messages };
};
