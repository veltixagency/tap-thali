import { useId, useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { loginSchema } from '../lib/validation';
import { IconEye, IconEyeOff, Spinner } from '../ui';

/*
 * Phone: yellow top with a brush edge, everything centred, round arrow button.
 * Desktop (md+): dark food-doodle background, yellow wave, a calm "Welcome back" card.
 * One form serves both layouts, so the login logic is the same as before.
 */

const YELLOW = '#FFB703';

const LOGIN_WAIT_MS = 15_000;

export function LoginPage() {
  const { status, staff, isAdmin, signIn, signedOutForIdle } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailId = useId();
  const pwId = useId();
  const errId = useId();

  if (status === 'loading') {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  }
  if (status === 'ready' && staff) return <Navigate to="/owner" replace />;
  if (status === 'ready' && isAdmin) return <Navigate to="/admin" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(t.wrongLogin);
      return;
    }
    setBusy(true);
    try {
      // A server that never answers must not leave the button turning for ever.
      await Promise.race([
        signIn(parsed.data.email, parsed.data.password),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => reject(new TypeError('Failed to fetch')), LOGIN_WAIT_MS);
        }),
      ]);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const signedInWithoutAccess = status === 'ready' && !staff && !isAdmin;

  const fieldBox =
    'flex h-14 items-center gap-3 rounded-full bg-white px-5 shadow-[0_8px_20px_rgba(120,80,0,0.16)] ' +
    'md:h-[52px] md:rounded-xl md:border md:border-white/15 md:bg-transparent md:px-4 md:shadow-none ' +
    'focus-within:ring-2 focus-within:ring-[#11121D] md:focus-within:ring-[#FFB703]';
  const inputCls =
    // The box around the input shows the focus ring, so the input's own outline is turned off.
    'min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[#11121D] no-focus-ring outline-none placeholder:text-[#8A8F9C] ' +
    'md:font-normal md:text-white md:placeholder:text-[#A9ADB8]';
  const labelCls = 'sr-only md:not-sr-only md:text-[13px] md:font-semibold md:text-[#C9CCD4]';

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#F7F6F2] text-[#11121D] md:bg-[#0E0F14] md:text-white">
      {/* phone background: yellow top + brush edge */}
      <div aria-hidden="true" className="md:hidden">
        <div className="absolute inset-x-0 top-0 h-[540px]" style={{ background: YELLOW }} />
        <svg
          className="absolute top-[536px] left-0 h-[150px] w-full"
          viewBox="0 0 390 150"
          preserveAspectRatio="none"
        >
          <path
            fill={YELLOW}
            d="M0 0H390V22L372 27L392 33L350 41L386 46L318 56L352 60L262 72L300 75L212 86L240 90L150 101L182 104L96 114L120 118L44 126L66 129L0 138Z"
          />
          <path fill={YELLOW} d="M196 104L330 86L332 90L200 109Z" />
          <path fill={YELLOW} d="M244 112L370 96L366 101L250 116Z" />
          <path fill={YELLOW} d="M18 140L120 128L118 132L22 145Z" />
          <path fill={YELLOW} d="M300 58L388 49L386 52L306 61Z" />
        </svg>
      </div>

      {/* desktop background: doodles + yellow wave */}
      <div aria-hidden="true" className="hidden md:block">
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: 'url(/doodles/login-doodle-grey.svg)',
            backgroundSize: '300px 282px',
          }}
        />
        <svg
          className="absolute inset-x-0 bottom-0 h-[46%] w-full"
          viewBox="0 0 1440 420"
          preserveAspectRatio="none"
        >
          <path
            fill={YELLOW}
            d="M0 300C180 240 360 70 620 60C860 50 980 230 1160 250C1300 266 1380 210 1440 190V420H0Z"
          />
          <path
            fill="#FFC633"
            opacity="0.55"
            d="M0 360C260 300 420 180 640 175C860 170 1000 300 1180 315C1310 326 1390 290 1440 270V420H0Z"
          />
        </svg>
      </div>

      <div className="relative mx-auto flex min-h-dvh max-w-[1240px] flex-col px-7 pt-[72px] pb-9 md:px-10 md:pt-8 md:pb-12">
        {/* desktop top bar */}
        <div className="hidden items-center gap-3 md:flex">
          <BrandLogo className="size-14" />
          <span className="text-xl font-extrabold">{t.brandName}</span>
        </div>

        <div className="flex flex-1 flex-col items-center md:flex-row md:flex-wrap md:items-center md:gap-[72px] md:py-14">
          <section className="flex w-full max-w-[400px] flex-col items-center md:max-w-[440px] md:items-stretch md:gap-7 md:rounded-3xl md:border md:border-white/10 md:bg-[#17181D] md:p-10 md:shadow-[0_24px_48px_rgba(0,0,0,0.35)]">
            {/* logo */}
            <BrandLogo className="size-40 md:size-28" />

            <div className="mt-5 flex flex-col items-center gap-2 text-center md:mt-0 md:items-start md:gap-1.5 md:text-left">
              <span className="text-xs font-extrabold tracking-[0.2em] uppercase md:hidden">
                {t.brandName}
              </span>
              <h1 className="m-0 text-4xl leading-tight font-extrabold md:text-[30px] md:tracking-tight">
                <span className="md:hidden">{t.loginWelcome}</span>
                <span className="hidden md:inline">{t.loginWelcomeBack}</span>
              </h1>
              <p className="m-0 text-base font-semibold text-[#3B2A00] md:text-[15px] md:font-normal md:text-[#A9ADB8]">
                <span className="md:hidden">{t.loginContinue}</span>
                <span className="hidden md:inline">{t.loginSubtitle}</span>
              </p>
            </div>

            <form
              className="mt-9 flex w-full flex-col gap-4 md:mt-0"
              onSubmit={onSubmit}
              noValidate
            >
              {signedOutForIdle && (
                <p
                  role="status"
                  className="m-0 rounded-xl bg-info-soft px-3 py-2 text-sm font-medium text-info"
                >
                  {t.sessionExpired}
                </p>
              )}
              {signedInWithoutAccess && (
                <p
                  role="alert"
                  className="m-0 rounded-xl bg-warning-soft px-3 py-2 text-sm font-medium text-warning"
                >
                  {t.noRestaurantAccess}
                </p>
              )}

              <div className="flex flex-col gap-2">
                <label htmlFor={emailId} className={labelCls}>
                  {t.email}
                </label>
                <div className={fieldBox}>
                  <IconMail />
                  <input
                    id={emailId}
                    type="email"
                    autoComplete="username"
                    inputMode="email"
                    placeholder={t.email}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errId : undefined}
                    required
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor={pwId} className={labelCls}>
                  {t.password}
                </label>
                <div className={`${fieldBox} pr-1.5 md:pr-1`}>
                  <IconLock />
                  <input
                    id={pwId}
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder={t.password}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? errId : undefined}
                    required
                    className={inputCls}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    aria-label={showPw ? t.hidePassword : t.showPassword}
                    aria-pressed={showPw}
                    className="grid size-11 flex-none place-items-center rounded-full bg-[#F4F1EA] text-[#3E4352] md:rounded-lg md:bg-transparent md:text-[#A9ADB8] md:hover:text-white"
                  >
                    {showPw ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                  </button>
                </div>
                {error && (
                  <p
                    id={errId}
                    role="alert"
                    className="m-0 px-5 text-sm font-semibold text-[#9B1C12] md:px-0 md:text-[#FF8A80]"
                  >
                    {error}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={busy}
                className="mt-3 grid size-[72px] place-items-center self-center rounded-full bg-[#11121D] shadow-[0_0_0_8px_rgba(255,255,255,0.30),0_14px_28px_rgba(17,18,29,0.35)] disabled:opacity-70 md:mt-2 md:h-[52px] md:w-full md:rounded-xl md:bg-[#FFB703] md:shadow-none md:hover:bg-[#FFC233]"
              >
                <span className="sr-only md:not-sr-only md:text-[15px] md:font-extrabold md:text-[#0E0F14]">
                  {t.signIn}
                </span>
                {busy ? (
                  <svg
                    className="animate-spin md:hidden"
                    width="24"
                    height="24"
                    viewBox="0 0 24 24"
                    fill="none"
                    aria-hidden="true"
                  >
                    <circle
                      cx="12"
                      cy="12"
                      r="9"
                      stroke={YELLOW}
                      strokeOpacity="0.3"
                      strokeWidth="3"
                    />
                    <path
                      d="M21 12a9 9 0 0 0-9-9"
                      stroke={YELLOW}
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                  </svg>
                ) : (
                  <svg
                    className="md:hidden"
                    width="26"
                    height="26"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke={YELLOW}
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M5 12h14M13 6l6 6-6 6" />
                  </svg>
                )}
              </button>
            </form>

            <p className="m-0 hidden border-t border-white/10 pt-5 text-[13px] text-[#8E93A1] md:block">
              {t.loginForWho}
            </p>
          </section>

          {/* desktop right side */}
          <div className="hidden min-w-[300px] flex-[1_1_420px] flex-col gap-7 md:flex">
            <div className="flex flex-col gap-1">
              <span className="text-[40px] leading-tight font-extrabold">{t.brandName}</span>
              <span className="text-[88px] leading-none font-extrabold tracking-[-2px]">
                {t.loginHeroTitle}
              </span>
            </div>
            <p className="m-0 self-start rounded-lg border border-white/10 bg-[#0E0F14]/[0.88] px-7 py-[18px] text-[30px] leading-tight font-extrabold shadow-[0_16px_36px_rgba(0,0,0,0.25)]">
              {t.loginHeroLine} <span style={{ color: YELLOW }}>{t.loginHeroLive}</span>
            </p>
            <ul className="m-0 flex list-none flex-wrap gap-2.5 p-0">
              {[t.loginChipOrders, t.loginChipCalls, t.loginChipBills, t.loginChipOffline].map(
                (c) => (
                  <li
                    key={c}
                    className="inline-flex h-10 items-center rounded-full border border-white/10 bg-[#0E0F14]/[0.88] px-4 text-sm font-bold"
                  >
                    {c}
                  </li>
                ),
              )}
            </ul>
          </div>
        </div>

        {/* phone footer */}
        <p className="m-0 mt-8 flex items-center justify-center gap-2 text-[13px] font-semibold text-[#5B6072] md:hidden">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
          </svg>
          {t.loginForWho}
        </p>
      </div>
    </main>
  );
}

/** Tap Thali logo, shown exactly as the file is (no ring, no crop): public/images/logo.png */
function BrandLogo({ className }: { className: string }) {
  return (
    <img
      src="/images/logo.png"
      alt=""
      draggable={false}
      className={`object-contain ${className}`}
    />
  );
}

function IconMail() {
  return (
    <svg
      className="flex-none text-[#11121D] md:text-[#A9ADB8]"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </svg>
  );
}

function IconLock() {
  return (
    <svg
      className="flex-none text-[#11121D] md:text-[#A9ADB8]"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}
