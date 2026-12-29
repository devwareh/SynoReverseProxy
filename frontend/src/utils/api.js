import axios from "axios";

import { getApiBase } from "./urlHelper";

const API_BASE = getApiBase();

// Log API base URL for debugging (remove in production)
if (process.env.NODE_ENV === 'development') {
  console.log('API Base URL:', API_BASE);
  console.log('Frontend URL:', window.location.origin);
  console.log('Hostname:', window.location.hostname);
}

// Create axios instance with default config
const api = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
  withCredentials: true, // Include cookies in requests
});

// Response interceptor for error handling
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Enhanced error logging in development
    if (process.env.NODE_ENV === 'development') {
      console.error('API Error:', {
        message: error.message,
        code: error.code,
        status: error.response?.status,
        url: error.config?.url,
        baseURL: error.config?.baseURL,
        fullURL: error.config?.baseURL + error.config?.url,
      });
    }

    // Handle authentication errors
    if (error.response?.status === 401) {
      const errorDetail = error.response?.data?.detail;
      // Only fire auth:logout for genuine web-session failures.
      // Condition requires the explicit error shape set by the web-auth layer
      // (errorDetail.error === 'authentication_required'), AND excludes NAS-auth
      // 401s that carry requires_first_login:true — those are handled by the OTP
      // probe in App.js and must not log the user out of the web UI.
      //
      // Contract note: requires_first_login is set on 401s from the rules API
      // (dependencies.py). The /auth/first-login endpoint returns 400 for 2FA
      // errors and sets requires_otp — a separate field on a different HTTP
      // status code. If that contract changes, both paths need to be revisited.
      const isWebAuthRequired =
        errorDetail &&
        typeof errorDetail === 'object' &&
        errorDetail.error === 'authentication_required' &&
        errorDetail.requires_first_login !== true;

      if (isWebAuthRequired) {
        window.dispatchEvent(new CustomEvent('auth:logout'));
      } else if (errorDetail?.requires_first_login === true && error.config?.method !== 'get') {
        // Loading the list shows its own message; a save or a delete has none
        window.dispatchEvent(new CustomEvent('nas:login-required'));
      }
    }
    return Promise.reject(error);
  }
);

// API methods
export const rulesAPI = {
  getAll: () => api.get('/rules'),
  getById: (id) => api.get(`/rules/${encodeURIComponent(id)}`),
  export: () => api.get('/rules/export'),
  /** Puts the rules in the line of changes. The answer says which ones can't be imported. */
  import: (rules) => api.post('/rules/import', { rules }, { params: { background: true } }),
  validate: (data, excludeId = null) => {
    const params = excludeId ? { exclude_rule_id: excludeId } : undefined;
    return api.post('/rules/validate', data, { params });
  },
};

/**
 * API methods for Access Control Lists (ACL).
 */
export const aclAPI = {
  /**
   * Fetch all ACL profiles.
   * @returns {Promise<import('axios').AxiosResponse>}
   */
  getAll: () => api.get('/acl'),
};

/**
 * Everything that changes the NAS. It takes the NAS a while to save, so changes wait in a
 * line on the server. Each of these answers at once, with the line as it is then.
 */
export const changesAPI = {
  getAll: () => api.get('/changes'),
  /**
   * @param {Object} change
   * @param {string} change.kind - create, update, delete, turn-on, turn-off,
   *   profile-create, profile-update or profile-delete.
   * @param {string[]} [change.ids] - The rules, or the access profile.
   * @param {Object} [change.names] - Their names by ID, to report how it goes.
   * @param {Object} [change.rule] - What the rule should be.
   * @param {Object} [change.profile] - What the access profile should be.
   */
  add: (change) => api.post('/changes', change),
  retry: (id) => api.post(`/changes/${encodeURIComponent(id)}/retry`),
  /** Cancel a change that waits, or stop showing one that failed. */
  remove: (id) => api.delete(`/changes/${encodeURIComponent(id)}`),
  /** Try again after the NAS couldn't be reached. */
  resume: () => api.post('/changes/resume'),
};

export const authAPI = {
  checkSetup: () => api.get('/auth/setup/check'),
  completeSetup: (data) => api.post('/auth/setup/complete', data),
  /**
   * Attempt NAS authentication.
   * @param {string|null} otpCode - 6-digit TOTP code, or null to probe without OTP.
   *   Pass null as a sentinel to detect whether 2FA is required without prompting
   *   the user first. The backend returns requires_otp:true if 2FA is enforced.
   */
  firstLogin: (otpCode) => api.post('/auth/first-login', { otp_code: otpCode || null }),
  login: (username, password, rememberMe = false) =>
    api.post('/auth/login', { username, password, remember_me: rememberMe }),
  logout: () => api.post('/auth/logout'),
  checkAuth: () => api.get('/auth/me'),
  changePassword: (currentPassword, newPassword) =>
    api.post('/auth/change-password', { current_password: currentPassword, new_password: newPassword }),
};

export default api;
export { API_BASE };

