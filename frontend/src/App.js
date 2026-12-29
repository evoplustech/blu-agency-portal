import { useEffect, useRef, useState } from "react";
import "@/App.css";
import { BrowserRouter, Routes, Route, Navigate, useParams, useNavigate, Link } from "react-router-dom";
import { Show, SignIn, SignUp, useAuth, useClerk } from "@clerk/react";
import { Toaster } from "@/components/ui/sonner";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import ClerkAuthProvider from "@/components/auth/ClerkAuthProvider";
import { MeContext, useApi, useGet, fmt } from "@/lib/api";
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

const AuthFrame = ({ children }) => (
  <div data-testid="auth-container" className="grid min-h-screen bg-slate-50 lg:grid-cols-[1.1fr_1fr]">
    <aside className="hidden flex-col justify-between bg-[#0F172A] p-12 text-slate-100 lg:flex">
      <p className="font-mono text-xs font-semibold uppercase tracking-[0.2em] text-blue-300">BluBridge</p>
      <div>
        <h1 className="text-4xl font-bold tracking-tight">Agency publishing and approval portal</h1>
        <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-300">
          Brief agencies, approve the exact account and the exact post, then verify what was published. Access is by invitation only.
        </p>
      </div>
      <p className="font-mono text-xs text-slate-400">All deadlines default to IST (UTC+05:30)</p>
    </aside>
    <main className="flex items-center justify-center px-4 py-10">{children}</main>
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
    fetch(`${process.env.REACT_APP_BACKEND_URL}/api/invitations/lookup/${token}`)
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
  const accept = async (token) => {
    setBusy(true);
    setError("");
    try {
      await api.post("/invitations/accept", { token });
      localStorage.removeItem(INVITE_KEY);
      await refetch();
    } catch (e) {
      localStorage.removeItem(INVITE_KEY);
      setError(e.message);
    }
    setBusy(false);
  };
  useEffect(() => {
    const t = localStorage.getItem(INVITE_KEY);
    if (t) accept(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <AuthFrame>
      <div data-testid="no-access-page" className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-8">
        <h2 className="text-2xl font-semibold tracking-tight text-slate-900">You need an invitation</h2>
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
            <Route path="/sign-in/*" element={<AuthFrame><SignIn routing="path" path="/sign-in" signUpUrl="/sign-up" withSignUp /></AuthFrame>} />
            <Route path="/sign-up/*" element={<AuthFrame><SignUp routing="path" path="/sign-up" signInUrl="/sign-in" /></AuthFrame>} />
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
