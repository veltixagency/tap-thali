// Tiny fake Supabase API used ONLY to measure the customer menu with Lighthouse.
import http from 'node:http';
const menu = [
  {
    id: 'c1',
    name: 'Starters',
    items: Array.from({ length: 8 }, (_, i) => ({
      id: `i${i}`,
      name: `Dish ${i + 1}`,
      description: 'Freshly made',
      price: 120 + i * 10,
      image_url: null,
      is_veg: i % 2 === 0,
      is_available: true,
      groups: [],
    })),
  },
  {
    id: 'c2',
    name: 'Mains',
    items: Array.from({ length: 8 }, (_, i) => ({
      id: `m${i}`,
      name: `Main ${i + 1}`,
      description: null,
      price: 220 + i * 10,
      image_url: null,
      is_veg: true,
      is_available: true,
      groups: [],
    })),
  },
];
const table = {
  restaurant: {
    name: 'Spice Garden',
    slug: 'spice-garden',
    logo_url: null,
    brand_color: '#C2410C',
    tax_percent: 5,
  },
  table: { number: 1, label: null },
  ordering_status: 'open',
  has_active_session: false,
  my_device_in_session: false,
  owner_online: true,
  guest_wifi: null,
  menu,
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'HS256' })}.${b64({ sub: 'u1', role: 'authenticated', exp: 9999999999 })}.s`;
http
  .createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader(
      'access-control-allow-headers',
      'authorization, apikey, content-type, x-client-info, accept-profile, content-profile, prefer, x-retry-count',
    );
    res.setHeader('content-type', 'application/json');
    if (req.method === 'OPTIONS') return res.end();
    if (req.url.startsWith('/rest/v1/rpc/customer_get_table'))
      return res.end(JSON.stringify(table));
    if (req.url.startsWith('/rest/v1/rpc/customer_get_my_session'))
      return res.end(
        JSON.stringify({ session: null, table_has_active_session: false, owner_online: true }),
      );
    if (req.url.startsWith('/auth/v1/signup'))
      return res.end(
        JSON.stringify({
          access_token: token,
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: 9999999999,
          refresh_token: 'r',
          user: {
            id: 'u1',
            aud: 'authenticated',
            role: 'authenticated',
            is_anonymous: true,
            app_metadata: {},
            user_metadata: {},
          },
        }),
      );
    res.statusCode = 404;
    res.end('{}');
  })
  .listen(54400);
