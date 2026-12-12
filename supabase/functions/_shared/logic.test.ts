import { describe, expect, it } from 'vitest';
import {
  CreateOwnerInput,
  CreateStaffInput,
  ResetOwnerInput,
  corsHeaders,
  generateTempPassword,
  isAllowedOrigin,
  mapCreateError,
} from './logic';

describe('admin-create-owner input', () => {
  it('accepts a valid request and normalises it', () => {
    const r = CreateOwnerInput.parse({
      restaurantName: '  Dosa House ',
      slug: 'Dosa-House',
      ownerEmail: 'Owner@Dosa.in',
    });
    expect(r).toEqual({
      restaurantName: 'Dosa House',
      slug: 'dosa-house',
      ownerEmail: 'owner@dosa.in',
      tableCount: 6,
    });
  });

  it.each([
    [{ restaurantName: 'A', slug: 'ok-slug', ownerEmail: 'a@b.in' }, 'name too short'],
    [{ restaurantName: 'Dosa', slug: 'bad slug!', ownerEmail: 'a@b.in' }, 'slug with spaces'],
    [{ restaurantName: 'Dosa', slug: 'ok-slug', ownerEmail: 'not-an-email' }, 'bad email'],
    [
      { restaurantName: 'Dosa', slug: 'ok-slug', ownerEmail: 'a@b.in', tableCount: 500 },
      'too many tables',
    ],
    [
      { restaurantName: 'Dosa', slug: 'ok-slug', ownerEmail: 'a@b.in', role: 'admin' },
      'unknown extra field',
    ],
  ])('rejects %j (%s)', (input) => {
    expect(CreateOwnerInput.safeParse(input).success).toBe(false);
  });
});

describe('temporary password', () => {
  it('is 14 chars with letters and digits and no look-alikes', () => {
    for (let i = 0; i < 200; i++) {
      const p = generateTempPassword();
      expect(p).toHaveLength(14);
      expect(p).toMatch(/[A-Za-z]/);
      expect(p).toMatch(/[0-9]/);
      expect(p).not.toMatch(/[01lIoO]/);
    }
  });

  it('is different every time', () => {
    const set = new Set(Array.from({ length: 500 }, () => generateTempPassword()));
    expect(set.size).toBe(500);
  });
});

describe('CORS', () => {
  const allowed = 'https://order.example.in, http://localhost:5173';
  it('echoes an allowed origin', () => {
    expect(corsHeaders('https://order.example.in', allowed)['Access-Control-Allow-Origin']).toBe(
      'https://order.example.in',
    );
  });
  it('blocks any other origin', () => {
    expect(isAllowedOrigin('https://evil.example.com', allowed)).toBe(false);
    expect(corsHeaders(null, allowed)['Access-Control-Allow-Origin']).toBe('null');
  });
});

describe('error mapping never leaks raw errors', () => {
  it('maps known errors to codes', () => {
    expect(mapCreateError('A user with this email address has already been registered')).toBe(
      'EMAIL_IN_USE',
    );
    expect(
      mapCreateError('duplicate key value violates unique constraint "restaurants_slug_key"'),
    ).toBe('SLUG_IN_USE');
    expect(mapCreateError('connection reset by peer at 10.0.0.3')).toBe('SERVER_ERROR');
    expect(mapCreateError(undefined)).toBe('SERVER_ERROR');
  });
});

describe('owner-create-staff input', () => {
  it('accepts a waiter with defaults', () => {
    expect(CreateStaffInput.parse({ displayName: 'Raju', email: 'Raju@Spice.in' })).toEqual({
      displayName: 'Raju',
      email: 'raju@spice.in',
      canDiscount: false,
      canMarkPaid: false,
    });
  });
  it('refuses a restaurant id sent by the browser (restaurant comes from the login)', () => {
    expect(
      CreateStaffInput.safeParse({ displayName: 'Raju', email: 'r@s.in', restaurantId: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('admin-reset-owner input', () => {
  it('takes only a restaurant id (the owner email is looked up on the server)', () => {
    const id = '8f1f2a8e-3a3b-4c1d-9e2f-1a2b3c4d5e6f';
    expect(ResetOwnerInput.parse({ restaurantId: id })).toEqual({ restaurantId: id });
    expect(ResetOwnerInput.safeParse({ restaurantId: 'x' }).success).toBe(false);
    expect(
      ResetOwnerInput.safeParse({ restaurantId: id, email: 'someone@else.in' }).success,
    ).toBe(false);
  });
});
