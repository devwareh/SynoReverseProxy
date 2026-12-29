import React, { useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import Button from '../../common/Button/Button';
import Input from '../../common/Input/Input';
import Modal from '../../modals/Modal/Modal';
import './ChangePassword.css';

const ChangePassword = ({ isOpen, onClose, onChanged }) => {
  const { changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setError('');

    // Validation
    if (!currentPassword || !newPassword || !confirmPassword) {
      setError('All fields are required');
      return;
    }

    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters long');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }

    if (currentPassword === newPassword) {
      setError('New password must be different from current password');
      return;
    }

    setLoading(true);

    const result = await changePassword(currentPassword, newPassword);
    
    setLoading(false);
    if (result.success) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      onChanged();
    } else {
      setError(result.error || 'Password change failed');
    }
  };

  const handleClose = () => {
    if (loading) return; // the answer decides where to go next
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError('');
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={handleClose} title="Change password">
      <form onSubmit={handleSubmit} className="change-password-form">
        {error && (
          <div className="form-message" role="alert">
            {error}
          </div>
        )}

        <Input
          label="Current password"
          id="current-password"
          type="password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
          required
          autoComplete="current-password"
          readOnly={loading}
        />

        <Input
          label="New password"
          id="new-password"
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          helpText="At least 8 characters"
          required
          autoComplete="new-password"
          readOnly={loading}
        />

        <Input
          label="Confirm new password"
          id="confirm-password"
          type="password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          required
          autoComplete="new-password"
          readOnly={loading}
        />

        <div className="change-password-actions">
          <Button variant="secondary" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={loading}>
            {loading ? 'Changing' : 'Change password'}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default ChangePassword;
