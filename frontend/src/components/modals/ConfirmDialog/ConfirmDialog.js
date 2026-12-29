import { useId } from "react";
import Modal from "../Modal/Modal";
import Button from "../../common/Button/Button";
import "./ConfirmDialog.css";

/** `warning` is what the user must not miss. It comes first. */
const ConfirmDialog = ({
  onClose,
  onConfirm,
  title,
  message,
  warning,
  confirmText,
  cancelText = "Cancel",
  variant = "danger",
}) => {
  const messageId = useId();

  return (
    <Modal
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {cancelText}
          </Button>
          <Button variant={variant} onClick={onConfirm}>
            {confirmText}
          </Button>
        </>
      }
      size="small"
      role="alertdialog"
      describedBy={messageId}
    >
      <div id={messageId}>
        {warning && <p className="confirm-warning">{warning}</p>}
        <p className="confirm-message">{message}</p>
      </div>
    </Modal>
  );
};

export default ConfirmDialog;
