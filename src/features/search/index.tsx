import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import {
  Boxes,
  FolderKanban,
  MessageSquare,
  NotebookPen,
  Search as Magnifier,
  SquareCheckBig,
  SquareArrowOutUpRight,
  UserRound,
} from "lucide-react";
import { unwrap, type Client } from "../../lib/supabase";
import type { Workspace } from "../workspace/data";

type Result = {
  id: string;
  group: string;
  title: string;
  note?: string;
  icon: ReactNode;
  go: () => void;
};
type Text = { id: string; task_id: string; text: string };

/** Text inside work logs and comments is not loaded with the workspace, so the server searches it. */
async function searchText(client: Client, w: string, text: string) {
  const pattern = "%" + text.replace(/[\\%_]/g, "\\$&") + "%";
  const find = async (table: string, column: string) =>
    unwrap(
      await client
        .from(table)
        .select(`id,task_id,text:${column}`)
        .eq("workspace_id", w)
        .ilike(column, pattern)
        .order("created_at", { ascending: false })
        .limit(5)
        .returns<Text[]>(),
    );
  const [logs, comments] = await Promise.all([
    find("work_logs", "completed_work"),
    find("task_comments", "body"),
  ]);
  return { logs, comments };
}

export function GlobalSearch({
  client,
  workspace,
  data,
  pages,
  close,
  openTask,
}: {
  client: Client;
  workspace: string;
  data: Workspace;
  pages: { label: string; path: string }[];
  close: () => void;
  openTask: (id: string) => void;
}) {
  const navigate = useNavigate();
  const [input, setInput] = useState("");
  const [settled, setSettled] = useState("");
  const [active, setActive] = useState(0);
  const text = input.trim();
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const remote = useQuery({
    queryKey: ["workspace", workspace, "search", settled],
    queryFn: () => searchText(client, workspace, settled),
    enabled: settled.length >= 3,
  });
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  /** Lower is better. Every word must appear somewhere; matches at the start of the title come first. */
  const rank = (title: string, ...more: string[]) => {
    const all = [title, ...more].join(" ").toLowerCase();
    if (!words.every((word) => all.includes(word))) return -1;
    const name = title.toLowerCase();
    return name.startsWith(words[0] ?? "")
      ? 0
      : words.every((word) => name.includes(word))
        ? 1
        : 2;
  };
  function pick<T>(
    rows: T[],
    limit: number,
    fields: (row: T) => [string, ...string[]],
    result: (row: T) => Result,
  ) {
    return rows
      .map((row) => ({ row, score: rank(...fields(row)) }))
      .filter((r) => r.score >= 0)
      .sort((a, b) => a.score - b.score)
      .slice(0, limit)
      .map((r) => result(r.row));
  }
  const visit = (path: string) => () => {
    close();
    navigate(path);
  };
  const projectName = (id: string) =>
    data.projects.find((p) => p.id === id)?.name ?? "";
  const found = (kind: string, icon: ReactNode, rows: Text[] = []) =>
    rows.flatMap((row): Result[] => {
      const task = data.tasks.find((t) => t.id === row.task_id);
      return task
        ? [
            {
              id: kind + row.id,
              group: kind,
              title: row.text,
              note: task.task_code,
              icon,
              go: () => openTask(task.id),
            },
          ]
        : [];
    });
  const live = settled === text && text.length >= 3 ? remote.data : undefined;
  const results: Result[] = [
    ...pick(
      data.projects.filter((p) => text || p.status !== "Archived"),
      5,
      (p) => [p.name, p.code, p.client, p.description],
      (p) => ({
        id: p.id,
        group: "Projects",
        title: p.name,
        note: p.code + (p.status === "Archived" ? " · Archived" : ""),
        icon: <FolderKanban />,
        go: visit("/projects/" + p.id),
      }),
    ),
    ...(text
      ? [
          ...pick(
            data.tasks,
            8,
            (t) => [t.task_code + " " + t.name, t.name, t.description],
            (t) => ({
              id: t.id,
              group: "Tasks",
              title: t.name,
              note: t.task_code + " · " + t.status,
              icon: <SquareCheckBig />,
              go: () => openTask(t.id),
            }),
          ),
          ...pick(
            [
              ...data.modules.map((m) => ({ ...m, kind: "Module" })),
              ...data.features.map((f) => ({ ...f, kind: "Feature" })),
            ],
            5,
            (m) => [m.name, m.description],
            (m) => ({
              id: m.id,
              group: "Modules and features",
              title: m.name,
              note: m.kind + " · " + projectName(m.project_id),
              icon: <Boxes />,
              go: visit(`/projects/${m.project_id}/modules`),
            }),
          ),
          ...pick(
            data.members,
            5,
            (m) => [m.profiles.display_name],
            (m) => ({
              id: m.user_id,
              group: "People",
              title: m.profiles.display_name,
              note: m.role,
              icon: <UserRound />,
              go: visit("/team/" + m.user_id),
            }),
          ),
        ]
      : []),
    ...pick(
      pages,
      text ? 3 : pages.length,
      (p) => [p.label],
      (p) => ({
        id: p.path,
        group: "Go to",
        title: p.label,
        icon: <SquareArrowOutUpRight />,
        go: visit(p.path),
      }),
    ),
    ...found("Work logs", <NotebookPen />, live?.logs),
    ...found("Comments", <MessageSquare />, live?.comments),
  ];
  const current = Math.min(active, results.length - 1);
  const searching = text.length >= 3 && (settled !== text || remote.isPending);
  const move = (step: number) => {
    const next = (current + step + results.length) % results.length;
    setActive(next);
    document
      .getElementById("result-" + next)
      ?.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <div className="relative">
        <Magnifier className="absolute left-3 top-2.5 text-muted" />
        <input
          autoFocus
          className="!pl-9"
          role="combobox"
          aria-label="Search the workspace"
          aria-expanded
          aria-controls="search-results"
          aria-activedescendant={
            results.length ? "result-" + current : undefined
          }
          placeholder="Search projects, tasks, people and notes"
          maxLength={100}
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (!results.length) return;
            if (e.key === "ArrowDown") move(1);
            else if (e.key === "ArrowUp") move(-1);
            else if (e.key === "Enter") results[current].go();
            else return;
            e.preventDefault();
          }}
        />
      </div>
      <div
        id="search-results"
        role="listbox"
        aria-label="Results"
        className="mt-3 -mx-3 max-h-[55vh] overflow-auto"
      >
        {results.map((r, i) => (
          <div key={r.id} role="presentation">
            {results[i - 1]?.group !== r.group && (
              <p className="px-3 pt-3 pb-1 text-xs font-medium text-muted">
                {r.group}
              </p>
            )}
            <div
              id={"result-" + i}
              role="option"
              aria-selected={i === current}
              className="search-result"
              onMouseMove={() => setActive(i)}
              onClick={r.go}
            >
              {r.icon}
              <span className="truncate">{r.title}</span>
              <span className="ml-auto shrink-0 pl-3 text-xs text-muted">
                {r.note}
              </span>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs text-muted" role="status">
        {remote.error && text.length >= 3
          ? "Work logs and comments could not be searched. " +
            remote.error.message
          : searching
            ? "Searching work logs and comments…"
            : results.length
              ? "↑ ↓ to move · Enter to open"
              : `Nothing matches “${text}”.`}
      </p>
    </>
  );
}
