import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session } from '@supabase/supabase-js';
import { isNetworkError, readJson, writeJson } from './net';
import { getSupabase } from './supabase';
import type { StaffRow } from './types';

/** Owner/staff/admin login state. Customers never use this (they are anonymous, step 3). */

export const IDLE_LIMIT_MS = 12 * 60 * 60 * 1000; // sign out after 12 hours without any use
const LAST_ACTIVE_KEY = 'to.lastActive';

type Status = 'loading' | 'signedOut' | 'ready';

interface AuthState {
  status: Status;
  session: Session | null;
  staff: StaffRow | null;
  isAdmin: boolean;
  signedOutForIdle: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  changePassword: (password: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

function readLastActive(): number {
  try {
    return Number(localStorage.getItem(LAST_ACTIVE_KEY) ?? 0);
  } catch {
    return 0;
  }
}
function writeLastActive(ts: number) {
  try {
    localStorage.setItem(LAST_ACTIVE_KEY, String(ts));
  } catch {
    /* private mode: ignore */
  }
}

export function isIdleExpired(lastActive: number, now: number, limit = IDLE_LIMIT_MS): boolean {
  return lastActive > 0 && now - lastActive > limit;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const supabase = getSupabase();
  const [status, setStatus] = useState<Status>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [staff, setStaff] = useState<StaffRow | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [signedOutForIdle, setSignedOutForIdle] = useState(false);
  const loadedFor = useRef<string | null>(null);

  const loadProfile = useCallback(
    async (s: Session | null) => {
      if (!s || s.user.is_anonymous) {
        loadedFor.current = null;
        setStaff(null);
        setIsAdmin(false);
        setSession(null);
        setStatus('signedOut');
        return;
      }
      setSession(s);
      const uid = s.user.id;
      const cacheKey = `to.profile.${uid}`;
      const [staffRes, adminRes] = await Promise.all([
        supabase.from('staff').select('*').eq('user_id', uid).maybeSingle(),
        supabase.from('platform_admins').select('user_id').eq('user_id', uid).maybeSingle(),
      ]);
      let staffRow = (staffRes.data as StaffRow | null) ?? null;
      let admin = Boolean(adminRes.data);
      if (staffRes.error || adminRes.error) {
        // No internet: open with the profile saved last time (the database still checks every action).
        const cached = readJson<{ staff: StaffRow | null; admin: boolean }>(cacheKey);
        if (cached && isNetworkError(staffRes.error ?? adminRes.error)) {
          staffRow = cached.staff;
          admin = cached.admin;
        }
      } else {
        writeJson(cacheKey, { staff: staffRow, admin });
      }
      loadedFor.current = uid;
      setStaff(staffRow);
      setIsAdmin(admin);
      setStatus('ready');
    },
    [supabase],
  );

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      if (data.session && isIdleExpired(readLastActive(), Date.now())) {
        await supabase.auth.signOut();
        setSignedOutForIdle(true);
        await loadProfile(null);
        return;
      }
      await loadProfile(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_OUT') void loadProfile(null);
      else if (event === 'SIGNED_IN' && s && loadedFor.current !== s.user.id) void loadProfile(s);
      else if (s) setSession(s);
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, loadProfile]);

  // Idle timeout: remember the last tap/key; sign out when it is too old.
  useEffect(() => {
    if (status !== 'ready') return;
    const mark = () => writeLastActive(Date.now());
    mark();
    const events = ['pointerdown', 'keydown'] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const timer = window.setInterval(async () => {
      if (isIdleExpired(readLastActive(), Date.now())) {
        await supabase.auth.signOut();
        setSignedOutForIdle(true);
      }
    }, 60_000);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark));
      window.clearInterval(timer);
    };
  }, [status, supabase]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setSignedOutForIdle(false);
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      writeLastActive(Date.now());
      await loadProfile(data.session);
    },
    [supabase, loadProfile],
  );

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    await loadProfile(null);
  }, [supabase, loadProfile]);

  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    await loadProfile(data.session);
  }, [supabase, loadProfile]);

  const changePassword = useCallback(
    async (password: string) => {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      const { error: rpcError } = await supabase.rpc('staff_mark_password_changed');
      if (rpcError) throw rpcError;
      await refreshProfile();
    },
    [supabase, refreshProfile],
  );

  const value = useMemo<AuthState>(
    () => ({
      status,
      session,
      staff,
      isAdmin,
      signedOutForIdle,
      signIn,
      signOut,
      changePassword,
      refreshProfile,
    }),
    [
      status,
      session,
      staff,
      isAdmin,
      signedOutForIdle,
      signIn,
      signOut,
      changePassword,
      refreshProfile,
    ],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
