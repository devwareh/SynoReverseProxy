import { act, renderHook, waitFor } from "@testing-library/react";
import useRules from "./useRules";
import { changesAPI, rulesAPI } from "../utils/api";

jest.mock("../utils/api", () => ({
  rulesAPI: { getAll: jest.fn(), getById: jest.fn(), export: jest.fn(), import: jest.fn(), validate: jest.fn() },
  changesAPI: { getAll: jest.fn(), add: jest.fn(), retry: jest.fn(), remove: jest.fn(), resume: jest.fn() },
}));

const PHOTOS = { UUID: "r1", description: "Photos", frontend: { fqdn: "a.example.com", port: 443, protocol: 1 } };
const change = (id, kind, status, extra = {}) => ({
  id, kind, status, label: "Photos", ids: ["r1"], group: null, attempts: 1, seconds: null, error: null, payload: {}, ...extra,
});
const line = (changes, revision = "1", extra = {}) => ({ data: { changes, hold: null, estimate: null, revision, ...extra } });
const lost = () => Object.assign(new Error("Network Error"), { request: {} });

const start = async () => {
  const view = renderHook((options) => useRules(options), { initialProps: { enabled: true } });
  await waitFor(() => expect(view.result.current.rules).toHaveLength(1));
  return view;
};
// One second at a time, with room for the answers in between
const wait = async (ms) => {
  for (let passed = 0; passed < ms; passed += 1000) {
    await act(async () => { jest.advanceTimersByTime(1000); });
  }
};
const statuses = (hook) => hook.result.current.line.changes.map(({ status }) => status);

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetAllMocks();
  rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [PHOTOS] } } });
  changesAPI.getAll.mockResolvedValue(line([]));
});
afterEach(() => jest.useRealTimers());

test("a change goes into the line with the names of its rules, and shows on the rule", async () => {
  const hook = await start();
  changesAPI.add.mockResolvedValue(line([change("c1", "turn-off", "waiting")]));
  let result;
  await act(async () => { result = await hook.result.current.setRulesEnabled(["r1"], false); });
  expect(result.success).toBe(true);
  expect(changesAPI.add).toHaveBeenCalledWith({ kind: "turn-off", ids: ["r1"], names: { r1: "Photos" } });
  expect(hook.result.current.operationStateByRuleId.r1).toEqual({
    kind: "turn-off", status: "waiting", operationId: "c1", plan: { enabled: false },
  });
});

test("a change that never reached the server is no change, and says why", async () => {
  const hook = await start();
  changesAPI.add.mockRejectedValue({ response: { status: 422, data: { detail: "Pick a profile first." } } });
  let result;
  await act(async () => { result = await hook.result.current.setRulesEnabled(["r1"], true); });
  expect(result).toMatchObject({ success: false, error: "Pick a profile first." });
  expect(hook.result.current.line.changes).toEqual([]);
});

test("it asks every second while something waits, and loads the rules once it is saved", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  const before = changesAPI.getAll.mock.calls.length;
  await wait(3000);
  expect(changesAPI.getAll.mock.calls.length - before).toBe(3);
  expect(rulesAPI.getAll).toHaveBeenCalledTimes(1);
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "done")], "2"));
  await wait(1000);
  expect(statuses(hook)).toEqual(["done"]);
  expect(rulesAPI.getAll).toHaveBeenCalledTimes(2);
});

test("while nothing waits it asks rarely, and still finds what another page added", async () => {
  const hook = await start();
  const before = changesAPI.getAll.mock.calls.length;
  await wait(9000);
  expect(changesAPI.getAll).toHaveBeenCalledTimes(before);
  changesAPI.getAll.mockResolvedValue(line([change("c9", "delete", "waiting")]));
  await wait(1000);
  expect(statuses(hook)).toEqual(["waiting"]);
});

test("the rules load again when DSM doesn't answer right after a save", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  rulesAPI.getAll.mockRejectedValueOnce(lost());
  rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [{ ...PHOTOS, description: "Holiday photos" }] } } });
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "done")], "2"));
  await wait(1000);
  expect(hook.result.current.rules[0].description).toBe("Photos");
  expect(hook.result.current.error).toBeNull();
  await wait(2000);
  expect(hook.result.current.rules[0].description).toBe("Holiday photos");
});

test("finished changes leave after a moment, failed ones stay", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "done"), change("c2", "delete", "failed")], "2"));
  await wait(1000);
  expect(statuses(hook)).toEqual(["done", "failed"]);
  await wait(6000);
  expect(statuses(hook)).toEqual(["failed"]);
});

test("they stay while the pointer is on them", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "done")], "2"));
  await wait(1000);
  act(() => hook.result.current.line.setPaused(true));
  await wait(20000);
  expect(statuses(hook)).toEqual(["done"]);
  act(() => hook.result.current.line.setPaused(false));
  await wait(6000);
  expect(statuses(hook)).toEqual([]);
});

test("a reload doesn't bring back what was reported before it", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "done"), change("c2", "update", "failed")], "7"));
  const hook = await start();
  expect(statuses(hook)).toEqual(["failed"]);
});

test("a page opened in the middle of an import keeps what is done, to count it at the end", async () => {
  const group = { id: "g1", label: "2 imported rules", size: 2 };
  changesAPI.getAll.mockResolvedValue(line([change("c1", "create", "done", { group }), change("c2", "create", "saving", { group })]));
  const hook = await start();
  expect(statuses(hook)).toEqual(["done", "saving"]);
});

test("an answer that was overtaken can't bring an old line back", async () => {
  const hook = await start();
  let finishOld;
  changesAPI.getAll.mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }));
  await act(async () => { hook.result.current.line.refresh(); });
  changesAPI.add.mockResolvedValue(line([change("c1", "delete", "waiting")]));
  await act(async () => { await hook.result.current.deleteRules(["r1"]); });
  await act(async () => finishOld(line([])));
  expect(statuses(hook)).toEqual(["waiting"]);
});

test("one missed answer is nothing, three are", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  changesAPI.getAll.mockRejectedValue(lost());
  await wait(2000);
  expect(hook.result.current.line.isOutOfReach).toBe(false);
  await wait(1000);
  expect(hook.result.current.line.isOutOfReach).toBe(true);
  expect(statuses(hook)).toEqual(["saving"]);
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  await wait(1000);
  expect(hook.result.current.line.isOutOfReach).toBe(false);
});

test("a change that began in the meantime can't be cancelled, and the line shows that", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "waiting")]));
  const hook = await start();
  changesAPI.remove.mockRejectedValue({ response: { status: 409, data: { detail: "Your NAS is already saving this." } } });
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  let result;
  await act(async () => { result = await hook.result.current.line.remove("c1"); });
  expect(result).toMatchObject({ success: false, error: "Your NAS is already saving this." });
  expect(statuses(hook)).toEqual(["saving"]);
});

test("a rule with several changes shows the one that runs, and knows where it ends", async () => {
  changesAPI.getAll.mockResolvedValue(line([
    change("c1", "update", "saving", { payload: { rule: { description: "New" } } }),
    change("c2", "turn-off", "waiting"),
  ]));
  const hook = await start();
  expect(hook.result.current.operationStateByRuleId.r1).toEqual({
    kind: "update", status: "saving", operationId: "c1", plan: { rule: { description: "New" }, enabled: false },
  });
  expect(hook.result.current.isSaving).toBe(true);
});

test("after a logout the page shows nothing of the line and stops asking", async () => {
  changesAPI.getAll.mockResolvedValue(line([change("c1", "update", "saving")]));
  const hook = await start();
  hook.rerender({ enabled: false });
  const before = changesAPI.getAll.mock.calls.length;
  await wait(60000);
  expect(hook.result.current.line.changes).toEqual([]);
  expect(changesAPI.getAll).toHaveBeenCalledTimes(before);
});
