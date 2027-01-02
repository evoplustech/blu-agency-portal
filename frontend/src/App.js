import { useEffect, useRef, useState } from "react";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate, useParams, useNavigate, Link } from "react-router-dom";
import { Show, SignUp, AuthenticateWithRedirectCallback, useAuth, useClerk } from "@clerk/react";
import { Toaster } from "@/components/ui/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import ClerkAuthProvider from "@/components/auth/ClerkAuthProvider";
import SignInForm from "@/components/auth/SignInForm";
import { MeContext, useApi, useGet, fmt } from "@/lib/api";
import { API_BASE } from "@/lib/backend";
import { inputCls } from "@/components/bits";
import Shell from "@/components/Shell";
import Dashboard from "@/pages/Dashboard";
import Agencies from "@/pages/Agencies";
import { Campaigns, CampaignDetail } from "@/pages/Campaigns";
import Accounts from "@/pages/Accounts";
import SlotsPage from "@/pages/SlotsPage";
import SlotDetail from "@/pages/SlotDetail";
import Workspace from "@/pages/Workspace";
import Settings from "@/pages/Settings";

const INVITE_KEY = "bb_invite_token";

const BRAND_NAVY = "#04123A";

// Subtle connected-accounts network, drawn once as static SVG (no animation).
const NetworkBackdrop = () => (
  <svg aria-hidden="true" viewBox="0 0 600 600" className="pointer-events-none absolute inset-0 h-full w-full opacity-[0.22]" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="bb-glow" cx="30%" cy="35%" r="70%">
        <stop offset="0%" stopColor="#2563EB" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#04123A" stopOpacity="0" />
      </radialGradient>
    </defs>
    <rect width="600" height="600" fill="url(#bb-glow)" />
    <g stroke="#93B4FF" strokeWidth="0.7" strokeOpacity="0.5" fill="none">
      <path d="M90 140 L230 90 L360 170 L470 120" />
      <path d="M90 140 L160 280 L230 90" />
      <path d="M160 280 L300 330 L360 170" />
      <path d="M300 330 L420 420 L470 120" />
      <path d="M160 280 L120 450 L280 500" />
      <path d="M280 500 L420 420" />
      <path d="M470 120 L540 260 L420 420" />
    </g>
    <g fill="#BFD3FF">
      {[[90, 140, 4], [230, 90, 3], [360, 170, 4.5], [470, 120, 3], [160, 280, 5], [300, 330, 3.5],
        [420, 420, 4], [120, 450, 3], [280, 500, 4.5], [540, 260, 3]].map(([cx, cy, r]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fillOpacity="0.85" />
      ))}
    </g>
  </svg>
);

const AuthFrame = ({ children }) => (
  <div data-testid="auth-container" className="grid min-h-screen bg-[#E8E4DC] lg:grid-cols-[1.05fr_1fr]">
    <aside className="relative hidden flex-col overflow-hidden px-14 py-12 text-slate-100 lg:flex" style={{ backgroundColor: BRAND_NAVY }}>
      <NetworkBackdrop />
      <img src="/blubridge-logo-white.svg" alt="BluBridge" data-testid="auth-logo-dark" className="relative h-7 w-auto self-start" />
      <div className="relative mt-auto max-w-lg">
        <h1 className="text-4xl font-semibold leading-[1.15] tracking-tight text-white xl:text-5xl">Manage your campaigns in one place.</h1>
        <p className="mt-5 text-base leading-relaxed text-slate-300">Review accounts, approve content, and track published posts from a single dashboard.</p>
      </div>
    </aside>
    <main className="flex items-center justify-center px-5 py-12 sm:px-10">{children}</main>
  </div>
);

const clerkCard = {
  elements: {
    rootBox: "w-full",
    cardBox: "w-full shadow-none border-0",
    card: "w-full bg-transparent shadow-none p-0 gap-5",
    header: "hidden",
    footer: "bg-transparent",
    socialButtonsBlockButton: "h-11 rounded-lg border-[#CFC8B9] bg-[#FFFDF7] text-[15px] font-medium text-[#0F1D3D] hover:bg-[#F3EFE7]",
    dividerLine: "bg-[#DED8CC]",
    dividerText: "text-slate-400 text-xs uppercase tracking-widest",
    formFieldLabel: "text-[#0F1D3D] text-sm font-medium",
    formFieldInput: "h-11 rounded-lg border-[#CFC8B9] bg-[#FFFDF7] text-[15px]",
    formButtonPrimary: "h-11 rounded-lg text-[15px] font-semibold normal-case shadow-sm",
  },
};

const SignInPanel = ({ children, testid }) => (
  <div data-testid={testid} className="w-full max-w-[420px]">
    <img src="/blubridge-logo.svg" alt="BluBridge" data-testid="auth-logo-light" className="mb-9 h-6 w-auto lg:hidden" />
    <div className="rounded-2xl border border-[#DED8CC] bg-[#FFFDF7] p-7 shadow-[0_1px_2px_rgba(4,18,58,0.04),0_12px_32px_-12px_rgba(4,18,58,0.18)] sm:p-9">
      <h2 data-testid="auth-heading" className="text-2xl font-semibold tracking-tight text-[#0F1D3D]">Welcome to BluBridge</h2>
      <p data-testid="auth-subheading" className="mt-2 text-sm text-slate-500">Sign in to your account to continue.</p>
      <div className="mt-7">{children}</div>
    </div>
    <p data-testid="auth-invite-note" className="mt-5 text-center text-xs text-slate-400">Access is by invitation only.</p>
  </div>
);

function InvitePage() {
  const { token } = useParams();
  const { isSignedIn } = useAuth();
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  useEffect(() => {
    localStorage.setItem(INVITE_KEY, token);
    fetch(`${API_BASE}/invitations/lookup/${token}`)
      .then(async (r) => (r.ok ? setInfo(await r.json()) : setError("This invitation link is not valid.")))
      .catch(() => setError("Could not load the invitation."));
  }, [token]);
  return (
    <AuthFrame>
      <div data-testid="invite-page" className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-8">
        <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">Invitation</p>
        {error && <p data-testid="invite-error" className="mt-4 text-sm text-rose-700">{error}</p>}
        {info && (
          <>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">
              {info.kind === "agency" ? `Coordinate ${info.agency_name} on BluBridge` : info.kind === "reviewer" ? "Review campaigns on BluBridge" : "Join BluBridge as an owner"}
            </h2>
            <p data-testid="invite-status" className="mt-3 text-sm text-slate-600">
              {info.status === "pending" ? `Valid until ${fmt(info.expires_at)}.` : `This invitation is ${info.status}.`}
              {info.email_hint && info.status === "pending" ? ` Sign in with ${info.email_hint}.` : ""}
            </p>
            {info.status === "pending" && (
              <Button data-testid="invite-continue-button" className="mt-6 w-full bg-blue-800 hover:bg-blue-900" onClick={() => navigate(isSignedIn ? "/" : "/sign-up")}>
                {isSignedIn ? "Accept invitation" : "Create account or sign in"}
              </Button>
            )}
          </>
        )}
      </div>
    </AuthFrame>
  );
}

function NoAccess({ me, refetch }) {
  const api = useApi();
  const { signOut } = useClerk();
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ownerInvite, setOwnerInvite] = useState(null);
  const accept = async (token) => {
    setBusy(true);
    setError("");
    try {
      await api.post("/invitations/accept", { token });
      localStorage.removeItem(INVITE_KEY);
      await refetch();
    } catch (e) {
      // Ownership invitations are never accepted automatically: they need an explicit confirmation.
      if (/ownership|owner/i.test(e.message)) {
        setOwnerInvite(token);
      } else {
        localStorage.removeItem(INVITE_KEY);
        setError(e.message);
      }
    }
    setBusy(false);
  };
  const acceptOwnership = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post("/ownership/accept", { token: ownerInvite });
      localStorage.removeItem(INVITE_KEY);
      await refetch();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  const waiting = useGet("/invitations/waiting-for-me");
  const claim = async (id) => {
    setBusy(true);
    setError("");
    try {
      await api.post("/invitations/claim", { invitation_id: id });
      await refetch();
    } catch (e) {
      setError(e.message);
    }
    setBusy(false);
  };
  useEffect(() => {
    const t = localStorage.getItem(INVITE_KEY);
    if (t) accept(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (ownerInvite) {
    return (
      <AuthFrame>
        <div data-testid="owner-invite-page" className="w-full max-w-md rounded-2xl border border-[#DED8CC] bg-[#FFFDF7] p-8">
          <h2 className="text-2xl font-semibold tracking-tight text-[#0F1D3D]">Accept BluBridge ownership</h2>
          <p className="mt-3 text-sm text-slate-600">
            {me.email} has been invited to own the BluBridge portal. Owner access is granted only when you confirm it here.
          </p>
          {error && <p data-testid="owner-invite-error" className="mt-3 text-sm text-rose-700">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button data-testid="owner-invite-accept-button" disabled={busy} className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={acceptOwnership}>Accept owner access</Button>
            <Button variant="outline" data-testid="owner-invite-decline-button" onClick={() => { localStorage.removeItem(INVITE_KEY); setOwnerInvite(null); }}>Not now</Button>
          </div>
        </div>
      </AuthFrame>
    );
  }
  const pending = waiting.data || [];
  if (pending.length) {
    return (
      <AuthFrame>
        <div data-testid="invite-waiting-page" className="w-full max-w-md rounded-2xl border border-[#DED8CC] bg-[#FFFDF7] p-8">
          <h2 className="text-2xl font-semibold tracking-tight text-[#0F1D3D]">Join BluBridge</h2>
          <p className="mt-3 text-sm text-slate-600">
            {me.email} has been invited to {pending[0].kind === "agency" ? `coordinate ${pending[0].agency_name}` : "review campaigns"} on the BluBridge portal.
          </p>
          {error && <p data-testid="invite-waiting-error" className="mt-3 text-sm text-rose-700">{error}</p>}
          <div className="mt-6 flex gap-2">
            <Button data-testid="invite-waiting-accept" disabled={busy} className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => claim(pending[0].id)}>
              Accept and continue
            </Button>
            <Button data-testid="invite-waiting-sign-out" variant="outline" onClick={() => signOut()}>Sign out</Button>
          </div>
        </div>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame>
      <div data-testid="no-access-page" className="w-full max-w-md rounded-2xl border border-[#DED8CC] bg-[#FFFDF7] p-8">
        <h2 className="text-2xl font-semibold tracking-tight text-[#0F1D3D]">You need an invitation</h2>
        <p className="mt-3 text-sm text-slate-600">
          {me.email} is signed in but does not belong to an organisation yet. Paste the private invitation link you received.
        </p>
        <input data-testid="invite-link-input" className={`${inputCls} mt-5`} placeholder="https://…/invite/…" value={link} onChange={(e) => setLink(e.target.value)} />
        {error && <p data-testid="invite-accept-error" className="mt-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-5 flex gap-2">
          <Button data-testid="invite-accept-button" disabled={busy || !link.trim()} className="bg-blue-800 hover:bg-blue-900" onClick={() => accept(link.trim().split("/invite/").pop())}>Accept invitation</Button>
          <Button data-testid="no-access-sign-out" variant="outline" onClick={() => signOut()}>Sign out</Button>
        </div>
      </div>
    </AuthFrame>
  );
}

function Portal() {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const lastUser = useRef(userId);
  useEffect(() => {
    // A different signed-in user must never see the previous one's cached records.
    if (lastUser.current !== userId) {
      lastUser.current = userId;
      qc.clear();
    }
  }, [userId, qc]);
  const { data: me, refetch, error } = useGet("/me");
  if (error) return <p data-testid="portal-error" className="p-8 text-sm text-rose-700">{error.message} <Link className="underline" to="/sign-in">Sign in again</Link></p>;
  if (!me) return <div data-testid="portal-loading" className="p-8 text-sm text-slate-500">Loading…</div>;
  if (!me.role) return <NoAccess me={me} refetch={refetch} />;
  const agency = me.role === "coordinator";
  const approvalStatuses = ["awaiting_submission", "in_review", "changes_requested", "approved"];
  const pubStatuses = ["approved", "published_awaiting_verification", "issue_raised", "verified"];
  return (
    <MeContext.Provider value={me}>
      <Shell>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/agencies" element={agency ? <Navigate to="/" replace /> : <Agencies />} />
          <Route path="/campaigns" element={<Campaigns />} />
          <Route path="/campaigns/:id" element={<CampaignDetail />} />
          <Route path="/accounts" element={<Accounts />} />
          <Route path="/approvals" element={<SlotsPage key="a" testid="view-approvals" eyebrow="Review" title="Approvals"
            sub="Account and content are approved separately. Publishing instructions are released only when both are current."
            defaults="in_review,changes_requested" statuses={approvalStatuses} bulk />} />
          <Route path="/publications" element={<SlotsPage key="p" testid="view-publications" eyebrow="Delivery" title="Publications"
            sub="Creators publish on their own channels. A reported link is never verified automatically."
            defaults="approved,published_awaiting_verification,issue_raised,verified" statuses={pubStatuses} exportable />} />
          <Route path="/slots/:id" element={<SlotDetail />} />
          <Route path="/workspace" element={agency ? <Workspace /> : <Navigate to="/" replace />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Shell>
    </MeContext.Provider>
  );
}

export default function App() {
  return (
    <div className="App">
      <BrowserRouter>
        <ClerkAuthProvider>
          <Routes>
            <Route path="/sign-in/sso-callback" element={<AuthFrame><SignInPanel testid="sso-callback-panel"><AuthenticateWithRedirectCallback signInFallbackRedirectUrl="/" signUpFallbackRedirectUrl="/" /><p className="text-sm text-slate-500">Finishing sign-in…</p></SignInPanel></AuthFrame>} />
            <Route path="/sign-in/*" element={<AuthFrame><SignInPanel testid="sign-in-panel"><SignInForm /></SignInPanel></AuthFrame>} />
            <Route path="/sign-up/*" element={<><Show when="signed-in"><Navigate to="/" replace /></Show><Show when="signed-out"><AuthFrame><SignInPanel testid="sign-up-panel"><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" appearance={clerkCard} /></SignInPanel></AuthFrame></Show></>} />
            <Route path="/invite/:token" element={<InvitePage />} />
            <Route path="/*" element={<>
              <Show when="signed-in"><Portal /></Show>
              <Show when="signed-out"><Navigate to="/sign-in" replace /></Show>
            </>} />
          </Routes>
        </ClerkAuthProvider>
      </BrowserRouter>
      <Toaster position="top-right" richColors />
    </div>
  );
}
