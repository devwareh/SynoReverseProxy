import React, { useState, useEffect } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import Button from '../../common/Button/Button';
import Input from '../../common/Input/Input';
import Checkbox from '../../common/Checkbox/Checkbox';
import '../auth.css';

const Login = ({ onDefaultLogin }) => {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // Focus username input on mount
    const usernameInput = document.getElementById('login-username');
    if (usernameInput) {
      usernameInput.focus();
    }
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password');
      setLoading(false);
      return;
    }

    try {
      const result = await login(username.trim(), password, rememberMe);
      
      if (!result.success) {
        setError(result.error || 'Login failed');
        setLoading(false);
      } else {
        if (result.defaultLogin) onDefaultLogin?.();
        // Login successful - AuthContext will update state
        // Component will re-render and redirect automatically
        setLoading(false);
      }
    } catch (err) {
      console.error('Login form error:', err);
      setError('An unexpected error occurred. Please try again.');
      setLoading(false);
    }
  };

  return (
    <main id="main-content" className="auth-page">
      <h1>Synology Reverse Proxy Manager</h1>
      <p className="auth-lead">Log in to manage your rules.</p>

      <form onSubmit={handleSubmit} className="auth-form">
        {error && (
          <div className="form-message" role="alert">
            {error}
          </div>
        )}
        <Input
          label="Username"
          id="login-username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          autoComplete="username"
          autoCapitalize="none"
          disabled={loading}
        />
        <Input
          label="Password"
          id="login-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
          disabled={loading}
        />
        <Checkbox
          id="remember-me"
          checked={rememberMe}
          onChange={(e) => setRememberMe(e.target.checked)}
          label="Remember me"
          disabled={loading}
        />
        <Button type="submit" className="btn-full" loading={loading}>
          {loading ? 'Logging in' : 'Log in'}
        </Button>
      </form>
    </main>
  );
};

export default Login;

