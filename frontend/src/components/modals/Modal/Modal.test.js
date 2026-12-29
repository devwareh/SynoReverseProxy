import React, { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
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

  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(screen.queryByText("outer text")).not.toBeInTheDocument();
  expect(isAnyModalOpen()).toBe(false);
});

test("Tab stays inside the window, and closing it returns to the button that opened it", () => {
  const Page = () => {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        <Modal isOpen={open} onClose={() => setOpen(false)} title="Window" footer={<button>Last</button>}>
          <p>text</p>
        </Modal>
      </>
    );
  };
  render(<Page />);
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);

  const last = screen.getByRole("button", { name: "Last" });
  last.focus();
  fireEvent.keyDown(last, { key: "Tab" });
  expect(screen.getByRole("button", { name: "Close modal" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "Close modal" }), { key: "Tab", shiftKey: true });
  expect(last).toHaveFocus();

  fireEvent.keyDown(last, { key: "Escape" });
  expect(opener).toHaveFocus();
});
