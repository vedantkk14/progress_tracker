import { useEffect, useRef, useState } from "react";
import { useNavigate, useLocation, Navigate } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { User } from "@supabase/supabase-js";
import { Card } from "../auth";
import { Button } from "../../components/ui";
import { Form, NameField } from "../../components/Form";
import { unwrap, type Client } from "../../lib/supabase";
import { ErrorBoundary } from "../../components/State";
import {
  loadPulse,
  pulseKey,
  useAccount,
  useWorkspace,
  type Membership,
  type Profile,
} from "./data";
import { Shell } from "../../Shell";

export type Account = {
  client: Client;
  user: User;
  logout: () => Promise<void>;
};
export function WorkspaceGate({ client, user, logout }: Account) {
  const cache = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const account = useAccount(client, user.id);
  const [current, setCurrent] = useState(() =>
    localStorage.getItem("workspace:" + user.id),
  );
  const secret = sessionStorage.getItem("invite");
  const choices =
    account.data?.memberships.filter((m) => m.active && m.workspaces) ?? [];
  const selected =
    choices.find((m) => m.workspace_id === current) ?? choices[0];
  const switchTo = (id: string) => {
    setCurrent(id);
    localStorage.setItem("workspace:" + user.id, id);
    navigate("/", { replace: true });
  };
  const join = async (id: string) => {
    sessionStorage.removeItem("invite");
    await cache.invalidateQueries({ queryKey: ["account", user.id] });
    switchTo(id);
  };
  if (account.error && !account.data)
    return (
      <Card title="Workspace unavailable">
        <p role="alert">{account.error.message}</p>
        <Button onClick={() => account.refetch()}>Retry</Button>
        <Button onClick={logout}>Sign out</Button>
      </Card>
    );
  if (!account.data) return <Card title="Loading workspace…" />;
  if (pathname === "/invite" && secret)
    return (
      <Card title="Join workspace">
        <p className="mb-5">Signed in as {user.email}</p>
        <Form
          label="Accept invitation"
          submit={async () =>
            join(unwrap(await client.rpc("accept_invitation", { secret })))
          }
        />
        <div className="mt-4 flex justify-between">
          <Button onClick={logout}>Switch account</Button>
          <Button
            onClick={() => {
              sessionStorage.removeItem("invite");
              navigate("/", { replace: true });
            }}
          >
            Cancel
          </Button>
        </div>
      </Card>
    );
  if (!selected) {
    if (pathname !== "/setup") return <Navigate to="/setup" replace />;
    return (
      <Card
        title={
          account.data.memberships.length
            ? "No active workspace"
            : "Create a workspace"
        }
      >
        {account.data.memberships.length > 0 && (
          <p className="mb-4">
            Your membership is inactive. Contact a workspace manager to restore
            access.
          </p>
        )}
        <Form
          label="Create workspace"
          submit={async (form) =>
            join(
              unwrap(
                await client.rpc("create_workspace", {
                  workspace_name: String(form.get("name")).trim(),
                }),
              ),
            )
          }
        >
          <NameField label="Workspace name" />
        </Form>
        <p className="mt-4 text-muted">
          To join a team, open the invitation link from your workspace manager.
        </p>
        <Button className="mt-4" onClick={logout}>
          Sign out
        </Button>
      </Card>
    );
  }
  if (pathname === "/setup" || pathname === "/invite")
    return <Navigate to="/" replace />;
  return (
    <WorkspaceView
      key={selected.workspace_id + selected.role}
      client={client}
      user={user}
      logout={logout}
      selected={selected}
      choices={choices}
      switchTo={switchTo}
      profile={account.data.profile}
      reloadAccount={async () => {
        await account.refetch();
      }}
    />
  );
}

export type Context = Account & {
  selected: Membership;
  choices: Membership[];
  switchTo: (id: string) => void;
  profile: Profile;
  reloadAccount: () => Promise<void>;
};
function WorkspaceView(props: Context) {
  const { client, selected, user } = props;
  const cache = useQueryClient();
  const w = selected.workspace_id;
  const query = useWorkspace(client, w, selected.role);
  const pulse = useQuery({
    queryKey: pulseKey(w),
    queryFn: () => loadPulse(client, w),
    staleTime: 0,
    refetchInterval: 30000,
  });
  const seen = useRef<string | null>(undefined);
  const version = pulse.data === null ? null : pulse.data?.version;
  // Download the workspace again only when somebody changed it.
  useEffect(() => {
    if (version === undefined || version === seen.current) return;
    const first = seen.current === undefined;
    seen.current = version;
    if (first && version !== null) return;
    void cache.invalidateQueries({ queryKey: ["workspace", w] });
    void cache.invalidateQueries({ queryKey: ["account", user.id] });
  }, [version, cache, w, user.id]);
  if (query.error && !query.data)
    return (
      <Card title="Unable to load team">
        <p role="alert">{query.error.message}</p>
        <Button onClick={() => query.refetch()}>Retry</Button>
        <Button onClick={props.logout}>Sign out</Button>
      </Card>
    );
  if (
    !query.data ||
    !query.data.members.some(
      (m) => m.user_id === user.id && m.active && m.role === selected.role,
    )
  )
    return <Card title="Loading team…" />;
  const refresh = async () => {
    // Record our own change first, so the next pulse does not reload everything again.
    try {
      const next = await loadPulse(client, w);
      seen.current = next?.version ?? null;
      cache.setQueryData(pulseKey(w), next);
    } catch {
      // The reload below reports connection problems.
    }
    await cache.invalidateQueries({
      queryKey: ["workspace", w],
    });
  };
  return (
    <>
      {(query.error || pulse.error) && (
        <p role="status" className="offline">
          Connection lost. Showing the last loaded data and retrying.
        </p>
      )}
      <ErrorBoundary>
        <Shell
          {...props}
          data={query.data}
          unread={pulse.data?.unread ?? 0}
          refresh={refresh}
        />
      </ErrorBoundary>
    </>
  );
}
