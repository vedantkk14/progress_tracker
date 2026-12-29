import { useState } from "react";
import {
  ChevronRight,
  Plus,
  Pencil,
  Trash2,
  SquareCheckBig,
} from "lucide-react";
import { Button, Modal } from "../../components/ui";
import { Form } from "../../components/Form";
import { FeatureEditor, ModuleEditor } from "./forms";
import { ProjectTeam } from "./directory";
import type { Member, Task } from "../workspace/data";
import { PointsProgress } from "../contributions";
import type { ProgressRow } from "../contributions/service";
import type { Client } from "../../lib/supabase";
import type { Module, Feature, projectService } from "./service";

type Editor =
  | { type: "module"; item?: Module }
  | { type: "feature"; module: string; item?: Feature }
  | { type: "remove"; kind: "modules" | "features"; item: Module | Feature };

export function Hierarchy({
  client,
  project,
  modules,
  features,
  tasks,
  progress,
  members,
  manage,
  service,
  refresh,
  openTask,
  newTask,
}: {
  client: Client;
  project: string;
  modules: Module[];
  features: Feature[];
  tasks: Task[];
  progress: ProgressRow[];
  members: Member[];
  manage: boolean;
  service: ReturnType<typeof projectService>;
  refresh: () => Promise<void>;
  openTask: (id: string) => void;
  newTask: (project?: string, feature?: string) => void;
}) {
  const [editor, setEditor] = useState<Editor | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const toggle = (id: string) =>
    setExpanded((values) =>
      values.includes(id) ? values.filter((v) => v !== id) : [...values, id],
    );
  const close = () => setEditor(null);
  const expand = (id: string) =>
    setExpanded((values) => (values.includes(id) ? values : [...values, id]));
  const controls = (
    kind: "modules" | "features",
    item: Module | Feature,
    edit: () => void,
    empty: boolean,
  ) =>
    manage && (
      <>
        <Button variant="ghost" aria-label={"Edit " + item.name} onClick={edit}>
          <Pencil />
        </Button>
        {empty && (
          <Button
            variant="ghost"
            aria-label={"Delete " + item.name}
            onClick={() => setEditor({ type: "remove", kind, item })}
          >
            <Trash2 />
          </Button>
        )}
      </>
    );
  return (
    <section>
      <div className="heading">
        <h2>Modules and features</h2>
        {manage && (
          <Button
            variant="primary"
            onClick={() => setEditor({ type: "module" })}
          >
            <Plus />
            New module
          </Button>
        )}
      </div>
      {!modules.length && (
        <p className="px-5 pb-5 text-muted">No modules yet.</p>
      )}
      {modules.map((m) => {
        const children = features.filter((f) => f.module_id === m.id);
        return (
          <div key={m.id} className="border-t">
            <div className="tree-row">
              <button
                className="tree-toggle"
                aria-expanded={expanded.includes(m.id)}
                onClick={() => toggle(m.id)}
              >
                <ChevronRight />
                {m.name}
                <span className="text-xs text-muted">
                  {children.length} features
                </span>
              </button>
              <PointsProgress
                row={progress.find(
                  (r) => r.level === "module" && r.module_id === m.id,
                )}
              />
              {controls(
                "modules",
                m,
                () => setEditor({ type: "module", item: m }),
                !children.length && !tasks.some((t) => t.module_id === m.id),
              )}
              {manage && (
                <Button
                  onClick={() => setEditor({ type: "feature", module: m.id })}
                >
                  <Plus />
                  Feature
                </Button>
              )}
            </div>
            {expanded.includes(m.id) && (
              <div className="tree-branch">
                {m.description && (
                  <p className="text-muted pb-3 whitespace-pre-wrap">
                    {m.description}
                  </p>
                )}
                {children.map((f) => {
                  const entries = tasks.filter((t) => t.feature_id === f.id);
                  const assigned = members.filter((m) =>
                    f.feature_members.some(
                      (person) => person.user_id === m.user_id,
                    ),
                  );
                  return (
                    <div key={f.id} className="border-t">
                      <div className="tree-row">
                        <button
                          className="tree-toggle"
                          aria-expanded={expanded.includes(f.id)}
                          onClick={() => toggle(f.id)}
                        >
                          <ChevronRight />
                          {f.name}
                          <span className="text-xs text-muted">
                            {entries.length} tasks
                          </span>
                        </button>
                        <PointsProgress
                          row={progress.find(
                            (r) =>
                              r.level === "feature" && r.feature_id === f.id,
                          )}
                        />
                        <span className="text-xs text-muted">{f.priority}</span>
                        {controls(
                          "features",
                          f,
                          () =>
                            setEditor({
                              type: "feature",
                              module: m.id,
                              item: f,
                            }),
                          !entries.length,
                        )}
                      </div>
                      {expanded.includes(f.id) && (
                        <div className="tree-branch pb-4">
                          <div className="flex items-center gap-3 flex-wrap text-muted text-xs">
                            <span>Deadline {f.deadline || "—"}</span>
                            <ProjectTeam client={client} members={assigned} />
                            <span>
                              {assigned
                                .map((m) => m.profiles.display_name)
                                .join(", ") || "Unassigned"}
                            </span>
                          </div>
                          {f.description && (
                            <p className="mt-3 whitespace-pre-wrap">
                              {f.description}
                            </p>
                          )}
                          {f.acceptance_criteria && (
                            <div className="mt-3">
                              <strong>Acceptance criteria</strong>
                              <p className="whitespace-pre-wrap">
                                {f.acceptance_criteria}
                              </p>
                            </div>
                          )}
                          <div className="flex items-center justify-between my-3">
                            <strong>Tasks</strong>
                            {manage && (
                              <Button onClick={() => newTask(project, f.id)}>
                                <Plus />
                                Task
                              </Button>
                            )}
                          </div>
                          {entries.map((t) => (
                            <button
                              className="row"
                              key={t.id}
                              onClick={() => openTask(t.id)}
                            >
                              <SquareCheckBig
                                className={
                                  t.done ? "text-emerald-600" : "text-muted"
                                }
                              />
                              {t.task_code} · {t.name}
                            </button>
                          ))}
                          {!entries.length && (
                            <p className="text-muted">No tasks yet.</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!children.length && (
                  <p className="text-muted pb-4">No features yet.</p>
                )}
              </div>
            )}
          </div>
        );
      })}
      {manage && editor?.type === "module" && (
        <ModuleEditor
          item={editor.item}
          close={close}
          save={async (fields) => {
            const id = await service.saveModule(
              project,
              editor.item?.id ?? null,
              fields,
            );
            await refresh();
            expand(id);
          }}
        />
      )}
      {manage && editor?.type === "feature" && (
        <FeatureEditor
          item={editor.item}
          modules={modules}
          moduleId={editor.module}
          members={members}
          close={close}
          save={async (fields, people) => {
            const id = await service.saveFeature(
              project,
              editor.item?.id ?? null,
              fields,
              people,
            );
            await refresh();
            expand(fields.module_id);
            expand(id);
          }}
        />
      )}
      {manage && editor?.type === "remove" && (
        <Modal
          title={editor.kind === "modules" ? "Delete module" : "Delete feature"}
          close={close}
        >
          <p className="mb-4">Delete {editor.item.name}?</p>
          <Form
            label="Delete"
            submit={async () => {
              await service.remove(project, editor.kind, editor.item.id);
              await refresh();
              close();
            }}
          />
        </Modal>
      )}
    </section>
  );
}
