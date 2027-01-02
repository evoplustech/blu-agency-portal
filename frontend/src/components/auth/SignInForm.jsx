import { useState } from "react";
import { useSignIn } from "@clerk/react/legacy";
import { useAuth, useClerk } from "@clerk/react";
import { Navigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { inputCls } from "@/components/bits";

const GoogleMark = () => (
  <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden="true">
    <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.6 30.2.5 24 .5 14.6.5 6.5 5.9 2.6 13.8l7.8 6c1.9-5.8 7.3-10.3 13.6-10.3z" />
    <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.9 7.2l7.6 5.9c4.4-4.1 7.1-10.2 7.1-17.6z" />
    <path fill="#FBBC05" d="M10.4 28.2a14.6 14.6 0 0 1 0-8.4l-7.8-6a23.6 23.6 0 0 0 0 20.4l7.8-6z" />
    <path fill="#34A853" d="M24 47.5c6.2 0 11.5-2 15.4-5.6l-7.6-5.9c-2.1 1.4-4.8 2.3-7.8 2.3-6.3 0-11.7-4.5-13.6-10.3l-7.8 6C6.5 42.1 14.6 47.5 24 47.5z" />
  </svg>
);

const linkCls = "text-sm font-medium text-[#13306B] underline-offset-2 hover:underline";
const msg = (e) => e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || e?.message || "Something went wrong. Try again.";

export default function SignInForm() {
  const { isLoaded, signIn, setActive } = useSignIn();
  const { isLoaded: authLoaded, isSignedIn } = useAuth();
  const clerk = useClerk();
  const [step, setStep] = useState("start");      // start | code | reset | reset_code
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [code, setCode] = useState("");
  const [codeKind, setCodeKind] = useState("first");
  const [show, setShow] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const finish = async (res) => {
    if (res.status === "complete") {
      await setActive({ session: res.createdSessionId, navigate: () => window.location.assign("/") });
      return true;
    }
    return false;
  };

  // Clerk refuses signIn.create while this browser still has a session attached.
  // A live session means the user is already authorised: send them to the dashboard.
  // A leftover one (signed out elsewhere, expired) is cleared so a fresh sign-in works.
  const createSignIn = async (params) => {
    if (clerk.session) {
      window.location.assign("/");
      return null;
    }
    try {
      return await signIn.create(params);
    } catch (e) {
      const code = e?.errors?.[0]?.code || "";
      if (!/already_signed_in|session_exists/i.test(code) && !/already signed in/i.test(msg(e))) throw e;
      if (clerk.session) {
        window.location.assign("/");
        return null;
      }
      await Promise.all((clerk.client?.sessions || []).map((s) => s.remove().catch(() => {})));
      return await signIn.create(params);
    }
  };

  // Clerk may still want an emailed code (new device, or a second factor): keep that check.
  const askForCode = async (res) => {
    const first = (res.supportedFirstFactors || []).find((f) => f.strategy === "email_code");
    const second = (res.supportedSecondFactors || []).find((f) => f.strategy === "email_code");
    if (["needs_second_factor", "needs_client_trust"].includes(res.status) && second) {
      await signIn.prepareSecondFactor({ strategy: "email_code" });
      setCodeKind("second");
      setNote("New device: enter the six-digit code we emailed you to finish signing in.");
    } else if (first) {
      await signIn.prepareFirstFactor({ strategy: "email_code", emailAddressId: first.emailAddressId });
      setCodeKind("first");
      setNote(`We emailed a six-digit code to ${identifier}.`);
    } else if (["needs_second_factor", "needs_client_trust"].includes(res.status)) {
      setError("This account needs its authenticator app to finish signing in. Use Continue with Google, or contact BluBridge.");
      return;
    } else {
      setError("Email code sign-in is switched off for this workspace. Use your password, 'Forgot or set password', or Continue with Google.");
      return;
    }
    setCode("");
    setStep("code");
  };

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(msg(e));
    }
    setBusy(false);
  };

  const withGoogle = () => run(() => signIn.authenticateWithRedirect({
    strategy: "oauth_google", redirectUrl: "/sign-in/sso-callback", redirectUrlComplete: "/",
  }));

  const withPassword = () => run(async () => {
    if (!identifier.includes("@")) {
      setError("Sign in with your email address. Usernames are not enabled for this workspace.");
      return;
    }
    const res = await createSignIn({ identifier: identifier.trim(), password });
    if (res && !(await finish(res))) await askForCode(res);
  });

  const withEmailCode = () => run(async () => {
    const res = await createSignIn({ identifier: identifier.trim() });
    if (res) await askForCode(res);
  });

  const submitCode = () => run(async () => {
    const strategy = "email_code";
    const res = codeKind === "second"
      ? await signIn.attemptSecondFactor({ strategy, code: code.trim() })
      : await signIn.attemptFirstFactor({ strategy, code: code.trim() });
    // A correct code can still leave another required step (new device, second factor): continue it.
    if (!(await finish(res))) await askForCode(res);
  });

  const startReset = () => run(async () => {
    const res = await createSignIn({ strategy: "reset_password_email_code", identifier: identifier.trim() });
    if (!res) return;
    setCode("");
    setNewPassword("");
    setNote(`We emailed a six-digit code to ${identifier}. Enter it with the password you want to use.`);
    setStep("reset_code");
  });

  const submitReset = () => run(async () => {
    const res = await signIn.attemptFirstFactor({ strategy: "reset_password_email_code", code: code.trim(), password: newPassword });
    if (!(await finish(res))) await askForCode(res);
  });

  // Already signed in: no error screen, just open the dashboard.
  if (authLoaded && isSignedIn) return <Navigate to="/" replace />;
  if (!isLoaded || !authLoaded) return <p className="text-sm text-slate-500">Loading…</p>;

  const Err = error ? <p data-testid="signin-error" className="text-sm font-medium text-rose-700">{error}</p> : null;
  const Note = note && !error ? <p data-testid="signin-note" className="text-sm text-slate-600">{note}</p> : null;

  if (step === "code" || step === "reset_code") {
    const resetting = step === "reset_code";
    return (
      <form data-testid="signin-code-step" className="space-y-4" onSubmit={(e) => { e.preventDefault(); resetting ? submitReset() : submitCode(); }}>
        {Note}
        <label className="block text-sm font-medium text-[#0F1D3D]" htmlFor="bb-code">Six-digit code</label>
        <input id="bb-code" data-testid="signin-code-input" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          className={`${inputCls} tracking-[0.5em]`} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} />
        {resetting && (
          <div>
            <label className="block text-sm font-medium text-[#0F1D3D]" htmlFor="bb-newpw">New password</label>
            <input id="bb-newpw" data-testid="signin-new-password-input" type="password" autoComplete="new-password" className={`${inputCls} mt-1.5`}
              placeholder="At least 8 characters" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
        )}
        {Err}
        <Button data-testid="signin-code-submit" type="submit" disabled={busy || code.trim().length < 6 || (resetting && newPassword.length < 8)}
          className="h-11 w-full bg-[#0B1B3C] text-[15px] font-semibold hover:bg-[#15295A]">
          {resetting ? "Set password and sign in" : "Verify and sign in"}
        </Button>
        <button type="button" data-testid="signin-code-back" className={linkCls} onClick={() => { setStep("start"); setNote(""); setError(""); }}>
          Use a different sign-in option
        </button>
      </form>
    );
  }

  if (step === "reset") {
    return (
      <form data-testid="signin-reset-step" className="space-y-4" onSubmit={(e) => { e.preventDefault(); startReset(); }}>
        <p className="text-sm text-slate-600">Enter your email address and we will send a code so you can set a new password.</p>
        <label className="block text-sm font-medium text-[#0F1D3D]" htmlFor="bb-reset-email">Email address</label>
        <input id="bb-reset-email" data-testid="signin-reset-email-input" type="email" autoComplete="email" className={inputCls}
          placeholder="Enter your email address" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        {Err}
        <Button data-testid="signin-reset-submit" type="submit" disabled={busy || !identifier.trim()}
          className="h-11 w-full bg-[#0B1B3C] text-[15px] font-semibold hover:bg-[#15295A]">Email me a code</Button>
        <button type="button" data-testid="signin-reset-back" className={linkCls} onClick={() => { setStep("start"); setError(""); }}>Back to sign in</button>
      </form>
    );
  }

  return (
    <div data-testid="signin-start-step" className="space-y-5">
      <Button type="button" variant="outline" data-testid="signin-google-button" disabled={busy} onClick={withGoogle}
        className="h-11 w-full gap-2.5 rounded-lg border-[#CFC8B9] bg-[#FFFDF7] text-[15px] font-medium text-[#0F1D3D] hover:bg-[#F3EFE7]">
        <GoogleMark /> Continue with Google
      </Button>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-[#DED8CC]" />
        <span className="text-xs uppercase tracking-widest text-slate-400">or</span>
        <span className="h-px flex-1 bg-[#DED8CC]" />
      </div>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); withPassword(); }}>
        <div>
          <label className="block text-sm font-medium text-[#0F1D3D]" htmlFor="bb-identifier">Email address or username</label>
          <input id="bb-identifier" data-testid="signin-identifier-input" type="text" autoComplete="username" className={`${inputCls} mt-1.5`}
            placeholder="Enter your email address" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#0F1D3D]" htmlFor="bb-password">Password</label>
          <div className="relative mt-1.5">
            <input id="bb-password" data-testid="signin-password-input" type={show ? "text" : "password"} autoComplete="current-password"
              className={`${inputCls} pr-11`} placeholder="Enter your password" value={password} onChange={(e) => setPassword(e.target.value)} />
            <button type="button" data-testid="signin-password-toggle" aria-label={show ? "Hide password" : "Show password"}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500 hover:text-[#0F1D3D]" onClick={() => setShow(!show)}>
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>
        {Err}
        {Note}
        <Button data-testid="signin-submit-button" type="submit" disabled={busy || !identifier.trim() || !password}
          className="h-11 w-full bg-[#0B1B3C] text-[15px] font-semibold hover:bg-[#15295A]">Sign in</Button>
      </form>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E1D6] pt-4">
        <button type="button" data-testid="signin-email-code-button" className={linkCls} disabled={busy}
          onClick={() => (identifier.trim() ? withEmailCode() : setError("Enter your email address first, then ask for a code."))}>
          Sign in with an email code
        </button>
        <button type="button" data-testid="signin-forgot-button" className={linkCls} onClick={() => { setStep("reset"); setError(""); }}>
          Forgot or set password
        </button>
      </div>
    </div>
  );
}
