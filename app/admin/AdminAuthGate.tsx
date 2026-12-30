"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createBrowserSupabase } from "@/app/_lib/supabaseBrowser";
import type { Session } from "@supabase/supabase-js";

interface AdminAuthGateProps {
  children: React.ReactNode;
  /** True when the server found a valid admin cookie and so sent the page */
  serverAuthed: boolean;
}

type CheckResult =
  | { ok: true }
  | { otp: true; email: string }
  | { ok: false; error: string };

/** Ask the server whether this browser is already past 2FA for the current token. */
async function checkSession(token: string | null): Promise<CheckResult> {
  if (!token) {
    await fetch("/api/admin/session", { method: "DELETE" });
    return { ok: true };
  }
  const res = await fetch("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken: token, action: "check" }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok && data?.otpRequired) return { otp: true, email: data.email ?? "your email" };
  if (res.ok) return { ok: true };
  return { ok: false, error: data?.error ?? "Authorization failed." };
}

async function postSession(token: string, action: "request" | "verify", code?: string) {
  const res = await fetch("/api/admin/session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accessToken: token, action, ...(code ? { code } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data } as const;
}

function ChangePasswordForm({ supabase }: { supabase: ReturnType<typeof createBrowserSupabase> }) {
  const [open, setOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (newPassword.length < 8) {
      setMsg({ ok: false, text: "Password must be at least 8 characters." });
      return;
    }
    if (newPassword !== confirm) {
      setMsg({ ok: false, text: "Passwords do not match." });
      return;
    }
    setPending(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    setPending(false);
    if (error) {
      setMsg({ ok: false, text: error.message });
    } else {
      setMsg({ ok: true, text: "Password changed." });
      setNewPassword("");
      setConfirm("");
      setOpen(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-base text-muted-foreground hover:text-foreground transition-colors"
      >
        Change password
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex items-center gap-2 flex-wrap">
      <input
        type="password"
        placeholder="New password"
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        required
        minLength={8}
        className="rounded-md border border-muted bg-background px-2 py-1 text-base w-36 focus:outline-none focus:border-foreground"
      />
      <input
        type="password"
        placeholder="Confirm"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        required
        className="rounded-md border border-muted bg-background px-2 py-1 text-base w-28 focus:outline-none focus:border-foreground"
      />
      <button
        type="submit"
        disabled={pending}
        className="text-base text-foreground hover:opacity-70 transition-opacity disabled:opacity-50"
      >
        {pending ? "Saving…" : "Save"}
      </button>
      <button
        type="button"
        onClick={() => { setOpen(false); setMsg(null); }}
        className="text-base text-muted-foreground hover:text-foreground transition-colors"
      >
        Cancel
      </button>
      {msg && (
        <span className={`text-base ${msg.ok ? "text-green-700" : "text-red-600"}`}>
          {msg.text}
        </span>
      )}
    </form>
  );
}

type Stage = "loading" | "anon" | "otp" | "authed";

export default function AdminAuthGate({ children, serverAuthed }: AdminAuthGateProps) {
  const supabase = useMemo(() => createBrowserSupabase(), []);
  const router = useRouter();
  const refreshedForToken = useRef<string | null>(null);
  const serverAuthedRef = useRef(serverAuthed);
  useEffect(() => {
    serverAuthedRef.current = serverAuthed;
  }, [serverAuthed]);

  // Once the admin cookie is set, ask the server for the page it held back.
  // Only once per token, so a server that still refuses can't cause a loop.
  function loadPageAfterLogin(token: string) {
    if (serverAuthedRef.current || refreshedForToken.current === token) return;
    refreshedForToken.current = token;
    router.refresh();
  }

  const [session, setSession] = useState<Session | null>(null);
  const [stage, setStage] = useState<Stage>("loading");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  // 2FA step state
  const [otpEmail, setOtpEmail] = useState("your email");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let initialized = false;

    async function apply(nextSession: Session | null) {
      setSession(nextSession);
      if (!nextSession) {
        await checkSession(null);
        if (!active) return;
        setStage("anon");
        return;
      }
      const result = await checkSession(nextSession.access_token);
      if (!active) return;
      if ("otp" in result) {
        setOtpEmail(result.email);
        setOtpSent(false);
        setOtpCode("");
        setOtpError(null);
        setStage("otp");
      } else if (result.ok) {
        setStage("authed");
        loadPageAfterLogin(nextSession.access_token);
      } else {
        setError(result.error);
        await supabase.auth.signOut();
        setSession(null);
        setStage("anon");
      }
    }

    async function init() {
      // getSession can hand back a stale token from localStorage; refresh first.
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (!active) return;
      await apply(refreshed.session ?? null);
      initialized = true;
    }

    init();

    const { data: listener } = supabase.auth.onAuthStateChange(async (_event, nextSession) => {
      if (!initialized) return;
      await apply(nextSession);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
    // loadPageAfterLogin only reads refs and the stable router
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    if (signInError) setError(signInError.message);
    // Success is handled by onAuthStateChange → apply().
  }

  async function freshToken(): Promise<string | null> {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  }

  async function handleRequestCode() {
    setOtpBusy(true);
    setOtpError(null);
    const token = await freshToken();
    if (!token) { setOtpBusy(false); setOtpError("Your session expired. Please sign in again."); return; }
    const { ok, data } = await postSession(token, "request");
    setOtpBusy(false);
    if (ok) {
      setOtpSent(true);
      if (data?.email) setOtpEmail(data.email);
    } else {
      setOtpError(data?.error ?? "Could not send the code.");
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setOtpBusy(true);
    setOtpError(null);
    const token = await freshToken();
    if (!token) { setOtpBusy(false); setOtpError("Your session expired. Please sign in again."); return; }
    const { ok, data } = await postSession(token, "verify", otpCode.trim());
    setOtpBusy(false);
    if (ok) {
      setStage("authed");
      loadPageAfterLogin(token);
    } else {
      setOtpError(data?.error ?? "Incorrect code.");
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    await fetch("/api/admin/session", { method: "DELETE" });
    refreshedForToken.current = null;
    router.refresh();
  }

  if (stage === "loading") {
    return (
      <div className="min-h-screen bg-background text-foreground px-6 py-32">
        <div className="max-w-md mx-auto text-lg text-muted-foreground">Loading…</div>
      </div>
    );
  }

  if (stage === "anon") {
    return (
      <div className="min-h-screen bg-background text-foreground px-6 py-16">
        <div className="max-w-md mx-auto space-y-6">
          <div>
            <h1 className="text-3xl tracking-tight">ADMIN LOGIN</h1>
            <p className="text-base text-muted-foreground">Sign in to access admin tools.</p>
          </div>

          {error && (
            <div className="rounded-md border border-red-400 bg-red-50 px-4 py-3 text-red-700 text-base">
              {error}
            </div>
          )}

          <form className="space-y-4" onSubmit={handleSignIn}>
            <label className="block">
              <span className="text-base font-medium">Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base"
              />
            </label>
            <label className="block">
              <span className="text-base font-medium">Password</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-base"
              />
            </label>
            <button
              type="submit"
              className="w-full rounded-md bg-foreground px-4 py-2.5 text-base font-medium text-background transition-opacity hover:opacity-90"
            >
              Sign in
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (stage === "otp") {
    return (
      <div className="min-h-screen bg-background text-foreground px-6 py-16">
        <div className="max-w-md mx-auto space-y-6">
          <div>
            <h1 className="text-3xl tracking-tight">ONE MORE STEP</h1>
            <p className="text-base text-muted-foreground">
              For your security, confirm it&apos;s you with a one-time code sent to {otpEmail}.
            </p>
          </div>

          {otpError && (
            <div className="rounded-md border border-red-400 bg-red-50 px-4 py-3 text-red-700 text-base">
              {otpError}
            </div>
          )}

          {!otpSent ? (
            <button
              type="button"
              onClick={handleRequestCode}
              disabled={otpBusy}
              className="w-full rounded-md bg-foreground px-4 py-2.5 text-base font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {otpBusy ? "Sending…" : "Email me a code"}
            </button>
          ) : (
            <form className="space-y-4" onSubmit={handleVerifyCode}>
              <label className="block">
                <span className="text-base font-medium">Enter the 6-digit code</span>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 block w-full rounded-md border border-muted bg-background px-3 py-2 text-lg tracking-[0.4em]"
                />
              </label>
              <button
                type="submit"
                disabled={otpBusy}
                className="w-full rounded-md bg-foreground px-4 py-2.5 text-base font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {otpBusy ? "Checking…" : "Verify"}
              </button>
              <button
                type="button"
                onClick={handleRequestCode}
                disabled={otpBusy}
                className="w-full text-base text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                Resend code
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={handleSignOut}
            className="text-base text-muted-foreground hover:text-foreground transition-colors"
          >
            Cancel
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background text-foreground flex py-4 pt-16 flex-col">
      <div className="flex items-center justify-between gap-4 flex-wrap px-6 text-base text-muted-foreground">
        <span>Signed in as {session?.user.email}</span>
        <div className="flex items-center gap-4 flex-wrap">
          <ChangePasswordForm supabase={supabase} />
          <button
            type="button"
            onClick={handleSignOut}
            className="text-foreground hover:text-muted-foreground transition-colors"
          >
            Sign out
          </button>
        </div>
      </div>
      <div className="flex-1">{children}</div>
    </div>
  );
}
