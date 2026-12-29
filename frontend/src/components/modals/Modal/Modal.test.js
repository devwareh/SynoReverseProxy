import React, { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import Modal, { isAnyModalOpen } from "./Modal";

const Nested = () => {
  const [outer, setOuter] = useState(true);
  const [inner, setInner] = useState(true);
  return (
    <>
      <Modal isOpen={outer} onClose={() => setOuter(false)} title="Outer"><p>outer text</p></Modal>
      <Modal isOpen={inner} onClose={() => setInner(false)} title="Inner"><p>inner text</p></Modal>
    </>
  );
};

test("Escape closes nested windows one at a time, the front one first", () => {
  render(<Nested />);
  expect(isAnyModalOpen()).toBe(true);

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByText("inner text")).not.toBeInTheDocument();
  expect(screen.getByText("outer text")).toBeInTheDocument();
  expect(document.body).toHaveStyle({ overflow: "hidden" });

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByText("outer text")).not.toBeInTheDocument();
  expect(isAnyModalOpen()).toBe(false);
  expect(document.body).not.toHaveStyle({ overflow: "hidden" });
});

const WithField = () => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open && (
        <Modal isOpen onClose={() => setOpen(false)} title="Second factor" footer={<button>Send</button>}>
          <input aria-label="Code" />
        </Modal>
      )}
    </>
  );
};

test("focus starts in the first field, stays inside and goes back at the end", async () => {
  render(<WithField />);
  const opener = screen.getByText("Open");
  opener.focus();
  fireEvent.click(opener);
  const field = screen.getByLabelText("Code");
  await waitFor(() => expect(field).toHaveFocus());

  const send = screen.getByText("Send");
  const close = screen.getByLabelText("Close modal");
  send.focus();
  fireEvent.keyDown(send, { key: "Tab" });
  expect(close).toHaveFocus();
  fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
  expect(send).toHaveFocus();

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(opener).toHaveFocus();
  // The page behind it scrolls again
  expect(document.body.style.overflow).toBe("");
});
