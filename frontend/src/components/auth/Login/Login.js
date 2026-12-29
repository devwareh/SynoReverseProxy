import { useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import Button from '../../common/Button/Button';
import Input from '../../common/Input/Input';
import Checkbox from '../../common/Checkbox/Checkbox';
import '../auth.css';

/** `notice`: why the user has to log in again. */
const Login = ({ notice, onDefaultLogin }) => {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);


  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');
    if (!username.trim() || !password.trim()) {
      setError('Please enter both username and password');
      return;
    }

    setLoading(true);
    const result = await login(username.trim(), password, rememberMe);
    setLoading(false);
    if (!result.success) {
      setError(result.error);
      document.getElementById('login-password')?.focus();
    } else if (result.defaultLogin) {
      onDefaultLogin();
    }
  };

  return (
    <main id="main-content" className="auth-page">
      <h1>Synology Reverse Proxy Manager</h1>
      <p className="auth-lead" id="login-lead">
        {notice || "Log in to manage your rules."}
      </p>

      <form onSubmit={handleSubmit} className="auth-form">
        {error && (
          <div className="form-message" role="alert">
            {error}
          </div>
        )}
        <Input
          label="Username"
          id="login-username"
          aria-describedby={notice ? "login-lead" : undefined}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          required
          autoFocus
          autoComplete="username"
          autoCapitalize="none"
        />
        <Input
          label="Password"
          id="login-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="current-password"
        />
        <Checkbox
          id="remember-me"
          checked={rememberMe}
          onChange={(e) => setRememberMe(e.target.checked)}
          label="Remember me"
        />
        <Button type="submit" className="btn-full" loading={loading}>
          {loading ? 'Logging in' : 'Log in'}
        </Button>
      </form>
    </main>
  );
};

export default Login;

