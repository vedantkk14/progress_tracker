import { useState } from "react";
import { Form, NameField } from "../../components/Form";
import { Modal } from "../../components/ui";
import type { Member } from "../workspace/data";
import {
  priorities,
  statuses,
  type Project,
  type Priority,
  type ProjectFields,
  type Feature,
  type FeatureFields,
  type Module,
  type ModuleFields,
} from "./service";

function People({
  members,
  assigned,
  lead,
}: {
  members: Member[];
  assigned: string[];
  lead?: string;
}) {
  const [checked, setChecked] = useState(assigned);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 font-medium">Assigned members</legend>
      <div className="rounded-lg border max-h-44 overflow-auto">
        {members
          .filter((m) => m.active || assigned.includes(m.user_id))
          .map((m) => (
            <label
              className="flex items-center gap-2 px-3 py-2 hover:bg-soft"
              key={m.user_id}
            >
              <input
                name="people"
                type="checkbox"
                value={m.user_id}
                disabled={m.user_id === lead}
                checked={m.user_id === lead || checked.includes(m.user_id)}
                onChange={(e) =>
                  setChecked(
                    e.target.checked
                      ? [...checked, m.user_id]
                      : checked.filter((id) => id !== m.user_id),
                  )
                }
              />
              {m.profiles.display_name}
              {m.user_id === lead ? " · Lead" : m.active ? "" : " · Inactive"}
            </label>
          ))}
        {!members.length && (
          <p className="p-3 text-muted">Assign project members first.</p>
        )}
      </div>
    </fieldset>
  );
}
function PriorityField({ value }: { value?: Priority }) {
  return (
    <label>
      Priority
      <select name="priority" defaultValue={value ?? "Medium"}>
        {priorities.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </select>
    </label>
  );
}
function Description({ value }: { value?: string }) {
  return (
    <label>
      Description
      <textarea
        name="description"
        maxLength={5000}
        rows={3}
        defaultValue={value}
      />
    </label>
  );
}
function Dates({
  start,
  deadline,
}: {
  start?: string | null;
  deadline?: string | null;
}) {
  const [date, setDate] = useState(start ?? "");
  return (
    <div className="grid grid-cols-2 gap-3">
      {start !== undefined && (
        <label>
          Start date
          <input
            type="date"
            name="start_date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
      )}
      <label>
        Deadline
        <input
          type="date"
          name="deadline"
          min={date || undefined}
          defaultValue={deadline ?? ""}
        />
      </label>
    </div>
  );
}
function value(form: FormData, key: string) {
  return String(form.get(key) ?? "").trim();
}
export function ProjectEditor({
  project,
  members,
  close,
  save,
}: {
  project?: Project;
  members: Member[];
  close: () => void;
  save: (fields: ProjectFields, people: string[]) => Promise<void>;
}) {
  const [lead, setLead] = useState(project?.lead_id ?? "");
  const [code, setCode] = useState(project?.code ?? "");
  const [manual, setManual] = useState(!!project);
  return (
    <Modal title={project ? "Edit project" : "New project"} close={close} sheet>
      <Form
        label={project ? "Save project" : "Create"}
        submit={async (form) => {
          await save(
            {
              name: value(form, "name"),
              code: code.toUpperCase(),
              description: value(form, "description"),
              client: value(form, "client"),
              start_date: value(form, "start_date") || null,
              deadline: value(form, "deadline") || null,
              lead_id: lead || null,
              priority: value(form, "priority") as Priority,
              github_url: value(form, "github_url") || null,
              status: value(form, "status") as ProjectFields["status"],
            },
            form.getAll("people").map(String),
          );
          close();
        }}
      >
        <div
          onChange={(e) => {
            if (!manual && e.target instanceof HTMLInputElement)
              setCode(
                e.target.value
                  .toUpperCase()
                  .replace(/^[^A-Z]+/, "")
                  .replace(/[^A-Z0-9]+/g, "-")
                  .slice(0, 40)
                  .replace(/-$/, ""),
              );
          }}
        >
          <NameField label="Project name" value={project?.name} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label>
            Code
            <input
              name="code"
              value={code}
              required
              pattern="[A-Z][A-Z0-9\-]{0,39}"
              maxLength={40}
              title="Start with a letter. Use letters, numbers and hyphens."
              onChange={(e) => {
                setManual(true);
                setCode(e.target.value.toUpperCase());
              }}
            />
          </label>
          <label>
            Client
            <input
              name="client"
              maxLength={120}
              defaultValue={project?.client}
            />
          </label>
          <label>
            Status
            <select name="status" defaultValue={project?.status}>
              {statuses
                .filter((s) => s !== "Archived")
                .map((s) => (
                  <option key={s}>{s}</option>
                ))}
            </select>
          </label>
          <PriorityField value={project?.priority} />
        </div>
        <Description value={project?.description} />
        <Dates
          start={project?.start_date ?? null}
          deadline={project?.deadline}
        />
        <label>
          GitHub URL
          <input
            name="github_url"
            type="url"
            maxLength={300}
            placeholder="https://github.com/team/repository"
            defaultValue={project?.github_url ?? ""}
          />
        </label>
        <label>
          Project lead
          <select
            name="lead"
            value={lead}
            onChange={(e) => setLead(e.target.value)}
          >
            <option value="">Unassigned</option>
            {members
              .filter((m) => m.active || m.user_id === project?.lead_id)
              .map((m) => (
                <option value={m.user_id} key={m.user_id}>
                  {m.profiles.display_name}
                </option>
              ))}
          </select>
        </label>
        <People
          members={members}
          assigned={project?.project_members.map((m) => m.user_id) ?? []}
          lead={lead}
        />
      </Form>
    </Modal>
  );
}

export function ModuleEditor({
  item,
  close,
  save,
}: {
  item?: Module;
  close: () => void;
  save: (fields: ModuleFields) => Promise<void>;
}) {
  return (
    <Modal title={item ? "Edit module" : "New module"} close={close}>
      <Form
        label={item ? "Save module" : "Create module"}
        submit={async (form) => {
          await save({
            name: value(form, "name"),
            description: value(form, "description"),
          });
          close();
        }}
      >
        <NameField label="Module name" value={item?.name} />
        <Description value={item?.description} />
      </Form>
    </Modal>
  );
}
export function FeatureEditor({
  item,
  modules,
  moduleId,
  members,
  close,
  save,
}: {
  item?: Feature;
  modules: Module[];
  moduleId: string;
  members: Member[];
  close: () => void;
  save: (fields: FeatureFields, people: string[]) => Promise<void>;
}) {
  return (
    <Modal title={item ? "Edit feature" : "New feature"} close={close} sheet>
      <Form
        label={item ? "Save feature" : "Create feature"}
        submit={async (form) => {
          await save(
            {
              name: value(form, "name"),
              description: value(form, "description"),
              module_id: value(form, "module"),
              deadline: value(form, "deadline") || null,
              acceptance_criteria: value(form, "criteria"),
              priority: value(form, "priority") as Priority,
            },
            form.getAll("people").map(String),
          );
          close();
        }}
      >
        <NameField label="Feature name" value={item?.name} />
        <label>
          Module
          <select name="module" defaultValue={moduleId}>
            {modules.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <Description value={item?.description} />
        <label>
          Acceptance criteria
          <textarea
            name="criteria"
            maxLength={5000}
            rows={4}
            defaultValue={item?.acceptance_criteria}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <PriorityField value={item?.priority} />
          <Dates deadline={item?.deadline} />
        </div>
        <People
          members={members}
          assigned={item?.feature_members.map((m) => m.user_id) ?? []}
        />
      </Form>
    </Modal>
  );
}
