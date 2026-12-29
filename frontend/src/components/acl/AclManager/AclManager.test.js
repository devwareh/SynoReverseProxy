import React from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import AclManager from "./AclManager";

// Mock the API module
jest.mock("../../../utils/api", () => ({
  aclAPI: {
    getAll: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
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

function renderAclManager() {
  return render(<AclManager onClose={mockOnClose} />);
}

beforeEach(() => {
  jest.clearAllMocks();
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

  test("calls aclAPI.create with correct payload and refreshes list", async () => {
    aclAPI.create.mockResolvedValue({ data: { success: true } });
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /new profile/i }));
    await userEvent.type(screen.getByPlaceholderText(/home network only/i), "New Profile");
    await userEvent.type(screen.getByLabelText("Address 1"), "10.0.0.1");
    await userEvent.click(screen.getByRole("button", { name: /create profile/i }));
    await waitFor(() => expect(aclAPI.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "New Profile" })
    ));
    expect(aclAPI.getAll).toHaveBeenCalledTimes(2); // initial + refresh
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

  test("calls aclAPI.update with correct uuid", async () => {
    aclAPI.update.mockResolvedValue({ data: { success: true } });
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /edit home network/i }));
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));
    await waitFor(() => expect(aclAPI.update).toHaveBeenCalledWith(
      "uuid-1",
      expect.objectContaining({ name: "Home Network" })
    ));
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
    expect(aclAPI.create).not.toHaveBeenCalled();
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

  test("confirming delete calls aclAPI.delete and refreshes list", async () => {
    aclAPI.delete.mockResolvedValue({ data: { success: true } });
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /delete home network/i }));
    const dialog = screen.getByTestId("confirm-dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /delete/i }));
    await waitFor(() => expect(aclAPI.delete).toHaveBeenCalledWith("uuid-1"));
    expect(aclAPI.getAll).toHaveBeenCalledTimes(2);
  });

  test("cancelling delete dialog does not call aclAPI.delete", async () => {
    renderAclManager();
    await screen.findByText("Home Network");
    await userEvent.click(screen.getByRole("button", { name: /delete home network/i }));
    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(aclAPI.delete).not.toHaveBeenCalled();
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
  aclAPI.update.mockResolvedValue({ data: { success: true } });
  renderAclManager();
  await userEvent.click(await screen.findByRole("button", { name: /edit home/i }));
  expect(screen.getByText(/Never applies: line 1 already allows it/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Move address 2 up" }));
  expect(screen.queryByText(/Never applies/)).not.toBeInTheDocument();
  expect(screen.getByText("Only 192.168.1.0/24 can open it, apart from 192.168.1.50.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(aclAPI.update).toHaveBeenCalled());
  expect(aclAPI.update.mock.calls[0][1].rules[0]).toEqual({ access: false, address: "192.168.1.50" });
});

test("asks before new lines can lock out the person who saves them", async () => {
  aclAPI.getAll.mockResolvedValue({ data: { data: { entries: SAMPLE_PROFILES } } });
  aclAPI.update.mockResolvedValue({ data: { success: true } });
  const own = { UUID: "r", description: "This app", frontend: { fqdn: "localhost", port: 443, protocol: 1, acl: "uuid-1" } };
  render(<AclManager onClose={mockOnClose} rules={[own]} />);
  await userEvent.click(await screen.findByRole("button", { name: /edit home network/i }));
  await userEvent.click(screen.getByRole("button", { name: /remove address 1/i }));
  await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
  const dialog = await screen.findByTestId("confirm-dialog");
  expect(dialog).toHaveTextContent(/using an address with this profile/);
  expect(aclAPI.update).not.toHaveBeenCalled();
  await userEvent.click(within(dialog).getByRole("button", { name: "Save changes" }));
  await waitFor(() => expect(aclAPI.update).toHaveBeenCalled());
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
