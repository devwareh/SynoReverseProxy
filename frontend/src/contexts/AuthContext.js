import { createContext, useCallback, useContext, useState, useEffect } from 'react';
import { authAPI, API_BASE } from '../utils/api';
import { toErrorString } from '../utils/errors';

const AuthContext = createContext(null);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  // True when the server runs with APP_DISABLE_AUTH: there is no login to manage
  const [authDisabled, setAuthDisabled] = useState(false);

  /** Whether the server knows this browser. Never throws. */
  const checkAuth = useCallback(async () => {
    const data = await authAPI.checkAuth().then((response) => response.data, () => null);
    const accepted = data?.success === true;
    setUser(accepted ? data.username : null);
    if (accepted) setAuthDisabled(data.auth_disabled === true);
    setIsAuthenticated(accepted);
    setLoading(false);
    return accepted;
  }, []);

  const checkSetupAndAuth = useCallback(async () => {
    // If this fails, the login check decides
    const data = await authAPI.checkSetup().then((response) => response.data, () => null);
    const required = data?.setup_required === true;
    setSetupRequired(required);
    if (required) setLoading(false);
    else await checkAuth();
  }, [checkAuth]);

  useEffect(() => { checkSetupAndAuth(); }, [checkSetupAndAuth]);

  const login = async (username, password, rememberMe = false) => {
    try {
      const response = await authAPI.login(username, password, rememberMe);
      if (response.data?.success) {
        setUser(response.data.username);
        setIsAuthenticated(true);
        return { success: true, defaultLogin: response.data.default_login === true };
      }
      return { success: false, error: response.data?.message || 'Login failed' };
    } catch (error) {
      // Don't log the error object: it holds the request, with the password in it.
      if (error.code === 'ERR_NETWORK' || error.message === 'Network Error') {
        // The answer got lost, but the login itself may have worked
        if (await checkAuth()) return { success: true };

        // API_BASE is empty when nginx passes the API on under the page's own address
        const apiUrl = API_BASE || window.location.origin;
        return {
          success: false,
          error: `Network error. Please check if the backend server is running at ${apiUrl}.`
        };
      }

      return { success: false, error: toErrorString(error, 'Login failed. Please check your credentials.') };
    }
  };

  const logout = async () => {
    try {
      await authAPI.logout();
    } catch {
      // The page forgets the login either way
    }
    setUser(null);
    setIsAuthenticated(false);
  };

  const changePassword = async (currentPassword, newPassword) => {
    try {
      const response = await authAPI.changePassword(currentPassword, newPassword);
      if (response.data.success) {
        return { success: true };
      }
      return { success: false, error: response.data.message || 'Password change failed' };
    } catch (error) {
      return { success: false, error: toErrorString(error, 'Password change failed. Please check your current password.') };
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated,
        loading,
        setupRequired,
        authDisabled,
        login,
        logout,
        changePassword,
        checkSetupAndAuth,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

