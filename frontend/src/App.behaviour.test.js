import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { AuthProvider } from "./contexts/AuthContext";
import { aclAPI, authAPI, changesAPI, rulesAPI } from "./utils/api";
import fakeLine from "./testing/fakeLine";

jest.mock("./utils/api", () => {
  const methods = (...names) => Object.fromEntries(names.map((name) => [name, jest.fn()]));
  return {
    API_BASE: "",
    rulesAPI: methods("getAll", "getById", "export", "import", "validate"),
    aclAPI: methods("getAll"),
    changesAPI: methods("getAll", "add", "retry", "remove", "resume"),
    authAPI: methods("checkSetup", "completeSetup", "firstLogin", "login", "logout", "checkAuth", "changePassword"),
  };
});

const RULES = [
  {
    UUID: "r-http",
    description: "Plain site",
    frontend: { fqdn: "plain.example.com", port: 80, protocol: 0, https: { hsts: false } },
    backend: { fqdn: "localhost", port: 8080, protocol: 0 },
    customize_headers: [],
    proxy_http_version: 0,
  },
  {
    UUID: "r-nas",
    description: "Photos",
    frontend: { fqdn: "photos.example.com", port: 5001, protocol: 1, https: { hsts: false } },
    backend: { fqdn: "localhost", port: 2283, protocol: 0 },
    customize_headers: [],
    proxy_http_version: 1,
  },
];
const sessionExpired = {
  response: {
    status: 401,
    data: { detail: { error: "authentication_required", message: "Please log in to access this resource." } },
  },
};

// The line of changes. A test says when the NAS starts and finishes one.
let nas;
const added = () => changesAPI.add.mock.calls.map(([change]) => change);

const setUp = ({ loggedIn = true, setupRequired = () => false } = {}) => {
  authAPI.checkSetup.mockImplementation(async () => (
    { data: { setup_required: setupRequired(), needs_username: true, needs_password: true } }
  ));
  if (loggedIn) authAPI.checkAuth.mockResolvedValue({ data: { success: true, username: "pat" } });
  else authAPI.checkAuth.mockRejectedValue({ response: { status: 401 } });
  authAPI.logout.mockResolvedValue({ data: { success: true } });
  aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [] } } });
  rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: RULES } } });
  rulesAPI.getById.mockImplementation(async (id) => ({
    data: { data: { entry: RULES.find((r) => r.UUID === id) } },
  }));
  rulesAPI.validate.mockResolvedValue({ data: { valid: true, errors: [], conflicts: [] } });
  nas = fakeLine(changesAPI);
  return render(<AuthProvider><App /></AuthProvider>);
};

const card = (name) => screen.getByRole("row", { name });
const group = (name) => within(screen.getByRole("group", { name }));
const typeInto = (element, value) => fireEvent.change(element, { target: { value } });
const question = () => screen.findByRole("alertdialog");
const answer = async (name) => fireEvent.click(within(await question()).getByRole("button", { name }));
const fromMenu = (name) => {
  fireEvent.click(screen.getByRole("button", { name: /open menu/i }));
  fireEvent.click(screen.getByRole("button", { name }));
};
const openPhotos = async () => {
  await screen.findByText("Photos");
  fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
};
const pressEscape = () => fireEvent.keyDown(document.body, { key: "Escape" });

beforeEach(() => {
  jest.resetAllMocks();
  window.scrollTo = jest.fn();
  window.localStorage.clear();
});

describe("logging in", () => {
  test("the rules load right after the login, and not before", async () => {
    setUp({ loggedIn: false });
    typeInto(await screen.findByLabelText("Username"), "pat");
    typeInto(screen.getByLabelText("Password"), "correct horse");
    expect(rulesAPI.getAll).not.toHaveBeenCalled();

    authAPI.login.mockResolvedValue({ data: { success: true, username: "pat" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByText("Plain site")).toBeInTheDocument();
  });

  test("warns when the login is still admin / admin", async () => {
    setUp({ loggedIn: false });
    typeInto(await screen.findByLabelText("Username"), "admin");
    typeInto(screen.getByLabelText("Password"), "admin");
    authAPI.login.mockResolvedValue({ data: { success: true, username: "admin", default_login: true } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByText(/anyone can guess/i)).toBeInTheDocument();
  });

  test("the admin / admin warning ends with the logout", async () => {
    setUp({ loggedIn: false });
    typeInto(await screen.findByLabelText("Username"), "admin");
    typeInto(screen.getByLabelText("Password"), "admin");
    authAPI.login.mockResolvedValue({ data: { success: true, username: "admin", default_login: true } });
    authAPI.checkAuth.mockResolvedValue({ data: { success: true, username: "admin" } });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByText(/anyone can guess/)).toBeInTheDocument();
    act(() => { window.dispatchEvent(new CustomEvent("auth:logout")); });
    authAPI.login.mockResolvedValue({ data: { success: true, username: "admin", default_login: false } });
    typeInto(await screen.findByLabelText("Username"), "admin");
    typeInto(screen.getByLabelText("Password"), "a new password");
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    await screen.findByText("Photos");
    expect(screen.queryByText(/anyone can guess/)).not.toBeInTheDocument();
  });

  test("setup that was finished in another tab leads to the login page", async () => {
    let required = true;
    setUp({ loggedIn: false, setupRequired: () => required });
    authAPI.completeSetup.mockRejectedValue({
      response: { status: 400, data: { detail: { error: "Setup not required", message: "Admin account already exists." } } },
    });
    typeInto(await screen.findByLabelText(/Username/), "pat");
    typeInto(screen.getByLabelText(/^Password/), "long enough");
    typeInto(screen.getByLabelText(/Confirm/), "long enough");
    required = false;
    fireEvent.submit(screen.getByLabelText(/Confirm/));
    expect(await screen.findByRole("button", { name: /log in/i })).toBeInTheDocument();
  });

  test("a failed login doesn't write the password to the console", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    setUp({ loggedIn: false });
    typeInto(await screen.findByLabelText("Username"), "pat");
    typeInto(screen.getByLabelText("Password"), "s3cret-value");
    authAPI.login.mockRejectedValue({
      message: "Request failed",
      config: { data: '{"password":"s3cret-value"}' },
      response: { status: 401, data: { detail: { message: "Username or password is incorrect." } } },
    });
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByText("Username or password is incorrect.")).toBeInTheDocument();
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("s3cret-value");
    consoleError.mockRestore();
  });
});

describe("the rule form", () => {
  test("a copy of an HTTP rule stays HTTP", async () => {
    setUp();
    await screen.findByText("Plain site");
    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Duplicate rule" }));
    await screen.findByRole("group", { name: "Frontend" });
    expect(group("Frontend").getByLabelText("Protocol")).toHaveValue("0");
    expect(screen.getByLabelText("HTTP version")).toHaveValue("0");
    fireEvent.click(screen.getByRole("button", { name: "Create rule" }));
    await waitFor(() => expect(added()).toHaveLength(1));
    expect(added()[0].rule).toMatchObject({ frontend_protocol: 0, proxy_http_version: 0 });
  });

  test("a double click saves only once", async () => {
    setUp();
    await screen.findByText("Plain site");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Duplicate rule" }));
    const save = await screen.findByRole("button", { name: "Create rule" });
    fireEvent.submit(save);
    fireEvent.submit(save);
    await waitFor(() => expect(save).not.toBeInTheDocument());
    expect(added()).toHaveLength(1);
  });

  describe("while the NAS is still checking the rule", () => {
    const submitAndWait = async () => {
      setUp();
      await screen.findByText("Plain site");
      let finish;
      rulesAPI.validate.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      fireEvent.click(within(card("Photos")).getByRole("button", { name: "Duplicate rule" }));
      fireEvent.submit(await screen.findByRole("button", { name: "Create rule" }));
      await waitFor(() => expect(rulesAPI.validate).toHaveBeenCalled());
      return () => act(async () => finish({ data: { valid: true, errors: [], conflicts: [] } }));
    };

    test("Cancel means cancel", async () => {
      const finish = await submitAndWait();
      screen.getAllByRole("button", { name: "Cancel" }).forEach((button) => fireEvent.click(button));
      await finish();
      expect(added().filter(({ kind }) => kind === "create")).toEqual([]);
    });

    test("another rule that was opened stays open", async () => {
      const finish = await submitAndWait();
      fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Edit rule" }));
      const box = await screen.findByDisplayValue("Plain site");
      typeInto(box, "Half typed");
      await finish();
      expect(screen.getByDisplayValue("Half typed")).toBeInTheDocument();
      expect(added().filter(({ kind }) => kind === "create")).toEqual([]);
    });

    test("another form can be saved without waiting for the first check", async () => {
      const finish = await submitAndWait();
      rulesAPI.validate.mockResolvedValue({ data: { valid: true, errors: [], conflicts: [] } });
      fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Edit rule" }));
      fireEvent.submit(await screen.findByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(added()).toHaveLength(1));
      await finish();
      expect(added().filter(({ kind }) => kind === "create")).toEqual([]);
    });
  });

  test("a rule that is off is saved with the profile it has while it is on", async () => {
    setUp();
    rulesAPI.getById.mockResolvedValue({ data: { data: { entry: {
      ...RULES[1], enabled: false, acl_when_on: "family", frontend: { ...RULES[1].frontend, acl: "off-profile" },
    } } } });
    await screen.findByText("Photos");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
    fireEvent.submit(await screen.findByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(added()).toHaveLength(1));
    expect(added()[0].rule.acl).toBe("family");
  });

  test("a half-filled form survives a login that ran out, but not another user", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.keyDown(document.body, { key: "n" });
    typeInto(await screen.findByLabelText("Name"), "Half typed");

    const loginAs = async (username) => {
      act(() => { window.dispatchEvent(new CustomEvent("auth:logout")); });
      typeInto(await screen.findByLabelText("Username"), username);
      expect(screen.getByText(/your session ended/i)).toBeInTheDocument();
      typeInto(screen.getByLabelText("Password"), "correct horse");
      authAPI.checkAuth.mockResolvedValue({ data: { success: true, username } });
      authAPI.login.mockResolvedValue({ data: { success: true, username } });
      fireEvent.click(screen.getByRole("button", { name: /log in/i }));
      await screen.findByText("Photos");
    };
    await loginAs("pat");
    expect(await screen.findByDisplayValue("Half typed")).toBeInTheDocument();
    await loginAs("chris");
    await waitFor(() => expect(screen.queryByDisplayValue("Half typed")).not.toBeInTheDocument());
  });

  const typeHeaders = async (json) => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Duplicate rule" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit as JSON" }));
    typeInto(screen.getByLabelText("Custom headers as JSON"), json);
    fireEvent.click(screen.getByRole("button", { name: "Edit as list" }));
    fireEvent.submit(screen.getByRole("button", { name: "Create rule" }));
  };

  test("a header with a number for a name is refused with the reason", async () => {
    await typeHeaders('[{"name": 5, "value": "x"}]');
    expect(screen.getByLabelText("Custom headers as JSON")).toHaveAccessibleDescription(/Header 1 needs a "name"/);
    expect(rulesAPI.validate).not.toHaveBeenCalled();
  });

  test.each(["[null]", "[1]", '{"a": 1}', "[{"])("header text that can't be used stays, with the reason: %s", async (json) => {
    await typeHeaders(json);
    const box = screen.getByLabelText("Custom headers as JSON");
    expect(box).toHaveValue(json);
    expect(box).toHaveAccessibleDescription(/list of objects|isn't valid JSON/);
    expect(rulesAPI.validate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Undo my changes" }));
    fireEvent.submit(screen.getByRole("button", { name: "Create rule" }));
    await waitFor(() => expect(rulesAPI.validate).toHaveBeenCalled());
  });

  test("Escape in the search box keeps the form", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.keyDown(document.body, { key: "n" });
    await screen.findByRole("button", { name: "Create rule" });
    fireEvent.keyDown(screen.getByPlaceholderText(/search/i), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Create rule" })).toBeInTheDocument();
  });

  test("a refused rule says so beside the field, and nothing entered is lost", async () => {
    setUp();
    await screen.findByText("Photos");
    rulesAPI.validate.mockResolvedValue({
      data: {
        valid: false,
        errors: ["Backend port must be between 1 and 65535", "The NAS is busy."],
        conflicts: [{ description: "Photos", frontend: "photos.example.com:5001" }],
      },
    });
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Duplicate rule" }));
    fireEvent.submit(await screen.findByRole("button", { name: "Create rule" }));
    const host = group("Frontend").getByLabelText("Host");
    await waitFor(() => expect(host).toHaveAccessibleDescription('"Photos" already uses this host and port.'));
    expect(host).toHaveFocus();
    expect(group("Backend").getByLabelText("Port")).toHaveAccessibleDescription("The port must be between 1 and 65535.");
    expect(screen.getByText("The NAS is busy.")).toBeInTheDocument();
  });

  test("a rule that the NAS refuses later can be corrected", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    typeInto(await screen.findByLabelText("Name"), "Wiki");
    typeInto(group("Frontend").getByLabelText("Host"), "wiki.example.com");
    typeInto(group("Backend").getByLabelText("Host"), "http://10.0.0.5:3000/start");
    fireEvent.submit(screen.getByRole("button", { name: "Create rule" }));
    await screen.findByText("Waiting for your NAS");
    await nas.fail("Wiki", "Name is taken.");
    fireEvent.click(await screen.findByRole("button", { name: "Open the form again: Wiki" }));
    expect(await screen.findByLabelText("Name")).toHaveValue("Wiki");
    // The pasted address was taken apart
    expect(group("Backend").getByLabelText("Host")).toHaveValue("10.0.0.5");
    expect(group("Backend").getByLabelText("Port")).toHaveValue(3000);
    expect(screen.getByText("Name is taken.")).toBeInTheDocument();
  });

  test("Edit on another rule asks before it replaces unsaved work", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
    expect(await screen.findByRole("heading", { name: "Edit Photos" })).toBeInTheDocument();
    expect(card("Photos")).toHaveAttribute("aria-current", "true");
    typeInto(screen.getByLabelText("Name"), "Pictures");
    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Edit rule" }));
    await answer("Keep editing");
    expect(screen.getByLabelText("Name")).toHaveValue("Pictures");
    // Typed back to what it was: nothing to lose, so no question
    typeInto(screen.getByLabelText("Name"), "Photos");
    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Edit rule" }));
    expect(await screen.findByRole("heading", { name: "Edit Plain site" })).toBeInTheDocument();
  });

  test("the usual port follows the protocol, and a port can be emptied", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    await screen.findByLabelText("Name");
    const port = group("Frontend").getByLabelText("Port");
    typeInto(group("Frontend").getByLabelText("Protocol"), "0");
    expect(port).toHaveValue(80);
    expect(screen.getByRole("checkbox", { name: /HSTS/ })).toBeDisabled();
    typeInto(port, "");
    expect(port).toHaveValue(null);
  });

  test("going back in the browser asks before it closes a form with changes", async () => {
    setUp();
    await openPhotos();
    typeInto(await screen.findByDisplayValue("Photos"), "Holiday photos");
    act(() => window.history.back());
    await answer("Keep editing");
    expect(screen.getByDisplayValue("Holiday photos")).toBeInTheDocument();
    act(() => window.history.back());
    await answer("Discard changes");
    await waitFor(() => expect(screen.queryByDisplayValue("Holiday photos")).not.toBeInTheDocument());
  });

  test("going back closes the window in front, and Save works again after it", async () => {
    setUp();
    const own = { ...RULES[1], frontend: { ...RULES[1].frontend, fqdn: "localhost" } };
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [own] } } });
    rulesAPI.getById.mockResolvedValue({ data: { data: { entry: own } } });
    await openPhotos();
    typeInto(await screen.findByDisplayValue("2283"), "9999");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await question();
    act(() => window.history.back());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());
    expect(screen.getByDisplayValue("9999")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).not.toHaveAttribute("aria-disabled"));
  });

  test("Save works again after the session ended during the question about the own address", async () => {
    setUp();
    const own = { ...RULES[1], frontend: { ...RULES[1].frontend, fqdn: "localhost" } };
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [own] } } });
    rulesAPI.getById.mockResolvedValue({ data: { data: { entry: own } } });
    await openPhotos();
    typeInto(await screen.findByDisplayValue("2283"), "9999");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await question();
    act(() => { window.dispatchEvent(new CustomEvent("auth:logout")); });

    authAPI.login.mockResolvedValue({ data: { success: true, username: "pat" } });
    typeInto(await screen.findByLabelText("Username"), "pat");
    typeInto(screen.getByLabelText("Password"), "correct horse");
    fireEvent.click(screen.getByRole("button", { name: /log in/i }));
    expect(await screen.findByDisplayValue("9999")).toBeInTheDocument();
    expect(added()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await question()).toBeInTheDocument();
  });

  test("a slow Edit doesn't open behind a question that came later", async () => {
    setUp();
    let finish;
    rulesAPI.getById.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await openPhotos();
    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Delete rule" }));
    await question();
    await act(async () => finish({ data: { data: { entry: RULES[1] } } }));
    expect(screen.queryByRole("heading", { name: "Edit Photos" })).not.toBeInTheDocument();
  });

  test("the focus follows from one form to the next, and back to the row at the end", async () => {
    setUp();
    await openPhotos();
    await screen.findByRole("heading", { name: "Edit Photos" });
    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Edit rule" }));
    await screen.findByRole("heading", { name: "Edit Plain site" });
    expect(screen.getByLabelText("Name")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(within(card("Plain site")).getByRole("button", { name: "Edit rule" })).toHaveFocus());
  });

  test("the form says what the chosen access profile allows", async () => {
    setUp();
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [
      { UUID: "p1", name: "Home", rules: [{ access: true, address: "10.0.0.0/8" }, { access: false, address: "" }] },
    ] } } });
    await openPhotos();
    await screen.findByRole("option", { name: "Home" });
    typeInto(screen.getByLabelText("Access profile"), "p1");
    expect(screen.getByText("Only 10.0.0.0/8 can open it.")).toBeInTheDocument();
  });

  test("closing the page asks only when something would be lost", async () => {
    setUp();
    const closePage = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    await openPhotos();
    await screen.findByDisplayValue("Photos");
    expect(closePage()).toBe(false);
    typeInto(screen.getByDisplayValue("Photos"), "Holiday photos");
    expect(closePage()).toBe(true);
  });

  test("a rule that is still loading doesn't replace a new form", async () => {
    setUp();
    let finish;
    rulesAPI.getById.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await openPhotos();
    expect(await within(card("Photos")).findByText(/Opening/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    await screen.findByRole("button", { name: "Create rule" });
    await act(async () => finish({ data: { data: { entry: RULES[1] } } }));
    expect(screen.getByRole("button", { name: "Create rule" })).toBeInTheDocument();
  });

  test("warns before a change that can cut off the address of this page", async () => {
    setUp();
    const own = { ...RULES[1], frontend: { ...RULES[1].frontend, fqdn: "localhost" } };
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [own] } } });
    rulesAPI.getById.mockResolvedValue({ data: { data: { entry: own } } });
    await openPhotos();
    typeInto(await screen.findByDisplayValue("2283"), "9999");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await question()).toHaveAccessibleDescription(/using this address right now/);
    await answer("Keep editing");
    expect(added()).toEqual([]);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).not.toHaveAttribute("aria-disabled"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await answer("Save changes");
    await waitFor(() => expect(added()).toHaveLength(1));
  });

  test("a mistake in the header text opens its section and says so", async () => {
    await typeHeaders("[{");
    fireEvent.click(screen.getByText("Custom headers"));
    fireEvent.submit(screen.getByRole("button", { name: "Create rule" }));
    expect(screen.getByLabelText("Custom headers as JSON")).toBeVisible();
  });

  test("Escape closes the window in front, not the form behind it", async () => {
    setUp();
    await screen.findByText("Plain site");
    fireEvent.click(screen.getByRole("button", { name: "New rule" }));
    typeInto(await screen.findByLabelText("Name"), "Half typed");
    fromMenu("Change password");
    await screen.findByRole("dialog");

    pressEscape();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Name")).toHaveValue("Half typed");

    pressEscape();
    await answer("Discard changes");
    await waitFor(() => expect(screen.queryByLabelText("Name")).not.toBeInTheDocument());
  });

  test("the header text box shows the headers of the rule that is open", async () => {
    setUp();
    rulesAPI.getById.mockImplementation(async (id) => ({
      data: { data: { entry: { ...RULES[0], UUID: id, customize_headers: [{ name: "X-Rule", value: id }] } } },
    }));
    await screen.findByText("Plain site");
    const openJson = async (name, id) => {
      fireEvent.click(within(card(name)).getByRole("button", { name: "Edit rule" }));
      await screen.findByDisplayValue(id);
      fireEvent.click(screen.getByRole("button", { name: "Edit as JSON" }));
      return screen.getByLabelText("Custom headers as JSON");
    };
    expect((await openJson("Plain site", "r-http")).value).toContain("r-http");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
    await screen.findByDisplayValue("r-nas");
    fireEvent.click(screen.getByRole("button", { name: "Edit as JSON" }));
    const box = screen.getByLabelText("Custom headers as JSON");
    fireEvent.blur(box);
    expect(box.value).toContain("r-nas");
    expect(box.value).not.toContain("r-http");
  });
});

describe("the list", () => {
  test("the link opens the port the rule listens on", async () => {
    setUp();
    await screen.findByText("Photos");
    expect(within(card("Photos")).getByRole("link")).toHaveAttribute("href", "https://photos.example.com:5001");
    expect(within(card("Plain site")).getByRole("link")).toHaveAttribute("href", "http://plain.example.com");
  });

  test("an expired session shows a message instead of crashing", async () => {
    setUp();
    await screen.findByText("Photos");
    rulesAPI.getById.mockRejectedValue(sessionExpired);
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
    expect(await screen.findByText("Please log in to access this resource.")).toBeInTheDocument();
  });

  test("a failed load isn't shown as an empty list", async () => {
    setUp();
    rulesAPI.getAll.mockRejectedValue({
      response: { status: 502, data: { detail: { message: "The NAS didn't answer in time." } } },
    });
    expect(await screen.findByText("The NAS didn't answer in time.")).toBeInTheDocument();
    expect(screen.queryByText("No rules yet")).not.toBeInTheDocument();
  });

  test("select all works on the rules that the search shows", async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(within(card("Plain site")).getByRole("checkbox"));
    typeInto(screen.getByLabelText("Search rules"), "photos");
    await waitFor(() => expect(screen.queryByText("Plain site")).not.toBeInTheDocument());
    // One rule is selected and one is visible, but they aren't the same one
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete 2 rules" }));
    expect(await question()).toHaveTextContent("Your search is hiding 1 of them.");
  });

  test("turning a rule off asks first, turning it on doesn't", async () => {
    setUp();
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [RULES[0], { ...RULES[1], enabled: false }] } } });
    await screen.findByText("Photos");
    expect(within(card("Photos")).getByText("Off")).toBeInTheDocument();

    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Turn on rule" }));
    await waitFor(() => expect(added()).toContainEqual(expect.objectContaining({ kind: "turn-on", ids: ["r-nas"] })));

    fireEvent.click(within(card("Plain site")).getByRole("button", { name: "Turn off rule" }));
    expect(added()).toHaveLength(1);
    await answer("Turn off rule");
    await waitFor(() => expect(added()).toContainEqual(expect.objectContaining({ kind: "turn-off", ids: ["r-http"] })));
  });

  test("warns before the address of this page is turned off", async () => {
    setUp();
    rulesAPI.getAll.mockResolvedValue({
      data: { data: { entries: [{ ...RULES[1], frontend: { ...RULES[1].frontend, fqdn: "localhost" } }] } },
    });
    await screen.findByText("Photos");
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Turn off rule" }));
    expect(await question()).toHaveTextContent("You will lose access to this page.");
  });

  test("a rule opens without freezing the rest of the list", async () => {
    setUp();
    await screen.findByText("Photos");
    rulesAPI.getById.mockReturnValue(new Promise(() => {}));
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Edit rule" }));
    expect(within(card("Plain site")).getByRole("button", { name: "Edit rule" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "New rule" })).toBeEnabled();
  });

  test("a finished change is announced, and an empty list offers a start", async () => {
    setUp();
    await screen.findByText("Photos");
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [] } } });
    fireEvent.click(within(card("Photos")).getByRole("button", { name: "Delete rule" }));
    await answer("Delete rule");
    await screen.findByText("Waiting for your NAS");
    await nas.finish("Photos");
    expect(await screen.findByText("Deleted: Photos")).toHaveAttribute("role", "status");
    expect(await screen.findByText("No rules yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import rules" })).toBeInTheDocument();
  });

  test("a failed load is read out, and the search finds what the rows say", async () => {
    setUp();
    rulesAPI.getAll.mockRejectedValue({ code: "ERR_NETWORK", message: "Network Error" });
    await screen.findByRole("heading", { name: "Your rules couldn't be loaded" });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/couldn't be loaded.*server didn't answer/));
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: RULES } } });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Photos");
    typeInto(screen.getByPlaceholderText(/search/i), "not encrypted");
    expect(screen.getByText("Plain site")).toBeInTheDocument();
    expect(screen.queryByText("Photos")).not.toBeInTheDocument();
  });

  test("says so when the access profile of a rule is gone", async () => {
    setUp();
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [{ ...RULES[1], frontend: { ...RULES[1].frontend, acl: "gone" } }] } } });
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [{ UUID: "p1", name: "Home", rules: [] }] } } });
    expect(await screen.findByText("Access profile deleted")).toBeInTheDocument();
  });

  test("the focus stays on the page when the selection is cleared", async () => {
    setUp();
    fireEvent.click(await screen.findByLabelText("Select all"));
    const clear = screen.getByRole("button", { name: "Clear" });
    clear.focus();
    fireEvent.click(clear);
    expect(screen.getByRole("heading", { name: /rules/i })).toHaveFocus();
  });

  test("import can be started from the keyboard and names what failed", async () => {
    setUp();
    await screen.findByText("Photos");
    expect(screen.getByRole("button", { name: /import rules/i })).toBeInTheDocument();
    rulesAPI.import.mockResolvedValue({
      data: {
        success: true, total: 2, created: 0, queued: 1, skipped: 0, failed: 1,
        errors: [{ rule: "Wiki", error: "Backend port must be between 1 and 65535" }],
      },
    });
    const file = new File([], "rules.json", { type: "application/json" });
    file.text = async () => JSON.stringify([{ description: "a" }, { description: "Wiki" }]);
    fireEvent.change(screen.getByTestId("import-file"), { target: { files: [file] } });
    expect(await question()).toHaveTextContent("Wiki");
    expect(rulesAPI.import).not.toHaveBeenCalled();
    await answer("Import 2 rules");
    expect(await screen.findByText(/Wiki: Backend port must be between 1 and 65535/)).toBeInTheDocument();
  });
});

describe("rules as cards", () => {
  const ruleCard = (name) => screen.getByRole("listitem", { name });
  const press = (name, button) => fireEvent.click(within(ruleCard(name)).getByRole("button", { name: button }));
  const showCards = async () => {
    setUp();
    await screen.findByText("Photos");
    fireEvent.click(screen.getByRole("button", { name: "Show as cards" }));
  };

  test("the list comes first, and the browser remembers the choice", async () => {
    const { unmount } = setUp();
    await screen.findByText("Photos");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show as list" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Show as cards" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(ruleCard("Photos")).toHaveTextContent("Addressphotos.example.com:5001Goes to");
    unmount();
    setUp();
    await screen.findByText("Photos");
    expect(ruleCard("Photos")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show as list" }));
    expect(screen.getByRole("table")).toBeInTheDocument();
  });

  test("the choice works where the browser stores nothing", async () => {
    const blocked = jest.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    const blockedToo = jest.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    await showCards();
    expect(ruleCard("Photos")).toBeInTheDocument();
    blocked.mockRestore();
    blockedToo.mockRestore();
  });

  test("Edit opens the form beside the cards, and the focus comes back to the card", async () => {
    await showCards();
    press("Photos", "Edit rule");
    expect(await screen.findByRole("heading", { name: "Edit Photos" })).toBeInTheDocument();
    expect(ruleCard("Photos")).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(within(ruleCard("Photos")).getByRole("button", { name: "Edit rule" })).toHaveFocus());
  });

  test("the name opens the form too, and Duplicate opens a copy", async () => {
    await showCards();
    press("Photos", "Photos");
    expect(await screen.findByRole("heading", { name: "Edit Photos" })).toBeInTheDocument();
    press("Plain site", "Duplicate rule");
    expect(await screen.findByRole("heading", { name: "Copy of Plain site" })).toBeInTheDocument();
  });

  test("Turn off asks first and reports on the card", async () => {
    await showCards();
    press("Photos", "Turn off rule");
    await answer("Turn off rule");
    await waitFor(() => expect(added()).toContainEqual(expect.objectContaining({ kind: "turn-off", ids: ["r-nas"] })));
    expect(await within(ruleCard("Photos")).findByText("Waiting")).toBeInTheDocument();
    await nas.start("Photos");
    expect(within(ruleCard("Photos")).getByText("Turning off")).toBeInTheDocument();
    await nas.finish("Photos");
    expect(await within(ruleCard("Photos")).findByText("Turned off")).toBeInTheDocument();
  });

  test("a card of a rule that is off says so and turns it on", async () => {
    setUp();
    window.localStorage.setItem("rules-view", "cards");
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [{ ...RULES[1], enabled: false }] } } });
    await screen.findByText("Photos");
    fireEvent.click(screen.getByRole("button", { name: "Show as cards" }));
    expect(ruleCard("Photos")).toHaveTextContent("Off");
    press("Photos", "Turn on rule");
    await waitFor(() => expect(added()).toContainEqual(expect.objectContaining({ kind: "turn-on", ids: ["r-nas"] })));
  });

  test("Delete asks first, then deletes the rule of that card", async () => {
    await showCards();
    press("Photos", "Delete rule");
    await answer("Delete rule");
    await waitFor(() => expect(added()).toEqual([{ kind: "delete", ids: ["r-nas"], names: { "r-nas": "Photos" } }]));
  });

  test("after a delete the focus goes on with the card beside it", async () => {
    await showCards();
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [RULES[0]] } } });
    within(ruleCard("Photos")).getByRole("button", { name: "Delete rule" }).focus();
    press("Photos", "Delete rule");
    await answer("Delete rule");
    await within(ruleCard("Photos")).findByText("Waiting");
    // The question gave the focus back to the button that opened it
    await nas.finish("Photos");
    await waitFor(() => expect(screen.queryByRole("listitem", { name: "Photos" })).not.toBeInTheDocument());
    await waitFor(() => expect(within(ruleCard("Plain site")).getByRole("button", { name: "Plain site" })).toHaveFocus());
  });

  test("on a phone one button leads to the other view, and keeps the focus", async () => {
    window.matchMedia = (query) => ({ matches: query.includes("max-width: 699px"), addEventListener() {}, removeEventListener() {} });
    try {
      setUp();
      await screen.findByText("Photos");
      expect(screen.getAllByRole("button", { name: /^Show as/ })).toHaveLength(1);
      const button = screen.getByRole("button", { name: "Show as cards" });
      button.focus();
      fireEvent.click(button);
      expect(within(ruleCard("Photos")).getByRole("button", { name: "Delete rule" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Show as list" })).toHaveFocus();
    } finally {
      delete window.matchMedia;
    }
  });

  test("selecting, select all, sorting and searching work as in the list", async () => {
    await showCards();
    fireEvent.click(within(ruleCard("Photos")).getByRole("checkbox"));
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Select all"));
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    const names = () => screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(names()).toEqual(["Photos", "Plain site"]);
    fireEvent.click(screen.getByRole("button", { name: "Sort descending" }));
    expect(names()).toEqual(["Plain site", "Photos"]);
    typeInto(screen.getByPlaceholderText(/search/i), "plain");
    expect(names()).toEqual(["Plain site"]);
  });
});

describe("connecting to the NAS", () => {
  test("closing the OTP window leaves a way to open it again", async () => {
    setUp();
    rulesAPI.getAll.mockRejectedValue({
      response: {
        status: 401,
        data: { detail: { error: "authentication_required", message: "Log in to the NAS first.", requires_first_login: true } },
      },
    });
    authAPI.firstLogin.mockRejectedValue({
      response: { status: 400, data: { detail: { requires_otp: true, message: "Please provide an OTP code." } } },
    });
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByText("Log in to the NAS first.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /connect to nas/i }));
    expect(await screen.findByLabelText("6-digit code")).toBeInTheDocument();
  });
});

test("a NAS login that ended while the rules are on screen can be renewed", async () => {
  setUp();
  await screen.findByText("Photos");
  const nasExpired = { response: { status: 401, data: { detail: { error: "authentication_required", requires_first_login: true, message: "Log in to the NAS." } } } };
  authAPI.firstLogin.mockRejectedValue({ response: { status: 400, data: { detail: { requires_otp: true } } } });
  act(() => { window.dispatchEvent(new CustomEvent("nas:login-required")); });
  expect(await screen.findByRole("dialog")).toBeInTheDocument();
  // The rules stay, and the message above them has a way back
  rulesAPI.getAll.mockRejectedValue(nasExpired);
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Load the rules again" }));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
  expect(await screen.findByRole("button", { name: "Connect to NAS" })).toBeInTheDocument();
  expect(screen.getByText("Photos")).toBeInTheDocument();
});

describe("changing the password", () => {
  test("leads to the login page, because every session has ended", async () => {
    setUp();
    await screen.findByText("Photos");
    fromMenu("Change password");
    const dialog = await screen.findByRole("dialog");
    typeInto(within(dialog).getByLabelText("Current password"), "old-password");
    typeInto(within(dialog).getByLabelText("New password"), "new-password");
    typeInto(within(dialog).getByLabelText("Confirm new password"), "new-password");
    authAPI.changePassword.mockResolvedValue({ data: { success: true, message: "Password changed." } });
    fireEvent.submit(within(dialog).getByLabelText("New password"));
    expect(await screen.findByText("Password changed. Log in with the new one.")).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
  });
});

describe("the line of changes", () => {
  const photosRow = () => screen.getByRole("row", { name: "Photos" });
  const press = (card, name) => fireEvent.click(within(card).getByRole("button", { name }));

  test("a rule that waits can be changed again, and the form starts from the unsaved edit", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    press(photosRow(), "Edit rule");
    typeInto(await screen.findByDisplayValue("2283"), "9999");
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await within(photosRow()).findByText("Waiting")).toBeInTheDocument();
    // The form is closed, and nothing claims that it is saved
    expect(screen.queryByRole("heading", { name: "Edit Photos" })).not.toBeInTheDocument();
    expect(within(photosRow()).queryByText("Saved")).not.toBeInTheDocument();

    press(photosRow(), "Edit rule");
    expect(await screen.findByDisplayValue("9999")).toBeInTheDocument();
    expect(rulesAPI.getById).toHaveBeenCalledTimes(1);
  });

  test("a rule that was just saved opens with the new values, even while the next save runs", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    const saved = { ...RULES[1], backend: { ...RULES[1].backend, port: 9999 } };
    await nas.put({ kind: "update", ids: ["r-nas"], rule: { description: "Photos", backend_port: 9999 } });
    await nas.start("Photos");
    // DSM is busy with the next save, so the list isn't loaded again yet
    rulesAPI.getAll.mockReturnValue(new Promise(() => {}));
    rulesAPI.getById.mockResolvedValue({ data: { data: { entry: saved } } });
    await nas.put({ kind: "update", ids: ["r-http"], rule: { description: "Plain site" } });
    await nas.finish("Photos");
    await nas.start("Plain site");
    press(photosRow(), "Edit rule");
    expect(await screen.findByDisplayValue("9999")).toBeInTheDocument();
  });

  test("any other rule opens at once, because the NAS is busy", async () => {
    setUp();
    const notes = { ...RULES[1], UUID: "r-notes", description: "Notes" };
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [...RULES, notes] } } });
    await screen.findByRole("row", { name: "Notes" });
    await nas.put({ kind: "update", ids: ["r-nas"], rule: { description: "Photos" } });
    await nas.start("Photos");
    await nas.put({ kind: "update", ids: ["r-http"], rule: { description: "Plain site" } });
    rulesAPI.getAll.mockReturnValue(new Promise(() => {}));
    await nas.finish("Photos");
    await nas.start("Plain site");
    press(screen.getByRole("row", { name: "Notes" }), "Edit rule");
    expect(await screen.findByRole("heading", { name: "Edit Notes" })).toBeInTheDocument();
    expect(rulesAPI.getById).not.toHaveBeenCalled();
  });

  test("a failed save says so on the rule, and is only saved after another try worked", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    press(photosRow(), "Turn off rule");
    await answer("Turn off rule");
    await within(photosRow()).findByText("Waiting");
    await nas.start("Photos");
    await nas.fail("Photos", "Your NAS did not answer in time.");
    expect(within(photosRow()).getByText("Not turned off")).toBeInTheDocument();
    expect(screen.getByText("Your NAS did not answer in time.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Try again: Photos" }));
    expect(await within(photosRow()).findByText("Waiting")).toBeInTheDocument();
    await nas.finish("Photos");
    expect(within(photosRow()).getByText("Turned off")).toBeInTheDocument();
  });

  test("the list loads again after a save, also one from another page", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    await nas.put({ kind: "create", rule: { description: "Wiki" } });
    expect(await screen.findByText("Waiting for your NAS")).toBeInTheDocument();
    const wiki = { ...RULES[1], UUID: "r-wiki", description: "Wiki" };
    rulesAPI.getAll.mockResolvedValue({ data: { data: { entries: [...RULES, wiki] } } });
    await nas.finish("Wiki");
    expect(await screen.findByRole("row", { name: "Wiki" })).toBeInTheDocument();
    // In the corner, and for screen readers
    expect(screen.getAllByText("Created: Wiki")).toHaveLength(2);
  });

  test("deleting an access profile warns about a rule that only waits to use it", async () => {
    setUp();
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [
      { UUID: "p1", name: "Family", rules: [{ access: true, address: "10.0.0.0/8" }, { access: false, address: "" }] },
    ] } } });
    await screen.findByRole("row", { name: "Photos" });
    await nas.put({ kind: "update", ids: ["r-nas"], rule: { description: "Photos", acl: "p1" } });
    await nas.put({ kind: "create", rule: { description: "Wiki", acl: "p1" } });
    fromMenu("Access profiles");
    fireEvent.click(await screen.findByRole("button", { name: "Delete Family" }));
    expect(await question()).toHaveTextContent("Photos and Wiki will then be open to anyone who can reach your NAS.");
  });

  test("a reload shows the line as it stands", async () => {
    const { unmount } = setUp();
    await screen.findByRole("row", { name: "Photos" });
    press(photosRow(), "Turn off rule");
    await answer("Turn off rule");
    await within(photosRow()).findByText("Waiting");
    unmount();
    render(<AuthProvider><App /></AuthProvider>);
    expect(await within(await screen.findByRole("row", { name: "Photos" })).findByText("Waiting")).toBeInTheDocument();
  });

  test("a new rule that still waits can be opened and changed, or cancelled", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    await nas.put({ kind: "create", rule: { description: "Wiki", frontend_fqdn: "wiki.example.com" } });
    fireEvent.click(await screen.findByRole("button", { name: "1 waiting" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Wiki" }));
    expect(await screen.findByDisplayValue("wiki.example.com")).toBeInTheDocument();
    expect(changesAPI.remove).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Waiting for your NAS")).not.toBeInTheDocument();
  });

  test("a login that ended opens the login of the NAS, and keeps the line", async () => {
    setUp();
    await screen.findByRole("row", { name: "Photos" });
    await nas.put({ kind: "turn-off", ids: ["r-nas"], names: { "r-nas": "Photos" } });
    authAPI.firstLogin.mockRejectedValue({ response: { status: 401, data: { detail: { requires_otp: true } } } });
    await nas.set({ hold: { reason: "login", message: "Log in to go on." } });
    expect(await screen.findByRole("dialog")).toHaveTextContent(/code/i);
    expect(changesAPI.remove).not.toHaveBeenCalled();
  });
});
