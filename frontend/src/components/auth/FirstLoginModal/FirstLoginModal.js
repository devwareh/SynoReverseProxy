import React from "react";
import PropTypes from "prop-types";
import { Button, Input } from "../../common";
import Modal from "../../modals/Modal/Modal";
import "./FirstLoginModal.css";

function FirstLoginModal({
  isOpen,
  isReauth,
  otpCode,
  onOtpChange,
  loading,
  onCancel,
  onSubmit,
}) {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onCancel}
      title={isReauth ? "Reconnect to your NAS" : "Enter your NAS one-time code"}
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
            disabled={loading || otpCode.trim().length === 0}
          >
            {isReauth ? "Reconnect" : "Continue"}
          </Button>
        </>
      }
    >
      <p>
        {isReauth
          ? "Your NAS session has ended. Enter the current code from your authenticator app to reconnect."
          : "Your Synology account uses two-factor authentication. Enter the current code from your authenticator app. You need to do this only once."}
      </p>
      <Input
        label="6-digit code"
        className="otp-field"
        id="otp-code"
        type="text"
        inputMode="numeric"
        pattern="[0-9]{6}"
        required
        value={otpCode}
        onChange={(e) => onOtpChange(e.target.value)}
        autoComplete="one-time-code"
        maxLength={6}
        onKeyPress={(e) => {
          if (e.key === "Enter" && !loading && otpCode.trim().length > 0) {
            onSubmit();
          }
        }}
      />
    </Modal>
  );
}

FirstLoginModal.propTypes = {
  isOpen: PropTypes.bool.isRequired,
  isReauth: PropTypes.bool.isRequired,
  otpCode: PropTypes.string.isRequired,
  onOtpChange: PropTypes.func.isRequired,
  loading: PropTypes.bool.isRequired,
  onCancel: PropTypes.func.isRequired,
  onSubmit: PropTypes.func.isRequired,
};

export default FirstLoginModal;

