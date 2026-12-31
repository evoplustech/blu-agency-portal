import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClerkProvider } from "@clerk/react";
import { API_BASE } from "@/lib/backend";

const appearance = {
  variables: { colorPrimary: "#04123A", fontFamily: "'DM Sans', Arimo, sans-serif", borderRadius: "0.5rem" },
};

const frame = { padding: 32, fontFamily: "'DM Sans', Arimo, sans-serif", color: "#0F1D3D", maxWidth: 640 };

// Starts Clerk from the backend's runtime config, so deploy's live keys need no rebuild.
// Must render inside <BrowserRouter> so Clerk navigates without reloading.
export default function ClerkAuthProvider({ children }) {
  const navigate = useNavigate();
  const [config, setConfig] = useState(null);
  const [unavailable, setUnavailable] = useState(null);
  const [attempts, setAttempts] = useState(0);

  // Retries while the backend restarts (e.g. right after provisioning): the app's
  // Clerk components crash if they ever render without <ClerkProvider>.
  useEffect(() => {
    let cancelled = false;
    const load = async (attempt = 0) => {
      if (cancelled) return;
      setAttempts(attempt);
      try {
        const cfg = await (await fetch(`${API_BASE}/clerk/config`)).json();
        if (cfg.enabled) return cancelled || setConfig(cfg);
        // The server answered and says sign-in is not configured: retrying will not help.
        if (cfg.missing?.length) return cancelled || setUnavailable(cfg.missing);
      } catch {}
      if (cancelled) return;
      if (attempt >= 5) return setUnavailable([]);
      setTimeout(() => load(attempt + 1), 1500);
    };
    load();
    return () => { cancelled = true; };
  }, []);

  if (unavailable) {
    return (
      <div data-testid="auth-unavailable" style={frame}>
        <h1 style={{ fontSize: 22, fontWeight: 600, margin: 0 }}>Sign-in is not available</h1>
        {unavailable.length ? (
          <>
            <p style={{ marginTop: 12 }}>This deployment is missing its sign-in configuration, so no one can sign in yet.</p>
            <p style={{ marginTop: 8 }}>
              Add {unavailable.join(" and ")} to the server's environment variables, then restart the service.
            </p>
          </>
        ) : (
          <p style={{ marginTop: 12 }}>The server did not respond. Check that it is running, then try again.</p>
        )}
        <button type="button" data-testid="auth-unavailable-retry" onClick={() => window.location.reload()}
          style={{ marginTop: 20, padding: "10px 18px", borderRadius: 8, border: 0, background: "#0B1B3C", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
          Try again
        </button>
      </div>
    );
  }
  if (!config) {
    return (
      <div data-testid="auth-loading" style={frame}>
        <p style={{ color: "#64748b" }}>{attempts > 1 ? "Still waking the server up…" : "Loading BluBridge…"}</p>
      </div>
    );
  }
  return (
    <ClerkProvider
      publishableKey={config.publishable_key}
      proxyUrl={config.proxy_url || undefined}
      appearance={appearance}
      routerPush={(to) => navigate(to)}
      routerReplace={(to) => navigate(to, { replace: true })}
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
      afterSignOutUrl="/"
    >
      {children}
    </ClerkProvider>
  );
}
