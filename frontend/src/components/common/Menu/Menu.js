import React, { useEffect, useId, useRef, useState } from "react";
import PropTypes from "prop-types";
import Button from "../Button/Button";
import "./Menu.css";

/**
 * A button that opens a short list of actions under it.
 * Escape, a choice, or a click elsewhere closes the list.
 */
const Menu = ({ label, ariaLabel, icon, variant = "quiet", items, buttonProps = {} }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const listId = useId();

  useEffect(() => {
    if (!open) return undefined;

    rootRef.current?.querySelector(".menu-list button:not(:disabled)")?.focus();

    const handleOutside = (e) => {
      if (!rootRef.current?.contains(e.target)) setOpen(false);
    };
    const handleEscape = (e) => {
      if (e.key !== "Escape") return;
      // Only the list closes, not a form that is open behind it
      e.stopPropagation();
      setOpen(false);
      rootRef.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("focusin", handleOutside);
    // Capture: runs ahead of the page-wide shortcuts
    window.addEventListener("keydown", handleEscape, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("focusin", handleOutside);
      window.removeEventListener("keydown", handleEscape, true);
    };
  }, [open]);

  const choose = (item) => {
    setOpen(false);
    // A window that the action opens gives the focus back to this button
    rootRef.current?.querySelector("button")?.focus();
    item.onSelect();
  };

  return (
    <div className="menu" ref={rootRef}>
      <Button
        variant={variant}
        onClick={() => setOpen((value) => !value)}
        ariaLabel={ariaLabel}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        icon={label ? icon : undefined}
        iconPosition="right"
        {...buttonProps}
      >
        {label || icon}
      </Button>
      {open && (
        <ul className="menu-list" id={listId}>
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                className={item.danger ? "menu-item menu-item-danger" : "menu-item"}
                aria-describedby={item.describedBy}
                onClick={() => choose(item)}
              >
                {item.icon}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

Menu.propTypes = {
  label: PropTypes.string,
  ariaLabel: PropTypes.string,
  icon: PropTypes.node,
  variant: PropTypes.string,
  items: PropTypes.arrayOf(
    PropTypes.shape({
      label: PropTypes.string.isRequired,
      onSelect: PropTypes.func.isRequired,
      icon: PropTypes.node,
      danger: PropTypes.bool,
      describedBy: PropTypes.string,
    })
  ).isRequired,
  buttonProps: PropTypes.object,
};

export default Menu;
