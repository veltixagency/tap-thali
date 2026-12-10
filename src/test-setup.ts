import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Unmount everything (including modals rendered into document.body) after each test.
afterEach(() => cleanup());
