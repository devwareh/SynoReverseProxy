/**
 * Turn an axios error into text that is safe to show.
 *
 * FastAPI sends a list of {loc, msg, type} for a 422, this app's own errors are
 * objects with a `message`, and some are plain strings. React throws when it is
 * asked to render an object, so everything has to become a string here.
 */
export const toErrorString = (err, fallback = "An error occurred") => {
  const detail = err?.response?.data?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail))
    return detail.map((d) => d?.msg || JSON.stringify(d)).join("; ");
  if (detail && typeof detail === "object") {
    const text = [detail.message, detail.error].find((value) => typeof value === "string" && value);
    return text || JSON.stringify(detail);
  }
  // The words of the request library mean nothing to the user
  if (err?.code === "ERR_NETWORK") {
    return "This app's own server didn't answer. Check that it is running, and your connection.";
  }
  if (err?.code === "ECONNABORTED") return "The server took too long to answer.";
  if (err?.response?.status) return `${fallback} (error ${err.response.status})`;
  return err?.message || fallback;
};
