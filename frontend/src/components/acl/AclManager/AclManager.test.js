import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AclManager from "./AclManager";

// Mock the API module
jest.mock("../../../utils/api", () => ({
  aclAPI: {
    getAll: jest.fn(),
  },
}));

// Mock ConfirmDialog to avoid Modal portal complexity in tests
jest.mock("../../modals/ConfirmDialog/ConfirmDialog", () => {
  return function MockConfirmDialog({ isOpen, onConfirm, onClose, title, warning, message, confirmText }) {
    if (!isOpen) return null;
    return (
      <div data-testid="confirm-dialog">
        <span data-testid="confirm-title">{title}</span>
        <span data-testid="confirm-message">{warning} {message}</span>
        <button onClick={onConfirm}>{confirmText || "Confirm"}</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    );
  };
});

const { aclAPI } = require("../../../utils/api");

const SAMPLE_PROFILES = [
  {
    UUID: "uuid-1",
    name: "Home Network",
    rules: [
      { access: true, address: "192.168.1.0/24" },
      { access: false, address: "" },
    ],
  },
  {
    UUID: "uuid-2",
    name: "Office",
    rules: [],
  },
];

const mockOnClose = jest.fn();
const onChange = jest.fn();

function renderAclManager(props) {
  return render(<AclManager onClose={mockOnClose} onChange={onChange} {...props} />);
}

beforeEach(() => {
  jest.clearAllMocks();
  onChange.mockResolvedValue({ success: true });
});

describe("AclManager — loading and list states", () => {
  test("shows loading state while fetching", () => {
    aclAPI.getAll.mockReturnValue(new Promise(() => {})); // never resolves
    renderAclManager();
    expect(screen.getByText(/loading profiles/i)).toBeInTheDocument();
  });

  test("renders profile list after successful fetch", async () => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
    renderAclManager();
    expect(await screen.findByText("Home Network")).toBeInTheDocument();
    expect(screen.getByText("Office")).toBeInTheDocument();
  });

  test("renders empty state when no profiles exist", async () => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [] } } });
    renderAclManager();
    expect(await screen.findByText(/no access profiles yet/i)).toBeInTheDocument();
  });

  test("shows error banner when fetch fails", async () => {
    aclAPI.getAll.mockRejectedValue({ message: "Network error" });
    renderAclManager();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Network error");
  });
});

describe("AclManager — create flow", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test('"New Profile" button opens create form', async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    expect(screen.getByPlaceholderText(/home network only/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /create profile/i })).toBeInTheDocument();
  });

  test("shows validation error when saving with empty name", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    await userEvent.click(screen.getByRole("button", { name: /create profile/i }));
    expect(screen.getByText(/profile name is required/i)).toHaveAttribute("role", "alert");
    expect(screen.getByLabelText("Profile name")).toHaveAttribute("aria-invalid", "true");
  });

  test("a new profile goes into the line", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    await userEvent.type(screen.getByPlaceholderText(/home network only/i), "New Profile");
    await userEvent.type(screen.getByLabelText("Address 1"), "10.0.0.1");
    await userEvent.click(screen.getByRole("button", { name: /create profile/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({
      kind: "profile-create", ids: [], profile: expect.objectContaining({ name: "New Profile" }),
    }));
    // The save goes on in the line, so the list is back right away
    expect(await screen.findByText("Home Network")).toBeInTheDocument();
  });

  test("cancel button returns to profile list", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(screen.getByText("Home Network")).toBeInTheDocument();
  });
});

describe("AclManager — edit flow", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test("edit button opens form pre-filled with profile data", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /edit home network/i }));
    expect(screen.getByDisplayValue("Home Network")).toBeInTheDocument();
  });

  test("back button shows 'All profiles' label in edit mode", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /edit home network/i }));
    expect(screen.getByText("All profiles")).toBeInTheDocument();
  });

  test("an edit goes into the line", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /edit home network/i }));
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({
      kind: "profile-update", ids: ["uuid-1"], profile: expect.objectContaining({ name: "Home Network" }),
    }));
  });
});

describe("AclManager — validation", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test("shows validation error when saving with invalid IP address", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    await userEvent.type(screen.getByPlaceholderText(/home network only/i), "Test Profile");
    // Type an invalid IP into the address input
    const addressInput = screen.getByLabelText("Address 1");
    await userEvent.type(addressInput, "999.999.999.999");
    await userEvent.click(screen.getByRole("button", { name: /create profile/i }));
    const alert = screen.getAllByRole("alert");
    const errorAlert = alert.find((el) => el.textContent.includes("not a valid IP"));
    expect(errorAlert).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("AclManager — delete flow", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test("delete button opens ConfirmDialog (not window.confirm)", async () => {
    const windowConfirmSpy = jest.spyOn(window, "confirm");
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /delete home network/i }));
    expect(screen.getByTestId("confirm-dialog")).toBeInTheDocument();
    expect(windowConfirmSpy).not.toHaveBeenCalled();
    windowConfirmSpy.mockRestore();
  });

  test("a delete goes into the line", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /delete home network/i }));
    const dialog = screen.getByTestId("confirm-dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({
      kind: "profile-delete", ids: ["uuid-1"], names: { "uuid-1": "Home Network" },
    }));
  });

  test("cancelling the question deletes nothing", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /delete home network/i }));
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("AclManager — leaving the form", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test("Escape asks before it throws changes away, and then goes back to the list", async () => {
    renderAclManager();
    await userEvent.click(await screen.findByRole("button", { name: /edit home network/i }));
    expect(screen.getByLabelText("Profile name")).toHaveFocus();
    await userEvent.type(screen.getByLabelText("Profile name"), " 2");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("confirm-title")).toHaveTextContent("Discard changes?");
    await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(screen.getByText("Office")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /edit home network/i })).toHaveFocus();
    expect(mockOnClose).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(mockOnClose).toHaveBeenCalled();
  });
});

test("a line that never applies says why, and works after it is moved up", async () => {
  aclAPI.getAll.mockResolvedValue({ data: { data: { entries: [{ UUID: "u", name: "Home", rules: [
    { access: true, address: "192.168.1.0/24" },
    { access: false, address: "192.168.1.50" },
    { access: false, address: "" },
  ] }] } } });
  renderAclManager();
  await userEvent.click(await screen.findByRole("button", { name: /edit home/i }));
  expect(screen.getByText(/Never applies: line 1 already allows it/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Move address 2 up" }));
  expect(screen.queryByText(/Never applies/)).not.toBeInTheDocument();
  expect(screen.getByText("Only 192.168.1.0/24 can open it, apart from 192.168.1.50.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
  expect(onChange.mock.calls[0][0].profile.rules[0]).toEqual({ access: false, address: "192.168.1.50" });
});

test("asks before new lines can lock out the person who saves them", async () => {
  aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  const own = { UUID: "r", description: "This app", frontend: { fqdn: "localhost", port: 443, protocol: 1, acl: "uuid-1" } };
  render(<AclManager onClose={mockOnClose} onChange={onChange} rules={[own]} />);
  await userEvent.click(await screen.findByRole("button", { name: /edit home network/i }));
  await userEvent.click(screen.getByRole("button", { name: /remove address 1/i }));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  const dialog = await screen.findByTestId("confirm-dialog");
  expect(dialog).toHaveTextContent(/using an address with this profile/);
  expect(onChange).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
});

test("a failed load doesn't claim that there are no profiles, and can be tried again", async () => {
  aclAPI.getAll.mockRejectedValueOnce({ response: { data: { detail: "The NAS did not answer." } } });
  renderAclManager();
  expect(await screen.findByText("The NAS did not answer.")).toBeInTheDocument();
  expect(screen.queryByText(/No access profiles yet/)).not.toBeInTheDocument();
  aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Office")).toBeInTheDocument();
  expect(screen.queryByText("The NAS did not answer.")).not.toBeInTheDocument();
});

describe("AclManager — the line of changes", () => {
  beforeEach(() => {
    aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  });

  test("shows what waits, what is saved now and what is new", async () => {
    renderAclManager({ changes: [
      { id: "1", kind: "profile-update", label: "Home Network", ids: ["uuid-1"], status: "saving" },
      { id: "2", kind: "profile-delete", label: "Office", ids: ["uuid-2"], status: "waiting" },
      { id: "3", kind: "profile-create", label: "Guests", ids: [], status: "waiting" },
    ] });
    await screen.findByText("Guests");
    const rowOf = (name) => screen.getAllByRole("listitem").find((row) => row.textContent.includes(name));
    expect(within(rowOf("Home Network")).getByText("Saving")).toBeInTheDocument();
    expect(within(rowOf("Office")).getByText("Waiting")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /edit office/i })).toHaveAttribute("aria-disabled", "true");
    expect(within(rowOf("Guests")).getByText("Waiting")).toBeInTheDocument();
  });

  test("a change that can't get into the line stays in the form, with the reason", async () => {
    onChange.mockResolvedValue({ success: false, error: "The server did not answer." });
    renderAclManager();
    await userEvent.click(await screen.findByRole("button", { name: /edit home network/i }));
    await userEvent.type(screen.getByLabelText("Profile name"), " 2");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("The server did not answer.")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Home Network 2")).toBeInTheDocument();
  });

  test("a refused profile opens again with what was entered and the reason", async () => {
    renderAclManager({ draft: {
      uuid: null, name: "Guests", rules: [{ access: true, address: "10.1.0.0/16" }, { access: false, address: "" }],
      error: "Your NAS refused this profile.",
    } });
    expect(await screen.findByDisplayValue("Guests")).toBeInTheDocument();
    expect(screen.getByDisplayValue("10.1.0.0/16")).toBeInTheDocument();
    expect(screen.getByText("Your NAS refused this profile.")).toBeInTheDocument();
    // Nothing of it is saved, so leaving asks
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("confirm-title")).toHaveTextContent("Discard changes?");
  });
});
