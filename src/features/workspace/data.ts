import { useQuery } from "@tanstack/react-query";
import { unwrap, type Client } from "../../lib/supabase";
import { loadProjects } from "../projects/service";
import type { ProjectHealth } from "../projects/health";
import { loadProgress } from "../contributions/service";

export type Role = "owner" | "admin" | "member";
export type Profile = {
  id: string;
  display_name: string;
  avatar_path: string | null;
};
export type Member = {
  user_id: string;
  role: Role;
  active: boolean;
  profiles: Profile;
};
export type Membership = {
  workspace_id: string;
  role: Role;
  active: boolean;
  workspaces: { name: string; timezone: string; weekend: number[] } | null;
};
export type { Task } from "../tasks/model";
import { loadTasks } from "../tasks/service";
export type Invitation = {
  id: string;
  email: string;
  role: Role;
  expires_at: string;
};
export type Selection = { type: "Project" | "Task"; id: string };

const slow = 300000;
export type Pulse = { version: string; unread: number };
export const pulseKey = (w: string) => ["pulse", w];
/** Null once the person has lost access to the workspace. */
export async function loadPulse(client: Client, w: string) {
  const result = await client.rpc("workspace_pulse", { w });
  return (unwrap(result) ?? null) as Pulse | null;
}

export function useAccount(client: Client, id: string) {
  return useQuery({
    queryKey: ["account", id],
    // Changes arrive through usePulse. This covers people waiting for access.
    refetchInterval: slow,
    queryFn: async () => {
      const [profile, memberships] = await Promise.all([
        client
          .from("profiles")
          .select("id,display_name,avatar_path")
          .eq("id", id)
          .single<Profile>(),
        client
          .from("workspace_members")
          .select("workspace_id,role,active,workspaces(name,timezone,weekend)")
          .eq("user_id", id)
          .order("joined_at")
          .returns<Membership[]>(),
      ]);
      return { profile: unwrap(profile), memberships: unwrap(memberships) };
    },
  });
}

export function useWorkspace(client: Client, id: string, role: Role) {
  return useQuery({
    queryKey: ["workspace", id, role],
    refetchInterval: slow,
    queryFn: async () => {
      const [members, projectData, tasks, progress, health, invites] =
        await Promise.all([
          client
            .from("workspace_members")
            .select("user_id,role,active,profiles(id,display_name,avatar_path)")
            .eq("workspace_id", id)
            .order("joined_at")
            .returns<Member[]>(),
          loadProjects(client, id),
          loadTasks(client, id),
          loadProgress(client, id),
          client
            .from("project_health")
            .select("project_id,health,reasons")
            .eq("workspace_id", id)
            .returns<ProjectHealth[]>(),
          role === "member"
            ? null
            : client
                .from("invitations")
                .select("id,email,role,expires_at")
                .eq("workspace_id", id)
                .is("accepted_at", null)
                .is("revoked_at", null)
                .gt("expires_at", new Date().toISOString())
                .returns<Invitation[]>(),
        ]);
      return {
        members: unwrap(members),
        ...projectData,
        tasks,
        progress,
        health: unwrap(health),
        invitations: invites ? unwrap(invites) : [],
      };
    },
  });
}
export type Workspace = NonNullable<ReturnType<typeof useWorkspace>["data"]>;
