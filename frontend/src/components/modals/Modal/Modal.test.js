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
