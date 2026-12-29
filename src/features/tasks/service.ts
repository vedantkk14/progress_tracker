import { loadAll, unwrap, type Client } from "../../lib/supabase";
import type { Task, TaskFields, Status } from "./model";

type Item = { id: string; label: string; checked: boolean };
type Comment = {
  id: string;
  body: string;
  author_id: string;
  created_at: string;
};
type Attachment = {
  id: string;
  path: string;
  filename: string;
  uploader_id: string;
};
type History = {
  id: number;
  action: string;
  actor_id: string | null;
  created_at: string;
  before_data: Record<string, unknown> | null;
  after_data: Record<string, unknown> | null;
};
export const loadTasks = (client: Client, w: string) =>
  loadAll((from, to) =>
    client
      .from("tasks")
      .select(
        "id,project_id,module_id,feature_id,task_code,name,description,assignee_id,reviewer_id,priority,task_type,complexity,points,start_date,original_deadline,deadline,progress,status,blocker_reason,github_url,revision,done,created_at,completed_at,task_contributors(user_id),task_dependencies!task_dependencies_workspace_id_project_id_task_id_fkey(depends_on),task_checklist(checked)",
      )
      .eq("workspace_id", w)
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to)
      .returns<Task[]>(),
  );

export function taskService(client: Client, w: string) {
  const files = client.storage.from("task-files");
  const scope = (task: Task) => ({
    workspace_id: w,
    project_id: task.project_id,
    task_id: task.id,
  });
  return {
    async save(
      task: Task | undefined,
      fields: TaskFields,
      contributors: string[],
      dependencies: string[],
    ): Promise<string> {
      const result = await client.rpc("save_task", {
        w,
        task: task?.id ?? null,
        project: fields.project_id,
        details: fields,
        contributors,
        dependencies,
        expected_revision: task?.revision ?? null,
      });
      if (result.error?.code === "23514")
        throw new Error(
          "Check the task dates, assignee, reviewer, progress and GitHub reference.",
        );
      if (result.error?.code === "23503")
        throw new Error(
          "Choose people and dependencies from the selected project.",
        );
      return unwrap(result);
    },
    async move(task: Task, next_status: Status, reason = "") {
      unwrap(
        await client.rpc("move_task", {
          w,
          task: task.id,
          next_status,
          reason,
          expected_revision: task.revision,
        }),
      );
    },
    async progress(task: Task, percent_done: number) {
      unwrap(
        await client.rpc("set_task_progress", {
          w,
          task: task.id,
          percent_done,
          expected_revision: task.revision,
        }),
      );
    },
    async details(task: string) {
      const [checklist, comments, attachments, history] = await Promise.all([
        client
          .from("task_checklist")
          .select("id,label,checked")
          .eq("workspace_id", w)
          .eq("task_id", task)
          .order("created_at")
          .returns<Item[]>(),
        client
          .from("task_comments")
          .select("id,body,author_id,created_at")
          .eq("workspace_id", w)
          .eq("task_id", task)
          .order("created_at")
          .returns<Comment[]>(),
        client
          .from("task_attachments")
          .select("id,path,filename,uploader_id")
          .eq("workspace_id", w)
          .eq("task_id", task)
          .order("created_at")
          .returns<Attachment[]>(),
        client
          .from("task_history")
          .select("id,action,actor_id,created_at,before_data,after_data")
          .eq("workspace_id", w)
          .eq("task_id", task)
          .order("id", { ascending: false })
          .returns<History[]>(),
      ]);
      return {
        checklist: unwrap(checklist),
        comments: unwrap(comments),
        attachments: unwrap(attachments),
        history: unwrap(history),
      };
    },
    async addItem(task: Task, label: string) {
      unwrap(
        await client.from("task_checklist").insert({ ...scope(task), label }),
      );
    },
    async toggleItem(task: Task, item: Item) {
      unwrap(
        await client
          .from("task_checklist")
          .update({ checked: !item.checked })
          .eq("workspace_id", w)
          .eq("task_id", task.id)
          .eq("id", item.id)
          .eq("checked", item.checked)
          .select("id")
          .single(),
      );
    },
    async removeItem(task: Task, id: string) {
      unwrap(
        await client
          .from("task_checklist")
          .delete()
          .eq("workspace_id", w)
          .eq("task_id", task.id)
          .eq("id", id)
          .select("id")
          .single(),
      );
    },
    async comment(task: Task, body: string) {
      unwrap(
        await client.from("task_comments").insert({ ...scope(task), body }),
      );
    },
    async upload(task: Task, user: string, file: File) {
      if (!file.size || file.size > 10485760 || file.name.length > 255)
        throw new Error(
          "Choose a non-empty file up to 10 MB with a name up to 255 characters.",
        );
      const path = task.id + "/" + user + "/" + crypto.randomUUID();
      unwrap(
        await files.upload(path, file, {
          upsert: false,
          contentType: "application/octet-stream",
        }),
      );
      const registration = await client.rpc("register_attachment", {
        w,
        task: task.id,
        object_path: path,
        file_name: file.name,
      });
      if (registration.error) {
        await files.remove([path]);
        throw new Error(registration.error.message);
      }
    },
    async download(file: Attachment) {
      const blob = unwrap(await files.download(file.path));
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    },
    async detach(file: Attachment) {
      const path = unwrap(
        await client.rpc("detach_file", { w, attachment: file.id }),
      );
      unwrap(await files.remove([path]));
    },
  };
}
