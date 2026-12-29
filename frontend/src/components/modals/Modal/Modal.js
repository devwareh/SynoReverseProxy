import React, { useEffect, useId, useRef } from "react";
import PropTypes from "prop-types";
import { FiX } from "react-icons/fi";
import Button from "../../common/Button/Button";
import "./Modal.css";

// Open modals, the topmost last. Escape closes one modal at a time.
const openModals = [];

/** True while any modal is open. Page-wide shortcuts should stay quiet then. */
export const isAnyModalOpen = () => openModals.length > 0;

/** Does what Escape does, for the Back button of the browser. False if nothing is open. */
export const closeTopModal = () => {
  if (openModals.length === 0) return false;
  openModals[openModals.length - 1].close();
  return true;
};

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
  role = "dialog",
  describedBy,
}) => {
  const modalRef = useRef(null);
  const titleId = useId();

  // Kept apart from the listener below, whose dependencies change on most renders:
  // adding the modal again each time would change the order of the stack.
  const stackKeyRef = useRef({});
  useEffect(() => { stackKeyRef.current.close = onClose; });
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

      // Start in the first field, or on the first button if there is no field. Never on
      // the close button, so that Enter doesn't close what was just opened.
      const timer = setTimeout(() => {
        const modal = modalRef.current;
        if (!modal || modal.contains(document.activeElement)) return;
        const first = [".modal-body", ".modal-footer"]
          .map((part) => modal.querySelector(part)?.querySelector(FOCUSABLE))
          .find(Boolean);
        // Nothing to start on yet, for example while the content loads
        (first || modal).focus();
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

  // Tab stays inside the modal: past the last control comes the first one. Listens on
  // the page, because focus can be lost when the content of the modal changes.
  useEffect(() => {
    if (!isOpen) return undefined;

    const handleTab = (e) => {
      if (e.key !== "Tab" || openModals[openModals.length - 1] !== stackKeyRef.current) return;
      const controls = modalRef.current.querySelectorAll(FOCUSABLE);
      if (controls.length === 0) {
        e.preventDefault();
        return;
      }
      const edge = e.shiftKey ? controls[0] : controls[controls.length - 1];
      const active = document.activeElement;
      if (active === edge || active === modalRef.current || !modalRef.current.contains(active)) {
        e.preventDefault();
        controls[e.shiftKey ? controls.length - 1 : 0].focus();
      }
    };

    document.addEventListener("keydown", handleTab);
    return () => document.removeEventListener("keydown", handleTab);
  }, [isOpen]);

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
      role={role}
      aria-modal="true"
      aria-labelledby={title ? titleId : undefined}
      aria-label={title ? undefined : ariaLabel}
      aria-describedby={describedBy}
    >
      <div className={classes} ref={modalRef} tabIndex={-1}>
        {title && (
          <div className="modal-header">
            <h2 id={titleId}>{title}</h2>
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
  size: PropTypes.oneOf(["small", "medium"]),
  className: PropTypes.string,
  closeOnOverlayClick: PropTypes.bool,
  closeOnEscape: PropTypes.bool,
  role: PropTypes.oneOf(["dialog", "alertdialog"]),
  /** The id of the text that explains the question */
  describedBy: PropTypes.string,
};

export default Modal;

