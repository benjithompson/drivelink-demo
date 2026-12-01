// Sign-in screen. Only an agent (role AGENT) can sign in; care-bff checks it.
import { api } from '../api.js';
import { field, h, replace } from '../dom.js';

export function renderSignIn(root, { state, onSignedIn }) {
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true, testid: 'signin-email', class: 'input' });
  const password = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true, testid: 'signin-password', class: 'input' });
  const error = h('div', { class: 'form-error', role: 'alert', testid: 'signin-error', hidden: !state.notice }, state.notice || '');
  const submit = h('button', { type: 'submit', class: 'btn btn--primary btn--block', testid: 'signin-submit' }, 'Sign in');

  const form = h(
    'form',
    {
      class: 'signin__form',
      testid: 'signin-form',
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        error.hidden = true;
        if (!email.value.trim() || !password.value) {
          error.textContent = 'Type your email and your password.';
          error.hidden = false;
          return;
        }
        submit.disabled = true;
        submit.textContent = 'Signing in…';
        try {
          const { data } = await api.signIn(email.value.trim(), password.value);
          onSignedIn(data.agent);
        } catch (err) {
          error.textContent = err.status === 403 ? 'This account is not an agent account. Only agents can use the Care Console.' : err.message;
          error.hidden = false;
          submit.disabled = false;
          submit.textContent = 'Sign in';
          password.select();
        }
      },
    },
    field('Email', email),
    field('Password', password),
    error,
    submit,
  );

  replace(
    root,
    h(
      'div',
      { class: 'signin' },
      h(
        'main',
        { class: 'signin__card', id: 'main' },
        h('div', { class: 'signin__brand' }, h('span', { class: 'brand__logo', 'aria-hidden': 'true' }, 'DL'), h('span', {}, h('strong', {}, 'DriveLink'), ' Care Console')),
        h('h1', { class: 'signin__title', tabindex: '-1' }, 'Agent sign-in'),
        h('p', { class: 'muted' }, 'Sign in with your DriveLink agent account.'),
        h('div', { class: 'signin__env' }, 'Environment ', h('span', { class: 'env-badge env-badge--info', testid: 'env-badge' }, state.environment || 'unknown'), state.scenario ? h('span', { class: 'scenario-badge', testid: 'scenario-badge' }, `Scenario: ${state.scenario}`) : null),
        form,
      ),
      h('p', { class: 'signin__foot' }, 'Internal tool. Access is logged.', h('br'), h('span', { class: 'ui-version', testid: 'ui-version' }, 'Care Console 1.x (classic)')),
    ),
  );
  document.title = 'Agent sign-in · Care Console';
  email.focus();
}
