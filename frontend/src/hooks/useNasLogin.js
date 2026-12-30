import { useState, useEffect, useLayoutEffect, useCallback, useRef } from "react";
import { authAPI } from "../utils/api";
import { toErrorString } from "../utils/errors";

/**
 * Connects this app to the NAS again when the NAS has ended its login, and asks for the
 * code when the account needs one.
 *
 * @param {Object} options
 * @param {boolean} options.isRefused - The rules couldn't be loaded for want of a login.
 * @param {boolean} options.isAwaited - Changes wait for the login. The server goes on by itself after it.
 * @param {Function} options.onConnected - Called once the NAS has accepted the login.
 * @param {Function} options.showNotification
 */
export default function useNasLogin({ isRefused, isAwaited, onConnected, showNotification }) {
  const [isOpen, setIsOpen] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  // Several places can notice at once that the login has ended
  const isConnectingRef = useRef(false);
  const isOpenRef = useRef(false);
  useLayoutEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);

  const close = useCallback(() => {
    setIsOpen(false);
    setOtpCode("");
    setError(null);
  }, []);

  /** Try without a code first. The NAS says whether the account needs one. */
  const connect = useCallback(async () => {
    if (isConnectingRef.current || isOpenRef.current) return;
    isConnectingRef.current = true;
    try {
      const res = await authAPI.firstLogin(null);
      if (res.data.success) {
        showNotification("Connected to your NAS.", "success");
        await onConnected();
      }
    } catch (err) {
      const detail = err.response?.data?.detail || {};
      if (detail.requires_otp === true) {
        setIsOpen(true);
      } else {
        // The password is wrong, the address of this app is blocked, and so on
        showNotification(detail.message || "Authentication failed. Please check your configuration.", "error");
      }
    } finally {
      isConnectingRef.current = false;
    }
  }, [showNotification, onConnected]);

  useEffect(() => {
    if (isRefused) connect();
  }, [isRefused, connect]);
  // A save or a delete can also be the first to find out
  useEffect(() => {
    window.addEventListener("nas:login-required", connect);
    return () => window.removeEventListener("nas:login-required", connect);
  }, [connect]);
  useEffect(() => {
    if (isAwaited) connect();
  }, [isAwaited, connect]);

  const submitCode = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authAPI.firstLogin(otpCode);
      if (res.data.success) {
        showNotification("Connected to your NAS.", "success");
        close();
        await onConnected();
      }
    } catch (err) {
      setError(toErrorString(err, "The NAS didn't accept this code."));
    } finally {
      setLoading(false);
    }
  };

  const changeCode = (code) => {
    setOtpCode(code);
    setError(null);
  };

  return { isOpen, otpCode, error, loading, connect, close, changeCode, submitCode };
}
