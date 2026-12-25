/**
 * Change Password Modal
 *
 * Modal for authenticated users to change their password
 */

import React, { useState } from 'react';
import { apiClient } from '@/services/api-client';
import { authStore } from '@/services/auth-store';
import { createStudioLogger } from '@/utils/logger';
import { Dialog } from '@/components/ui/Dialog.js';
import { useT } from '@trokky/trokky/i18n';

const logger = createStudioLogger('ChangePasswordModal');

interface ChangePasswordModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function ChangePasswordModal({ isOpen, onClose }: ChangePasswordModalProps) {
  const { t } = useT('studio');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const handleClose = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setError(null);
    setFieldError(null);
    setSuccess(false);
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldError(null);

    // Client-side validation
    if (!currentPassword) {
      setError(t('changePassword.errors.currentRequired'));
      setFieldError('currentPassword');
      return;
    }

    if (!newPassword) {
      setError(t('changePassword.errors.newRequired'));
      setFieldError('newPassword');
      return;
    }

    if (newPassword.length < 8) {
      setError(t('changePassword.errors.tooShort'));
      setFieldError('newPassword');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError(t('changePassword.errors.mismatch'));
      setFieldError('confirmPassword');
      return;
    }

    if (currentPassword === newPassword) {
      setError(t('changePassword.errors.sameAsCurrent'));
      setFieldError('newPassword');
      return;
    }

    setLoading(true);

    try {
      logger.info('Changing password');

      const response = await apiClient.post('/auth/change-password', {
        currentPassword,
        newPassword,
      });

      if (response.success) {
        logger.info('Password changed successfully');
        // The change ended every session of this account, this one included: go on with the new one
        const session = response.data as { token?: string; refreshToken?: string } | undefined;
        if (session?.token) authStore.replace(session.token, session.refreshToken);
        setSuccess(true);

        // Close modal after 2 seconds
        setTimeout(() => {
          handleClose();
        }, 2000);
      } else {
        throw new Error(response.error?.message || t('changePassword.errors.failed'));
      }
    } catch (err: any) {
      logger.error('Failed to change password', err);
      setError(err.message || t('changePassword.errors.failed'));
      setFieldError(err.field || null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      open={isOpen}
      onClose={handleClose}
      variant="center"
      size="sm"
      title={t('changePassword.title')}
    >
      <Dialog.Body>
        {success ? (
          <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-md p-4">
            <div className="flex items-center">
              <svg className="w-5 h-5 text-green-500 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
              <p className="text-sm text-green-800 dark:text-green-200">
                {t('changePassword.success')}
              </p>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            {error && (
              <div className="mb-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-md p-3">
                <p className="text-sm text-red-800 dark:text-red-200">{error}</p>
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label htmlFor="currentPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('changePassword.currentPassword')}
                </label>
                <input
                  type="password"
                  id="currentPassword"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white ${
                    fieldError === 'currentPassword'
                      ? 'border-red-500 dark:border-red-500'
                      : 'border-gray-300 dark:border-gray-600'
                  }`}
                  disabled={loading}
                  autoComplete="current-password"
                />
              </div>

              <div>
                <label htmlFor="newPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('changePassword.newPassword')}
                </label>
                <input
                  type="password"
                  id="newPassword"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white ${
                    fieldError === 'newPassword'
                      ? 'border-red-500 dark:border-red-500'
                      : 'border-gray-300 dark:border-gray-600'
                  }`}
                  disabled={loading}
                  autoComplete="new-password"
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {t('changePassword.errors.tooShort')}
                </p>
              </div>

              <div>
                <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  {t('changePassword.confirmPassword')}
                </label>
                <input
                  type="password"
                  id="confirmPassword"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={`w-full px-3 py-2 border rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 dark:bg-gray-700 dark:text-white ${
                    fieldError === 'confirmPassword'
                      ? 'border-red-500 dark:border-red-500'
                      : 'border-gray-300 dark:border-gray-600'
                  }`}
                  disabled={loading}
                  autoComplete="new-password"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md"
                disabled={loading}
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
                disabled={loading}
              >
                {loading ? t('changePassword.submitting') : t('changePassword.submit')}
              </button>
            </div>
          </form>
        )}
      </Dialog.Body>
    </Dialog>
  );
}
