import { act, renderHook, waitFor } from "@testing-library/react";
import useRules from "./useRules";
import { changesAPI, rulesAPI } from "../utils/api";

jest.mock("../utils/api", () => ({
  rulesAPI: {
    getAll: jest.fn(),
    getById: jest.fn(),
    export: jest.fn(),
    import: jest.fn(),
    validate: jest.fn(),
  },
  changesAPI: { getAll: jest.fn(), add: jest.fn() },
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
  changesAPI.getAll.mockResolvedValue({ data: { changes: [], hold: null, estimate: null, revision: "1" } });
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
      const first = result.current.fetchRules();
      const second = result.current.fetchRules();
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
