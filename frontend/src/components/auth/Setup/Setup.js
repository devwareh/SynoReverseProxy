import React, { useState } from 'react';
import Button from '../../common/Button/Button';
import Input from '../../common/Input/Input';
import { authAPI } from '../../../utils/api';
import '../auth.css';

const Setup = ({ onComplete }) => {
    const [setupData, setSetupData] = useState({
        username: '',
        password: '',
        confirmPassword: ''
    });
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [needsUsername, setNeedsUsername] = useState(true);
    const [defaultUsername, setDefaultUsername] = useState('admin');

    // Check what setup is needed
    React.useEffect(() => {
        const checkSetup = async () => {
            try {
                const response = await authAPI.checkSetup();
                const data = response.data;

                if (!data.setup_required) {
                    // Setup not needed, redirect to login
                    onComplete();
                    return;
                }

                setNeedsUsername(data.needs_username);
                setDefaultUsername(data.default_username || 'admin');

                // Pre-fill username if provided via env
                if (!data.needs_username) {
                    setSetupData(prev => ({ ...prev, username: data.default_username }));
                }
            } catch {
                setError('Failed to check setup status');
            }
        };

        checkSetup();
    }, [onComplete]);

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (loading) return;
        setError('');

        // Validate passwords match
        if (setupData.password !== setupData.confirmPassword) {
            setError('Passwords do not match');
            return;
        }

        // Validate password length
        if (setupData.password.length < 8) {
            setError('Password must be at least 8 characters');
            return;
        }

        // Validate username if needed
        if (needsUsername && setupData.username.length < 3) {
            setError('Username must be at least 3 characters');
            return;
        }

        setLoading(true);

        try {
            const response = await authAPI.completeSetup({
                username: needsUsername ? setupData.username : null,
                password: setupData.password,
                confirm_password: setupData.confirmPassword
            });

            const data = response.data;

            if (!data.success) {
                throw new Error(data.message || 'Setup failed');
            }

            // Setup complete, trigger callback
            onComplete();
        } catch (err) {
            if (err.response?.data?.detail?.error === 'Setup not required') {
                // Finished in another tab, or by a request whose answer got lost
                onComplete();
                return;
            }
            const errorMessage = err.response?.data?.detail?.message ||
                err.response?.data?.message ||
                err.message ||
                'Setup failed. Please try again.';
            setError(errorMessage);
        } finally {
            setLoading(false);
        }
    };

    return (
        <main id="main-content" className="auth-page">
            <h1>Create your admin account</h1>
            <p className="auth-lead">
                You will use it to log in to Synology Reverse Proxy Manager. This is asked only once.
            </p>

            <form onSubmit={handleSubmit} className="auth-form">
                {error && (
                    <div className="form-message" role="alert">
                        {error}
                    </div>
                )}
                {needsUsername ? (
                    <Input
                        label="Username"
                        id="username"
                        value={setupData.username}
                        onChange={(e) => setSetupData({ ...setupData, username: e.target.value })}
                        helpText="At least 3 characters"
                        required
                        minLength={3}
                        autoComplete="username"
                        autoCapitalize="none"
                        autoFocus
                    />
                ) : (
                    <Input
                        label="Username"
                        id="username"
                        value={defaultUsername}
                        onChange={() => {}}
                        helpText="Set by the APP_USERNAME environment variable"
                        disabled
                    />
                )}
                <Input
                    label="Password"
                    id="password"
                    type="password"
                    value={setupData.password}
                    onChange={(e) => setSetupData({ ...setupData, password: e.target.value })}
                    helpText="At least 8 characters"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    autoFocus={!needsUsername}
                />
                <Input
                    label="Confirm password"
                    id="confirmPassword"
                    type="password"
                    value={setupData.confirmPassword}
                    onChange={(e) => setSetupData({ ...setupData, confirmPassword: e.target.value })}
                    required
                    minLength={8}
                    autoComplete="new-password"
                />
                <Button type="submit" className="btn-full" loading={loading}>
                    {loading ? 'Creating account' : 'Create account'}
                </Button>
            </form>
        </main>
    );
};

export default Setup;
