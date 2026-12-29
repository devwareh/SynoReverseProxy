import { act } from "@testing-library/react";

/**
 * Lets a mocked changesAPI behave like the line on the server. Nothing moves by itself:
 * a test says when the NAS starts on a change and when it has finished.
 */
export default function fakeLine(changesAPI) {
  let nextId = 1;
  let revision = 1;
  const line = { changes: [], hold: null, estimate: null };
  const answer = async () => ({ data: { ...line, changes: line.changes.map((change) => ({ ...change })), revision: String(revision) } });

  const toChange = ({ kind, ids = [], names = {}, rule, profile }) => ({
    id: `c${nextId++}`,
    kind,
    ids,
    label: rule?.description || profile?.name || (ids.length === 1 ? names[ids[0]] : `${ids.length} rules`),
    status: "waiting",
    error: null,
    group: null,
    attempts: 0,
    seconds: null,
    payload: { ...(rule && { rule }), ...(profile && { profile }) },
  });

  const look = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
  const find = (label) => line.changes.find((change) => change.label === label && change.status !== "done");

  changesAPI.getAll.mockImplementation(answer);
  changesAPI.add.mockImplementation(async (request) => {
    line.changes.push(toChange(request));
    return answer();
  });
  changesAPI.retry.mockImplementation(async (id) => {
    Object.assign(line.changes.find((change) => change.id === id), { status: "waiting", error: null });
    return answer();
  });
  changesAPI.remove.mockImplementation(async (id) => {
    line.changes = line.changes.filter((change) => change.id !== id);
    return answer();
  });
  changesAPI.resume.mockImplementation(answer);

  return {
    /** Put something in the line that another page added. */
    put: (request, values = {}) => {
      const change = { ...toChange(request), ...values };
      line.changes.push(change);
      return look();
    },
    set: (values) => { Object.assign(line, values); return look(); },
    start: (label, values = {}) => {
      Object.assign(find(label), { status: "saving", seconds: 0, attempts: 1, ...values });
      return look();
    },
    finish: (label) => {
      Object.assign(find(label), { status: "done", seconds: null });
      revision += 1;
      return look();
    },
    fail: (label, error) => {
      Object.assign(find(label), { status: "failed", seconds: null, attempts: 1, error });
      revision += 1;
      return look();
    },
    look,
  };
}
