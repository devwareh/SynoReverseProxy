import { act, renderHook, waitFor } from "@testing-library/react";
import useRules from "./useRules";
import { rulesAPI } from "../utils/api";

jest.mock("../utils/api", () => ({
  rulesAPI: {
    getAll: jest.fn(),
    getById: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    bulkDelete: jest.fn(),
    setEnabled: jest.fn(),
    export: jest.fn(),
    import: jest.fn(),
    validate: jest.fn(),
  },
}));

const list = (...entries) => ({ data: { data: { entries } } });
const rule = (id, fqdn, port = 443, extra = {}) => ({
  UUID: id,
  description: id,
  frontend: { fqdn, port, protocol: 1 },
  ...extra,
});
const timeoutError = () => Object.assign(new Error("timeout of 20000ms exceeded"), { code: "ECONNABORTED" });
const sessionExpired = () => ({
  response: {
    status: 401,
    data: { detail: { error: "authentication_required", message: "Please log in to access this resource." } },
  },
});
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

beforeEach(() => {
  jest.resetAllMocks();
  rulesAPI.getAll.mockResolvedValue(list());
});

describe("loading the rules", () => {
  test("waits for the login, loads once logged in and clears on logout", async () => {
    rulesAPI.getAll.mockResolvedValue(list(rule("r1", "a.example.com")));
    const { result, rerender } = renderHook((props) => useRules(props), { initialProps: { enabled: false } });
    expect(rulesAPI.getAll).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.rules).toHaveLength(1));

    rerender({ enabled: false });
    expect(result.current.rules).toEqual([]);
  });

  test("an older answer can't overwrite a newer list", async () => {
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.loading).toBe(false));

    const slow = deferred();
    const fast = deferred();
    rulesAPI.getAll.mockReturnValueOnce(slow.promise).mockReturnValueOnce(fast.promise);
    await act(async () => {
      const first = result.current.fetchRules({ silent: true });
      const second = result.current.fetchRules({ silent: true });
      fast.resolve(list(rule("kept", "a.example.com")));
      await second;
      slow.resolve(list(rule("kept", "a.example.com"), rule("deleted", "b.example.com")));
      await first;
    });
    expect(result.current.rules.map((r) => r.UUID)).toEqual(["kept"]);
  });
});

describe("errors are text, never objects", () => {
  test.each([
    ["getRuleById", "getById"],
    ["exportRules", "export"],
    ["importRules", "import"],
  ])("%s", async (hookMethod, apiMethod) => {
    rulesAPI[apiMethod].mockRejectedValue(sessionExpired());
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.loading).toBe(false));
    let outcome;
    await act(async () => { outcome = await result.current[hookMethod]("r1"); });
    expect(outcome).toEqual({ success: false, error: "Please log in to access this resource." });
  });

  test("validateRule", async () => {
    rulesAPI.validate.mockRejectedValue({
      response: { data: { detail: [{ loc: ["body", "frontend_port"], msg: "Input should be a valid integer" }] } },
    });
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.loading).toBe(false));
    const outcome = await result.current.validateRule({});
    expect(outcome.errors).toEqual(["Input should be a valid integer"]);
  });
});

test("a look in the background that fails leaves the list alone", async () => {
  rulesAPI.getAll.mockResolvedValue(list(rule("r1", "a.example.com", 443)));
  const { result } = renderHook(() => useRules());
  await waitFor(() => expect(result.current.rules).toHaveLength(1));
  rulesAPI.getAll.mockRejectedValue(timeoutError());
  await act(async () => { await result.current.fetchRules({ quiet: true }); });
  expect(result.current).toMatchObject({ error: null, loadFailed: false, loading: false });
  expect(result.current.rules).toHaveLength(1);
});

describe("checking a create that timed out", () => {
  const payload = {
    description: "new",
    frontend_fqdn: "a.example.com",
    frontend_port: 8443,
    frontend_protocol: 1,
    acl: null,
  };

  test("a rule on the same hostname but another port isn't mistaken for it", async () => {
    const other = rule("other", "a.example.com", 443);
    const created = rule("new", "a.example.com", 8443);
    rulesAPI.getAll.mockResolvedValue(list(other));
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.rules).toHaveLength(1));

    rulesAPI.create.mockImplementation(async () => {
      rulesAPI.getAll.mockResolvedValue(list(other, created));
      throw timeoutError();
    });
    let outcome;
    await act(async () => { outcome = await result.current.createRule(payload); });
    // `created` has no acl key, as the NAS leaves it out for "none"
    expect(outcome.success).toBe(true);
    expect(result.current.operations[0].targetRuleId).toBe("new");
  });
});

describe("operations panel", () => {
  test("auto-clear works again after the panel disappeared while paused", async () => {
    jest.useFakeTimers();
    try {
      rulesAPI.delete.mockResolvedValue({ data: { success: true } });
      const { result } = renderHook(() => useRules());
      await act(async () => { await result.current.deleteRule("r1"); });
      act(() => result.current.setAutoClearPaused(true));
      act(() => result.current.dismissOperation(result.current.operations[0].id));

      await act(async () => { await result.current.deleteRule("r2"); });
      expect(result.current.operations).toHaveLength(1);
      act(() => jest.advanceTimersByTime(13000));
      expect(result.current.operations).toHaveLength(0);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe("turning rules on and off", () => {
  test("sends the ids and refreshes the list", async () => {
    rulesAPI.setEnabled.mockResolvedValue({ data: { success: true } });
    rulesAPI.getAll.mockResolvedValue(list(rule("r1", "a.example.com", 443, { enabled: false })));
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.rules).toHaveLength(1));
    await act(async () => { await result.current.setRulesEnabled(["r1"], false, { targetLabel: "Plex" }); });
    expect(rulesAPI.setEnabled).toHaveBeenCalledWith(["r1"], false);
    expect(result.current.operations[0]).toMatchObject({
      kind: "turn-off", status: "succeeded", targetLabel: "Plex", targetRuleId: "r1",
    });
  });

  test("a failure keeps its message and can be tried again", async () => {
    rulesAPI.setEnabled.mockRejectedValueOnce({
      response: { status: 409, data: { detail: { message: "Pick a profile first." } } },
    });
    const { result } = renderHook(() => useRules());
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(async () => { await result.current.setRulesEnabled(["r1"], true); });
    expect(result.current.error).toBe("Pick a profile first.");
    expect(result.current.operations[0].status).toBe("failed");

    rulesAPI.setEnabled.mockResolvedValueOnce({ data: { success: true } });
    await act(async () => { await result.current.retryOperation(result.current.operations[0].id); });
    expect(rulesAPI.setEnabled).toHaveBeenLastCalledWith(["r1"], true);
    expect(result.current.operations[0].status).toBe("succeeded");
  });
});
