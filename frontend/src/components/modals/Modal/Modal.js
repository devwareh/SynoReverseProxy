import React, { useEffect, useRef } from "react";
import PropTypes from "prop-types";
import { FiX } from "react-icons/fi";
import Button from "../../common/Button/Button";
import "./Modal.css";

// Open modals, the topmost last. Escape closes one modal at a time.
const openModals = [];

/** True while any modal is open. Page-wide shortcuts should stay quiet then. */
export const isAnyModalOpen = () => openModals.length > 0;

const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';

const Modal = ({
  isOpen,
  onClose,
  title,
  ariaLabel,
  children,
  footer,
  size = "medium",
  className = "",
  closeOnOverlayClick = true,
  closeOnEscape = true,
}) => {
  const modalRef = useRef(null);

  // Kept apart from the listener below, whose dependencies change on most renders:
  // adding the modal again each time would change the order of the stack.
  const stackKeyRef = useRef({});
  useEffect(() => {
    if (!isOpen) return undefined;
    const key = stackKeyRef.current;
    openModals.push(key);
    return () => {
      openModals.splice(openModals.indexOf(key), 1);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen) {
      const previousFocus = document.activeElement;

      // Start in the first field, or on the first button if there is no field. The
      // close button comes last, so that Enter doesn't close what was just opened.
      const timer = setTimeout(() => {
        const modal = modalRef.current;
        if (!modal || modal.contains(document.activeElement)) return;
        const first = [".modal-body", ".modal-footer", ".modal-header"]
          .map((part) => modal.querySelector(part)?.querySelector(FOCUSABLE))
          .find(Boolean);
        first?.focus();
      }, 100);

      // Prevent body scroll
      document.body.style.overflow = "hidden";

      return () => {
        clearTimeout(timer);
        // Another modal may still be open underneath this one
        document.body.style.overflow = openModals.length > 0 ? "hidden" : "";
        if (previousFocus?.isConnected) previousFocus.focus();
      };
    }
    return undefined;
  }, [isOpen]);

  // Tab stays inside the modal: past the last control comes the first one.
  const handleTab = (e) => {
    if (e.key !== "Tab" || openModals[openModals.length - 1] !== stackKeyRef.current) return;
    const controls = modalRef.current.querySelectorAll(FOCUSABLE);
    if (controls.length === 0) return;
    const edge = e.shiftKey ? controls[0] : controls[controls.length - 1];
    if (document.activeElement === edge || !modalRef.current.contains(document.activeElement)) {
      e.preventDefault();
      controls[e.shiftKey ? controls.length - 1 : 0].focus();
    }
  };

  useEffect(() => {
    if (!closeOnEscape || !isOpen) return undefined;

    const handleEscape = (e) => {
      if (e.key !== "Escape") return;
      if (openModals[openModals.length - 1] !== stackKeyRef.current) return;
      // Closing can take effect before the other listeners run. They would then
      // see no modal and close what is behind it as well.
      e.stopImmediatePropagation();
      onClose();
    };

    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isOpen, closeOnEscape, onClose]);

  if (!isOpen) return null;

  const handleOverlayClick = (e) => {
    if (closeOnOverlayClick && e.target === e.currentTarget) {
      onClose();
    }
  };

  const sizeClass = `modal-${size}`;
  const classes = `modal-content ${sizeClass} ${className}`.trim();

  return (
    <div
      className="modal-overlay"
      onClick={handleOverlayClick}
      onKeyDown={handleTab}
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? "modal-title" : undefined}
      aria-label={title ? undefined : ariaLabel}
    >
      <div className={classes} ref={modalRef}>
        {title && (
          <div className="modal-header">
            <h2 id="modal-title">{title}</h2>
            <Button variant="icon" className="modal-close" onClick={onClose} ariaLabel="Close modal">
              <FiX aria-hidden="true" />
            </Button>
          </div>
        )}
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  );
};

Modal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  onClose: PropTypes.func.isRequired,
  title: PropTypes.node,
  ariaLabel: PropTypes.string,
  children: PropTypes.node.isRequired,
  footer: PropTypes.node,
  size: PropTypes.oneOf(["small", "medium", "large", "full"]),
  className: PropTypes.string,
  closeOnOverlayClick: PropTypes.bool,
  closeOnEscape: PropTypes.bool,
};

export default Modal;

