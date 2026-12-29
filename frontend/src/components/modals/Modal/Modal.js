import React, { useEffect, useRef } from "react";
import PropTypes from "prop-types";
import { FiX } from "react-icons/fi";
import "./Modal.css";

// Open modals, the topmost last. Escape closes one modal at a time.
const openModals = [];

/** True while any modal is open. Page-wide shortcuts should stay quiet then. */
export const isAnyModalOpen = () => openModals.length > 0;

const Modal = ({
  isOpen,
  onClose,
  title,
  children,
  footer,
  size = "medium",
  className = "",
  closeOnOverlayClick = true,
  closeOnEscape = true,
}) => {
  const modalRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      // Store the previously focused element
      previousFocusRef.current = document.activeElement;
      
      // Focus trap: focus the modal
      const timer = setTimeout(() => {
        if (modalRef.current) {
          const focusableElements = modalRef.current.querySelectorAll(
            'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
          );
          if (focusableElements.length > 0) {
            focusableElements[0].focus();
          }
        }
      }, 100);

      // Prevent body scroll
      document.body.style.overflow = "hidden";

      return () => {
        clearTimeout(timer);
        document.body.style.overflow = "";
      };
    } else {
      // Restore focus when modal closes
      if (previousFocusRef.current) {
        previousFocusRef.current.focus();
      }
    }
  }, [isOpen]);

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
      role="dialog"
      aria-modal="true"
      aria-labelledby={title ? "modal-title" : undefined}
    >
      <div className={classes} ref={modalRef}>
        {title && (
          <div className="modal-header">
            <h2 id="modal-title">{title}</h2>
            <button
              className="modal-close"
              onClick={onClose}
              aria-label="Close modal"
            >
              <FiX aria-hidden="true" />
            </button>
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
  children: PropTypes.node.isRequired,
  footer: PropTypes.node,
  size: PropTypes.oneOf(["small", "medium", "large", "full"]),
  className: PropTypes.string,
  closeOnOverlayClick: PropTypes.bool,
  closeOnEscape: PropTypes.bool,
};

export default Modal;

