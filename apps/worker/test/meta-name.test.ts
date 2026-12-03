import { describe, expect, it } from 'vitest';
import { NO_NAME } from '@bionex/shared/constants';
import { buildUserData } from '../src/meta';

describe('Meta match data', () => {
  it('hashes a real name', async () => {
    const d = await buildUserData({ phone: '+998901234567', fullName: 'Aziza Karimova', ip: '1.2.3.4', userAgent: null, cookie: null });
    expect(d.fn).toMatch(/^[0-9a-f]{64}$/);
    expect(d.ln).toMatch(/^[0-9a-f]{64}$/);
  });

  it('sends no name for a number-only page', async () => {
    const d = await buildUserData({ phone: '+998901234567', fullName: NO_NAME, ip: '1.2.3.4', userAgent: null, cookie: null });
    expect(d.fn).toBeUndefined();
    expect(d.ln).toBeUndefined();
    expect(d.ph).toMatch(/^[0-9a-f]{64}$/);
  });
});
