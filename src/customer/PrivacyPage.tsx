import { useEffect } from 'react';
import { PRIVACY_EMAIL } from '../lib/strings-repeat';

const UPDATED = '31 December 2026';

/** Public privacy page (/privacy) for guests of every restaurant that uses Tap Thali. */
export function PrivacyPage() {
  useEffect(() => {
    document.documentElement.classList.add('theme-guest');
    const before = document.title;
    document.title = 'Privacy, Tap Thali';
    return () => {
      document.documentElement.classList.remove('theme-guest');
      document.title = before;
    };
  }, []);
  const mail = (
    <a href={`mailto:${PRIVACY_EMAIL}`} className="font-bold underline underline-offset-4">
      {PRIVACY_EMAIL}
    </a>
  );
  return (
    <main className="mx-auto max-w-2xl px-5 pb-16 pt-8 text-[17px] leading-relaxed text-ink">
      <h1 className="text-3xl font-extrabold leading-tight">Your details and Tap Thali</h1>
      <p className="mt-2 text-base text-muted">Updated {UPDATED}</p>
      <p className="mt-5">
        The restaurant you visit decides why your details are used. Tap Thali, made by Veltix, keeps
        them for the restaurant and runs this page.
      </p>

      <H>When you order from the table</H>
      <p>
        We keep your order, your bill, the name you type, and a random ID for this phone. If you
        allow location, we save only how far you are from the restaurant to check table orders. For
        parcels we also keep the phone number you give.
      </p>

      <H>When you start a stamp card</H>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>Name and WhatsApp number, to find your card.</li>
        <li>Birthday, day and month only, for a birthday item. You can leave it empty.</li>
        <li>Your visits, bill amounts and stamps, to give you the offer.</li>
        <li>Your choice about WhatsApp offers, and when you made it.</li>
      </ul>
      <p className="mt-3">The card is only for guests who are 18 or older.</p>

      <H>WhatsApp offers</H>
      <p>
        You get offers only if you tick the box. The restaurant sends them from its own WhatsApp, at
        most 2 in 30 days. Reply STOP, or scan the table QR and press “Stop offers”. Your stamp card
        keeps working without offers.
      </p>

      <H>Who can see it</H>
      <ul className="list-disc space-y-1.5 pl-5">
        <li>The restaurant owner sees your card details and number.</li>
        <li>Waiters see your name and code, not your number.</li>
        <li>
          Tap Thali support sees totals, your first name and the last 3 digits of your number.
        </li>
        <li>Other restaurants never see it. We do not sell it or use it for ads.</li>
        <li>Our hosting companies, Supabase and Cloudflare, store and carry the data for us.</li>
      </ul>

      <H>How long we keep it</H>
      <p>
        A form that is never confirmed is removed after 7 days. A stamp card is removed after 2
        years without a visit, or when you delete it. Bills stay, because the restaurant needs them
        for tax.
      </p>

      <H>See, correct or delete</H>
      <p>
        Scan the table QR again and press “Delete my details”. Your name, number and birthday are
        removed at once. To see or correct your details, ask the restaurant or write to {mail}. We
        answer within 30 days. If you are not happy with the answer, you can complain to the Data
        Protection Board of India.
      </p>

      <H>If something goes wrong</H>
      <p>
        If your details are ever exposed, the restaurant and Tap Thali will tell you and the Data
        Protection Board, as the law asks.
      </p>
    </main>
  );
}

function H({ children }: { children: string }) {
  return <h2 className="mb-2 mt-8 text-xl font-extrabold">{children}</h2>;
}
