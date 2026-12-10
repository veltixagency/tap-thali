/**
 * Every piece of UI text lives here so a Hindi version can be added later
 * by creating another object with the same keys.
 */
export const en = {
  appName: 'Table Order',
  loading: 'Loading…',
  genericError: 'Something went wrong. Please try again.',
  notFoundTitle: 'Page not found',
  notFoundBody: 'This link does not exist.',
  customerComingSoon: 'Menu will appear here.',
  ownerComingSoon: 'Owner dashboard will appear here.',
  adminComingSoon: 'Admin panel will appear here.',
} as const;

export type Strings = typeof en;
export const t: Strings = en;
