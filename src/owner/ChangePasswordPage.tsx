import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { fieldErrors, passwordSchema } from '../lib/validation';
import { IconEye, IconEyeOff, useToast } from '../ui';

/*
 * "Set your own password" — same look as the login page:
 * phone = yellow top with a brush edge; desktop = dark doodles, yellow wave, calm card.
 * Shown on first login with a temporary password (forced) and from the old /password link.
 */

const YELLOW = '#FFB703';

export function ChangePasswordPage({ forced = false }: { forced?: boolean }) {
  const { changePassword, signOut, staff, session } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const pwId = useId();
  const cfId = useId();

  // live checklist, so the owner sees what is missing while typing
  const rules = [
    { ok: password.length >= 10, label: t.pwRuleLength },
    { ok: /[A-Za-z]/.test(password), label: t.pwRuleLetter },
    { ok: /[0-9]/.test(password), label: t.pwRuleNumber },
    { ok: confirm.length > 0 && password === confirm, label: t.pwRuleMatch },
  ];

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = passwordSchema.safeParse({ password, confirm });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await changePassword(parsed.data.password);
      toast.show(t.passwordChanged);
      navigate(staff ? '/owner' : '/admin', { replace: true });
    } catch (err) {
      setErrors({ password: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  const fieldBox =
    'flex h-14 items-center gap-3 rounded-full bg-white px-5 shadow-[0_8px_20px_rgba(120,80,0,0.16)] ' +
    'md:h-[52px] md:rounded-xl md:border md:border-white/15 md:bg-transparent md:px-4 md:shadow-none ' +
    'focus-within:ring-2 focus-within:ring-[#11121D] md:focus-within:ring-[#FFB703]';
  const inputCls =
    'min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[#11121D] no-focus-ring outline-none placeholder:text-[#8A8F9C] ' +
    'md:font-normal md:text-white md:placeholder:text-[#A9ADB8]';
  const labelCls = 'sr-only md:not-sr-only md:text-[13px] md:font-semibold md:text-[#C9CCD4]';
  const errCls = 'm-0 px-5 text-sm font-semibold text-[#9B1C12] md:px-0 md:text-[#FF8A80]';

  return (
    <main className="relative min-h-dvh overflow-hidden bg-[#F7F6F2] text-[#11121D] md:bg-[#0E0F14] md:text-white">
      {/* phone background: yellow top + brush edge */}
      <div aria-hidden="true" className="md:hidden">
        <div className="absolute inset-x-0 top-0 h-[430px]" style={{ background: YELLOW }} />
        <svg
          className="absolute top-[426px] left-0 h-[130px] w-full"
          viewBox="0 0 390 150"
          preserveAspectRatio="none"
        >
          <path
            fill={YELLOW}
            d="M0 0H390V22L372 27L392 33L350 41L386 46L318 56L352 60L262 72L300 75L212 86L240 90L150 101L182 104L96 114L120 118L44 126L66 129L0 138Z"
          />
          <path fill={YELLOW} d="M196 104L330 86L332 90L200 109Z" />
          <path fill={YELLOW} d="M18 140L120 128L118 132L22 145Z" />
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
          className="absolute inset-x-0 bottom-0 h-[42%] w-full"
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

      <div className="relative mx-auto flex min-h-dvh max-w-[1240px] flex-col items-center px-7 pt-14 pb-9 md:justify-center md:px-10 md:py-12">
        <section className="flex w-full max-w-[400px] flex-col items-center md:max-w-[460px] md:items-stretch md:gap-6 md:rounded-3xl md:border md:border-white/10 md:bg-[#17181D] md:p-10 md:shadow-[0_24px_48px_rgba(0,0,0,0.35)]">
          {/* key badge: white circle on phone, yellow square on desktop */}
          <span
            aria-hidden="true"
            className="grid size-[84px] place-items-center rounded-full bg-white shadow-[0_0_0_8px_rgba(255,255,255,0.35),0_14px_30px_rgba(120,80,0,0.25)] md:hidden"
          >
            <KeyIcon size={40} />
          </span>
          <span
            aria-hidden="true"
            className="hidden size-12 place-items-center rounded-xl md:grid"
            style={{ background: YELLOW }}
          >
            <KeyIcon size={24} />
          </span>

          <div className="mt-5 flex flex-col items-center gap-2 text-center md:mt-0 md:items-start md:gap-1.5 md:text-left">
            <span className="text-xs font-extrabold tracking-[0.2em] uppercase md:hidden">
              {t.brandName}
            </span>
            <h1 className="m-0 text-[32px] leading-tight font-extrabold md:text-[28px] md:tracking-tight">
              {forced ? t.setOwnPasswordTitle : t.changePassword}
            </h1>
            <p className="m-0 text-[15px] font-semibold text-[#3B2A00] md:font-normal md:text-[#A9ADB8]">
              {forced ? t.setOwnPasswordBody : t.changePasswordPlain}
            </p>
            {session?.user.email && (
              <p className="m-0 mt-1 inline-flex items-center gap-2 rounded-full bg-white/70 px-3 py-1 text-[13px] font-bold text-[#3B2A00] md:bg-white/[0.06] md:text-[#E4E6EC]">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full"
                  style={{ background: '#22A55B' }}
                />
                {session.user.email}
              </p>
            )}
          </div>

          <form className="mt-8 flex w-full flex-col gap-4 md:mt-0" onSubmit={onSubmit} noValidate>
            <div className="flex flex-col gap-2">
              <label htmlFor={pwId} className={labelCls}>
                {t.newPassword}
              </label>
              <div className={`${fieldBox} pr-1.5 md:pr-1`}>
                <LockIcon />
                <input
                  id={pwId}
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={t.newPassword}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={errors.password ? true : undefined}
                  className={inputCls}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? t.hidePassword : t.showPassword}
                  aria-pressed={show}
                  className="grid size-11 flex-none place-items-center rounded-full bg-[#F4F1EA] text-[#3E4352] md:rounded-lg md:bg-transparent md:text-[#A9ADB8] md:hover:text-white"
                >
                  {show ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                </button>
              </div>
              {errors.password && (
                <p role="alert" className={errCls}>
                  {errors.password}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <label htmlFor={cfId} className={labelCls}>
                {t.confirmPassword}
              </label>
              <div className={fieldBox}>
                <LockIcon />
                <input
                  id={cfId}
                  type={show ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder={t.confirmPassword}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  aria-invalid={errors.confirm ? true : undefined}
                  className={inputCls}
                />
              </div>
              {errors.confirm && (
                <p role="alert" className={errCls}>
                  {errors.confirm}
                </p>
              )}
            </div>

            {/* live checklist */}
            <ul className="m-0 grid list-none grid-cols-2 gap-2 rounded-2xl bg-white/70 p-3 md:bg-white/[0.04]">
              {rules.map((r) => (
                <li
                  key={r.label}
                  className={`flex items-center gap-2 text-[13px] font-bold ${
                    r.ok ? 'text-[#1E7A44] md:text-[#5BD08A]' : 'text-[#6B6F7C] md:text-[#8E93A1]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`grid size-5 flex-none place-items-center rounded-full text-[11px] ${
                      r.ok ? 'bg-[#22A55B] text-white' : 'border border-current text-transparent'
                    }`}
                  >
                    ✓
                  </span>
                  {r.label}
                  <span className="sr-only">{r.ok ? ' ✓' : ''}</span>
                </li>
              ))}
            </ul>

            <button
              type="submit"
              disabled={busy}
              className="mt-2 flex h-14 w-full items-center justify-center gap-2 rounded-full bg-[#11121D] text-[15px] font-extrabold text-white shadow-[0_14px_28px_rgba(17,18,29,0.3)] disabled:opacity-70 md:h-[52px] md:rounded-xl md:bg-[#FFB703] md:text-[#0E0F14] md:shadow-none md:hover:bg-[#FFC233]"
            >
              {busy ? (
                <svg
                  className="animate-spin"
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle
                    cx="12"
                    cy="12"
                    r="9"
                    stroke="currentColor"
                    strokeOpacity="0.3"
                    strokeWidth="3"
                  />
                  <path
                    d="M21 12a9 9 0 0 0-9-9"
                    stroke="currentColor"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              ) : null}
              {t.savePasswordContinue}
            </button>

            <button
              type="button"
              onClick={() => (forced ? void signOut() : navigate(-1))}
              className="min-h-11 self-center rounded-full px-4 text-sm font-bold text-[#5B3A00] md:text-[#A9ADB8] md:hover:text-white"
            >
              {forced ? t.signOut : t.cancel}
            </button>
          </form>

          <p className="m-0 mt-4 flex items-center justify-center gap-2 text-[13px] font-semibold text-[#5B6072] md:mt-0 md:justify-start md:border-t md:border-white/10 md:pt-5 md:text-[#8E93A1]">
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
            {t.passwordPrivateNote}
          </p>
        </section>
      </div>
    </main>
  );
}

function KeyIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="#11121D"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="8" cy="15" r="4" />
      <path d="M10.8 12.2 20 3M16.5 6.5l2.5 2.5M14 9l2 2" />
    </svg>
  );
}

function LockIcon() {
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
