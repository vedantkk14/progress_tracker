import { loadAll, unwrap, type Client } from "../../lib/supabase";

export const statuses = [
  "Planning",
  "Active",
  "On Hold",
  "Completed",
  "Archived",
] as const;
export const priorities = ["Low", "Medium", "High", "Urgent"] as const;
export type Status = (typeof statuses)[number];
export type Priority = (typeof priorities)[number];
export type ProjectFields = {
  name: string;
  code: string;
  description: string;
  client: string;
  start_date: string | null;
  deadline: string | null;
  lead_id: string | null;
  priority: Priority;
  github_url: string | null;
  status: Exclude<Status, "Archived">;
};
export type Project = Omit<ProjectFields, "status"> & {
  id: string;
  status: Status;
  previous_status: ProjectFields["status"] | null;
  project_members: { user_id: string }[];
};
export type ModuleFields = { name: string; description: string };
export type Module = ModuleFields & { id: string; project_id: string };
export type FeatureFields = ModuleFields & {
  module_id: string;
  acceptance_criteria: string;
  priority: Priority;
  deadline: string | null;
};
export type Feature = FeatureFields & {
  id: string;
  project_id: string;
  feature_members: { user_id: string }[];
};
export type ProjectEvent = {
  id: string;
  actor_id: string | null;
  action: string;
  subject: string;
  created_at: string;
};

export async function loadProjects(client: Client, workspace: string) {
  const [projects, modules, features] = await Promise.all([
    loadAll((from, to) =>
      client
        .from("projects")
        .select(
          "id,name,code,description,client,start_date,deadline,lead_id,priority,github_url,status,previous_status,project_members!project_members_workspace_id_project_id_fkey(user_id)",
        )
        .eq("workspace_id", workspace)
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)
        .returns<Project[]>(),
    ),
    loadAll((from, to) =>
      client
        .from("modules")
        .select("id,project_id,name,description")
        .eq("workspace_id", workspace)
        .order("created_at")
        .order("id")
        .range(from, to)
        .returns<Module[]>(),
    ),
    loadAll((from, to) =>
      client
        .from("features")
        .select(
          "id,project_id,module_id,name,description,priority,deadline,acceptance_criteria,feature_members(user_id)",
        )
        .eq("workspace_id", workspace)
        .order("created_at")
        .order("id")
        .range(from, to)
        .returns<Feature[]>(),
    ),
  ]);
  return { projects, modules, features };
}
export async function loadActivity(
  client: Client,
  workspace: string,
  project: string,
) {
  return unwrap(
    await client
      .from("project_activity")
      .select("id,actor_id,action,subject,created_at")
      .eq("workspace_id", workspace)
      .eq("project_id", project)
      .order("created_at", { ascending: false })
      .limit(100)
      .returns<ProjectEvent[]>(),
  );
}

export function projectService(client: Client, w: string) {
  return {
    async saveProject(
      project: string | null,
      details: ProjectFields,
      people: string[],
    ): Promise<string> {
      const result = await client.rpc("save_project", {
        w,
        project,
        details,
        people,
      });
      if (result.error?.code === "23505")
        throw new Error("This project code is already in use.");
      if (result.error?.code === "23503")
        throw new Error(
          "Reassign this member’s features and tasks before removing them.",
        );
      return unwrap(result);
    },
    async archive(project: Project) {
      const status =
        project.status === "Archived" ? project.previous_status : "Archived";
      unwrap(
        await client
          .from("projects")
          .update({ status })
          .eq("workspace_id", w)
          .eq("id", project.id)
          .eq("status", project.status)
          .select("id")
          .single(),
      );
    },
    async saveModule(project: string, id: string | null, fields: ModuleFields) {
      const table = client.from("modules");
      const query = id
        ? table
            .update(fields)
            .eq("workspace_id", w)
            .eq("project_id", project)
            .eq("id", id)
        : table.insert({ ...fields, workspace_id: w, project_id: project });
      const result = await query.select("id").single<{ id: string }>();
      if (result.error?.code === "23505")
        throw new Error("A module with this name already exists.");
      return unwrap(result).id;
    },
    async saveFeature(
      project: string,
      feature: string | null,
      details: FeatureFields,
      people: string[],
    ): Promise<string> {
      const result = await client.rpc("save_feature", {
        w,
        project,
        feature,
        details,
        people,
      });
      if (result.error?.code === "23505")
        throw new Error(
          "A feature with this name already exists in the module.",
        );
      return unwrap(result);
    },
    async remove(project: string, kind: "modules" | "features", id: string) {
      const result = await client
        .from(kind)
        .delete()
        .eq("workspace_id", w)
        .eq("project_id", project)
        .eq("id", id)
        .select("id")
        .single();
      if (result.error?.code === "23503")
        throw new Error("Move the child items before deleting this entry.");
      unwrap(result);
    },
  };
}
