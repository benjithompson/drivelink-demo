import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import { AGENT, renderWithShell } from '../test/render';
import { SignInPage } from './SignInPage';

describe('SignInPage', () => {
  it('shows the same labels as classic: Email, Password, Sign in', () => {
    renderWithShell(<SignInPage onSignedIn={() => {}} />, { agent: null });
    expect(screen.getByRole('heading', { name: 'Agent sign-in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    expect(screen.getByText('Care Console 2.0 (next)')).toBeInTheDocument();
  });

  it('asks for both fields before it calls care-bff', async () => {
    const signIn = vi.fn();
    renderWithShell(<SignInPage onSignedIn={() => {}} signIn={signIn} />, { agent: null });
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Type your email and your password.');
    expect(signIn).not.toHaveBeenCalled();
  });

  it('signs in and hands the agent to the app', async () => {
    const signIn = vi.fn().mockResolvedValue({ data: { agent: AGENT, expiresAt: '' }, correlationId: 'c-1' });
    const onSignedIn = vi.fn();
    renderWithShell(<SignInPage onSignedIn={onSignedIn} signIn={signIn} />, { agent: null });
    await userEvent.type(screen.getByLabelText('Email'), ' agent@drivelink.test ');
    await userEvent.type(screen.getByLabelText('Password'), 'care-demo');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(signIn).toHaveBeenCalledWith('agent@drivelink.test', 'care-demo');
    expect(onSignedIn).toHaveBeenCalledWith(AGENT);
  });

  it('explains a 403 (not an agent) in plain words', async () => {
    const signIn = vi.fn().mockRejectedValue(new ApiError(403, { code: 'FORBIDDEN', detail: 'Only agents can sign in.' }));
    renderWithShell(<SignInPage onSignedIn={() => {}} signIn={signIn} />, { agent: null });
    await userEvent.type(screen.getByLabelText('Email'), 'alex.rivera@drivelink.test');
    await userEvent.type(screen.getByLabelText('Password'), 'demo-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This account is not an agent account.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  it('uses data-qa test attributes and no classic data-testid', () => {
    const { container } = renderWithShell(<SignInPage onSignedIn={() => {}} />, { agent: null });
    expect(container.querySelector('[data-testid]')).toBeNull();
    expect(container.querySelector('[data-qa="login-email-field"]')).not.toBeNull();
  });
});
