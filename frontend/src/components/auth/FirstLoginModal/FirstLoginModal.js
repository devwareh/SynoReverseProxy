import { Button, Input } from "../../common";
import Modal from "../../modals/Modal/Modal";
import "./FirstLoginModal.css";

function FirstLoginModal({ otpCode, onOtpChange, error, loading, onCancel, onSubmit }) {
  return (
    <Modal
      onClose={onCancel}
      title="Connect to your NAS"
      size="small"
      footer={
        <>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={onSubmit}
            loading={loading}
            disabled={otpCode.length !== 6}
          >
            Connect
          </Button>
        </>
      }
    >
      <p>Your NAS asks for a one-time code. Enter the current one from your authenticator app.</p>
      <Input
        label="6-digit code"
        className="otp-field"
        id="otp-code"
        type="text"
        inputMode="numeric"
        pattern="[0-9]{6}"
        required
        value={otpCode}
        onChange={(e) => onOtpChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        error={error}
        autoComplete="one-time-code"
        onKeyDown={(e) => {
          if (e.key === "Enter" && !loading && otpCode.length === 6) {
            onSubmit();
          }
        }}
      />
    </Modal>
  );
}

export default FirstLoginModal;

