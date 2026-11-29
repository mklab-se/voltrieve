import { useEffect, useState } from "react";
import { bootAuth, type Auth, type AuthSession } from "./auth";
import { Gate, type Access } from "./components/Gate";
import { Header } from "./components/Header";
import { ConfigMissing, Loading, SignIn } from "./components/Notices";
import { readConfig, type AppConfig } from "./config";
import { checkAccess } from "./dashboard";
import { tabFromHash, type Tab } from "./insights";

type Theme = "light" | "dark";

function initialTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "light" || set === "dark") return set;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function App() {
  const result = readConfig(import.meta.env as Record<string, string | undefined>, import.meta.env.DEV);
  if (!result.ok) return <ConfigMissing missing={result.missing} />;
  return <Authed config={result.config} />;
}

function Authed({ config }: { config: AppConfig }) {
  const [auth, setAuth] = useState<Auth | null>(null);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [error, setError] = useState<string>();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { auth: a, session: s } = await bootAuth(config);
        if (cancelled) return;
        setAuth(a);
        setSession(s);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Sign-in could not start.");
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [config]);

  if (!ready) return <Loading />;
  if (!auth) return <ConfigMissing missing={[error ?? "authentication failed to initialise"]} />;
  if (!session) return <SignIn auth={auth} error={error} />;
  return <Workspace config={config} auth={auth} session={session} />;
}

function Workspace({ config, auth, session }: { config: AppConfig; auth: Auth; session: AuthSession }) {
  const [theme, setTheme] = useState<Theme>(initialTheme);
  const [tab, setTab] = useState<Tab>(() => tabFromHash(location.hash));
  // Nothing is asked for until the role is there.
  const [access, setAccess] = useState<Access>("checking");

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    let cancelled = false;
    void checkAccess(auth).then((ok) => !cancelled && setAccess(ok ? "allowed" : "denied"));
    return () => {
      cancelled = true;
    };
  }, [auth]);

  useEffect(() => {
    const read = () => setTab(tabFromHash(location.hash));
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  function chooseTab(next: Tab) {
    if (next === tab) return;
    history.pushState(null, "", next === "ask" ? "#ask" : location.pathname + location.search);
    setTab(next);
  }

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("theme", next);
    } catch {
      /* storage may be unavailable */
    }
  }

  return (
    <div className="app">
      <Header
        session={session}
        onSignOut={() => void auth.signOut()}
        theme={theme}
        onToggleTheme={toggleTheme}
        tab={access === "allowed" ? tab : undefined}
        onTab={chooseTab}
      />
      <Gate access={access} apiUrl={config.apiUrl} auth={auth} tab={tab} liveMetricsUrl={config.liveMetricsUrl} workbookUrl={config.workbookUrl} dealerUrl={config.dealerUrl} dealerScope={config.dealerScope} />
    </div>
  );
}
