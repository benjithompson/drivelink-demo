import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { activity } from '../lib/activity';

beforeEach(() => {
  sessionStorage.clear();
  activity.reset();
  window.history.replaceState(null, '', '/care/next/');
});

afterEach(() => cleanup());

// jsdom has no scrolling.
window.scrollTo = () => {};
