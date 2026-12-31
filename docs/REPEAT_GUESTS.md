# Repeat guests

Stamp card + next visit offer + WhatsApp follow-up. Do tarah se bikta hai:

| Cafe ne kya liya | Admin me kya karna hai | Owner ko kya dikhta hai |
| --- | --- | --- |
| Sirf Tap Thali | kuch nahi (pehle jaisa) | pehle jaisa hi |
| Sirf Repeat | Add restaurant → **Repeat only** (ya Manage plan → Repeat only) | Today, Guests, Offers, Table cards, Report, Settings |
| Dono | Manage plan → **Repeat guests with this plan** on | purana sab + **Repeat** |

Switch badalte hi owner ki khuli screen khud badal jaati hai. Data kabhi delete nahi hota: Repeat only wala cafe baad me Tap Thali le to guests, stamps aur chhape hue cards chalte rahte hain (wahi QR menu kholta hai).

## Visit kaise ginti hai

- **Repeat only:** guest table QR scan karta hai → code (15 min) → staff bill amount likh kar Confirm dabata hai.
- **Dono:** bill paid hote hi visit khud ginti hai. Payment undo hua to visit bhi wapas.
- Ek guest ki ek din me ek hi visit (din subah 5 baje badalta hai). Yeh database ka rule hai.
- "Came back" = message bhejne ke 14 din ke andar aaya.
- Ek bill par ek hi discount: repeat offer aur coupon saath nahi lagte.

## Data kaun dekh sakta hai

| Kaun | Kya |
| --- | --- |
| Guest ka phone | sirf apna card, wo bhi counter ke Confirm ke baad. Number kabhi wapas nahi bheja jaata |
| Staff | naam aur code. Number nahi |
| Owner | list me aakhri 3 digit. Poora number sirf WhatsApp Send link aur Download me (har download audit log me) |
| Admin | totals, pehla naam, aakhri 3 digit |
| Doosra restaurant | kuch nahi |

Tables par kisi ko seedha access nahi (RLS on, koi grant nahi). Sab kuch `customer_repeat_*`, `owner_repeat_*`, `admin_repeat_report` functions se.

## Privacy rules jo code me lage hain

- Owner policy accept kare tab tak koi data nahi liya jaata. Date, time, version save hote hain.
- 18+ ka tick zaroori. WhatsApp offers ka tick alag hai, zaroori nahi, aur pehle se laga nahi hota.
- Har message me STOP likha hota hai. 30 din me max 2 message, ek din me max 40.
- Guest khud Stop offers aur Delete my details kar sakta hai. Owner bhi guest ke kehne par.
- Form bhara par counter par nahi aaya: 7 din me delete. 2 saal nahi aaya: naam, number, birthday delete.
- Public page: `/privacy`.

Policy ya notice ke words badlo to `src/lib/strings-repeat.ts` me `POLICY_VERSION` / `NOTICE_VERSION` bhi badlo. Owner se dobara accept karwaya jaayega.

## Database

Migration: `supabase/migrations/20261231000034_repeat_guests.sql`. Tests: `supabase/tests/19_repeat_guests.sql`.
