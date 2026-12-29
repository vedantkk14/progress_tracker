import { useEffect, useState, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import type { Session } from "@supabase/supabase-js";
import { Layers } from "lucide-react";
import { Form } from "../../components/Form";
import { Button } from "../../components/ui";
import { unwrap, type Client } from "../../lib/supabase";
import { WorkspaceGate } from "../workspace";

export function Card({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  return (
    <main className="min-h-dvh place-items-center p-4">
      <section className="w-full max-w-md p-7">
        <div className="brand mb-6">
          <span>
            <Layers />
          </span>
          WorkSync
        </div>
        <h1 className="mb-5 text-2xl">{title}</h1>
        {children}
      </section>
    </main>
  );
}

export function captureInvite() {
  if (location.pathname !== "/invite") return;
  const secret = new URLSearchParams(location.hash.slice(1)).get("token");
  if (secret !== null) {
    sessionStorage.setItem("invite", secret);
    history.replaceState(null, "", "/invite");
  }
}

export function Auth({ client }: { client: Client }) {
  const [session, setSession] = useState<Session | null>();
  const [recovery, setRecovery] = useState(() =>
    sessionStorage.getItem("recovery"),
  );
  const [notice, setNotice] = useState("");
  const cache = useQueryClient();
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const {
      data: { subscription },
    } = client.auth.onAuthStateChange((event, current) => {
      if (event === "PASSWORD_RECOVERY" && current) {
        sessionStorage.setItem("recovery", current.user.id);
        setRecovery(current.user.id);
      }
      if (event === "SIGNED_OUT") {
        cache.clear();
        sessionStorage.removeItem("recovery");
        setRecovery(null);
      }
      setSession(current);
    });
    return () => subscription.unsubscribe();
  }, [client, cache]);
  const invited = !!sessionStorage.getItem("invite");
  const signup = pathname === "/signup";
  const forgot = pathname === "/forgot-password";
  const reset = pathname === "/reset-password";
  const back = invited
    ? "/invite"
    : typeof state?.from === "string" &&
        /^\/(projects(\/[a-z0-9-]+(\/[a-z]+)?)?|my-work|team(\/[a-z0-9-]+)?|reports|activity|settings)(\?[^#]*)?$/i.test(
          state.from,
        )
      ? state.from
      : "/";
  const login = invited ? "/invite" : "/login";
  const logout = async () => {
    unwrap(await client.auth.signOut({ scope: "local" }));
    navigate(login, { replace: true });
  };
  if (session === undefined) return <Card title="Loading session…" />;
  if (session && recovery === session.user.id && !reset)
    return <Navigate to="/reset-password" replace />;
  if (reset) {
    if (!session || recovery !== session.user.id)
      return (
        <Card title="Reset password">
          <p>Request a fresh password reset link to continue.</p>
          <Link to="/forgot-password">Request link</Link>
        </Card>
      );
    return (
      <Card title="Set a new password">
        <Form
          label="Update password"
          submit={async (form) => {
            unwrap(
              await client.auth.updateUser({
                password: String(form.get("password")),
              }),
            );
            sessionStorage.removeItem("recovery");
            setRecovery(null);
            navigate(back, { replace: true });
          }}
        >
          <label>
            New password
            <input
              type="password"
              name="password"
              minLength={8}
              autoComplete="new-password"
              required
            />
          </label>
        </Form>
      </Card>
    );
  }
  if (session) {
    if (signup || forgot || pathname === "/login")
      return <Navigate to={back} replace />;
    return (
      <WorkspaceGate
        key={session.user.id}
        client={client}
        user={session.user}
        logout={logout}
      />
    );
  }
  if (!signup && !forgot && pathname !== "/login" && pathname !== "/invite") {
    return <Navigate to={login} replace state={{ from: pathname + search }} />;
  }
  const title = forgot
    ? "Reset password"
    : signup
      ? "Create account"
      : "Sign in";
  return (
    <Card title={title}>
      {invited && (
        <p className="mb-4 text-muted">
          Use the email address that received the invitation.
        </p>
      )}
      {notice ? (
        <div role="status">
          {notice}
          <Button
            className="mt-4 w-full"
            onClick={() => {
              setNotice("");
              navigate(login);
            }}
          >
            Back to sign in
          </Button>
        </div>
      ) : (
        <Form
          key={pathname}
          label={forgot ? "Send reset link" : title}
          submit={async (form) => {
            const email = String(form.get("email")).trim();
            const password = String(form.get("password"));
            if (forgot) {
              unwrap(
                await client.auth.resetPasswordForEmail(email, {
                  redirectTo: location.origin + "/reset-password",
                }),
              );
              setNotice("Check your inbox for a password reset link.");
            } else if (signup) {
              const result = unwrap(
                await client.auth.signUp({
                  email,
                  password,
                  options: { emailRedirectTo: location.origin + back },
                }),
              );
              if (!result.session)
                setNotice(
                  "Check your inbox to confirm your email, then sign in.",
                );
            } else {
              unwrap(await client.auth.signInWithPassword({ email, password }));
            }
          }}
        >
          <label>
            Email
            <input
              className="mt-1"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </label>
          {!forgot && (
            <label>
              Password
              <input
                className="mt-1"
                name="password"
                type="password"
                required
                minLength={signup ? 8 : undefined}
                autoComplete={signup ? "new-password" : "current-password"}
              />
            </label>
          )}
        </Form>
      )}
      {!notice && (
        <div className="mt-5 flex justify-between text-accent font-medium">
          <Link to={signup || forgot ? login : "/signup"}>
            {signup || forgot ? "Sign in" : "Create account"}
          </Link>
          {!forgot && !signup && (
            <Link to="/forgot-password">Forgot password?</Link>
          )}
        </div>
      )}
    </Card>
  );
}
