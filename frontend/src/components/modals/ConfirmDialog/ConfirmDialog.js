import { useId } from "react";
import Modal from "../Modal/Modal";
import Button from "../../common/Button/Button";
import "./ConfirmDialog.css";

const ConfirmDialog = ({
  isOpen,
  onClose,
  onConfirm,
  title = "Confirm Action",
  message,
  warning,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "danger",
  loading = false,
}) => {
  const messageId = useId();

  const handleConfirm = () => {
    onConfirm();
  };

  const footer = (
    <>
      <Button variant="secondary" onClick={onClose} disabled={loading}>
        {cancelText}
      </Button>
      <Button variant={variant} onClick={handleConfirm} loading={loading}>
        {confirmText}
      </Button>
    </>
  );

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      footer={footer}
      size="small"
      role="alertdialog"
      describedBy={messageId}
      closeOnOverlayClick={!loading}
      closeOnEscape={!loading}
    >
      <div id={messageId}>
        {warning && <p className="confirm-warning">{warning}</p>}
        <p className="confirm-message">{message}</p>
      </div>
    </Modal>
  );
};

export default ConfirmDialog;

