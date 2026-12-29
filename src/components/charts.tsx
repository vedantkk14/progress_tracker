import { useState, type ReactNode } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChartNoAxesColumn, Table2 } from "lucide-react";
import { Button } from "./ui";

type Value = string | number | null;
type Row = Record<string, Value>;
export type Column<T> = {
  label: string;
  value: (row: T) => Value;
  render?: (row: T) => ReactNode;
};
export type Series = { key: string; label: string; color: string };

export function DataTable<T>({
  columns,
  rows,
  empty = "Nothing to show for these filters.",
}: {
  columns: Column<T>[];
  rows: T[];
  empty?: string;
}) {
  if (!rows.length) return <p className="px-5 pb-5 text-muted">{empty}</p>;
  return (
    <div className="overflow-auto compact">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.label}>{c.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {columns.map((c) => (
                <td key={c.label} className="numeric">
                  {c.render ? c.render(row) : (c.value(row) ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A chart with the same numbers available as a table. */
export function ChartCard<T>({
  title,
  columns,
  rows,
  empty,
  control,
  legend,
  children,
}: {
  title: string;
  columns: Column<T>[];
  rows: T[];
  empty?: string;
  control?: ReactNode;
  legend?: Series[];
  children: ReactNode;
}) {
  const [table, setTable] = useState(false);
  return (
    <section>
      <div className="heading">
        <h2>{title}</h2>
        <div className="flex items-center gap-2">
          {control}
          {!empty && (
            <Button
              variant="ghost"
              aria-pressed={table}
              aria-label={
                table ? `Show ${title} as a chart` : `Show ${title} as a table`
              }
              onClick={() => setTable(!table)}
            >
              {table ? <ChartNoAxesColumn /> : <Table2 />}
            </Button>
          )}
        </div>
      </div>
      {empty ? (
        <p className="px-5 pb-5 text-muted">{empty}</p>
      ) : table ? (
        <div className="max-h-72 overflow-auto">
          <DataTable columns={columns} rows={rows} />
        </div>
      ) : (
        <div className="px-5 pb-4">
          {legend && (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted mb-3">
              {legend.map((s) => (
                <span key={s.key}>
                  <i style={{ background: s.color }} /> {s.label}
                </span>
              ))}
            </div>
          )}
          {children}
        </div>
      )}
    </section>
  );
}

const axis = {
  axisLine: false,
  tickLine: false,
  fontSize: 12,
  tick: { fill: "var(--muted)" },
};
const tooltip = {
  contentStyle: {
    background: "var(--panel)",
    borderColor: "var(--border)",
    borderRadius: 8,
    fontSize: 12,
  },
  labelStyle: { color: "var(--ink)", fontWeight: 600 },
  itemStyle: { color: "var(--ink)" },
  isAnimationActive: false,
};
const gap = { stroke: "var(--panel)", strokeWidth: 2 };

export function Columns({
  data,
  label,
  series,
}: {
  data: Row[];
  label: string;
  series: Series[];
}) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={data} margin={{ left: 0, right: 0, top: 6, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey={label} {...axis} minTickGap={12} />
        <YAxis allowDecimals={false} width={36} {...axis} />
        <Tooltip {...tooltip} cursor={{ fill: "var(--soft)" }} />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId="all"
            fill={s.color}
            maxBarSize={24}
            isAnimationActive={false}
            radius={i === series.length - 1 ? [4, 4, 0, 0] : 0}
            {...(series.length > 1 ? gap : {})}
          />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

/** Horizontal bars for comparing people or projects. Totals sit at the tips. */
export function Ranked({
  data,
  label,
  series,
  unit,
}: {
  data: Row[];
  label: string;
  series: Series[];
  unit: string;
}) {
  const rows = data.map((row) => ({
    ...row,
    total:
      Math.round(
        series.reduce((n, s) => n + Number(row[s.key] ?? 0), 0) * 100,
      ) / 100,
  }));
  return (
    <ResponsiveContainer width="100%" height={Math.max(90, rows.length * 34)}>
      <BarChart
        data={rows}
        layout="vertical"
        margin={{ left: 0, right: 44, top: 0, bottom: 0 }}
      >
        <XAxis type="number" hide />
        <YAxis
          type="category"
          dataKey={label}
          width={110}
          interval={0}
          tickFormatter={(v: string) =>
            v.length > 15 ? v.slice(0, 14) + "…" : v
          }
          {...axis}
        />
        <Tooltip
          {...tooltip}
          cursor={{ fill: "var(--soft)" }}
          formatter={(v) => v + unit}
        />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            stackId="all"
            fill={s.color}
            barSize={14}
            isAnimationActive={false}
            radius={i === series.length - 1 ? [0, 4, 4, 0] : 0}
            {...(series.length > 1 ? gap : {})}
          >
            {i === series.length - 1 && (
              <LabelList
                dataKey="total"
                position="right"
                fill="var(--ink)"
                stroke="none"
                fontSize={12}
              />
            )}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

export function PercentLine({ data, label }: { data: Row[]; label: string }) {
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data} margin={{ left: 0, right: 14, top: 8, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" />
        <XAxis dataKey={label} {...axis} minTickGap={24} />
        <YAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          tickFormatter={(v) => v + "%"}
          width={44}
          {...axis}
        />
        <Tooltip {...tooltip} formatter={(v) => v + "%"} />
        <Line
          dataKey="percent"
          name="Progress"
          stroke="var(--series-7)"
          strokeWidth={2}
          strokeLinecap="round"
          isAnimationActive={false}
          dot={{ r: 4, fill: "var(--series-7)", ...gap }}
          activeDot={{ r: 5, ...gap }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

export function Donut({
  data,
  total,
  caption,
}: {
  data: { name: string; value: number; share: number; color: string }[];
  total: number;
  caption: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-6 min-h-[220px]">
      <div className="relative size-44 shrink-0 mx-auto">
        <ResponsiveContainer>
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius="66%"
              outerRadius="100%"
              startAngle={90}
              endAngle={-270}
              isAnimationActive={false}
              {...gap}
            >
              {data.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
            <Tooltip {...tooltip} formatter={(v) => v + " pts"} />
          </PieChart>
        </ResponsiveContainer>
        <div className="absolute inset-0 grid place-content-center text-center pointer-events-none">
          <strong className="text-2xl">{total}</strong>
          <span className="text-xs text-muted">{caption}</span>
        </div>
      </div>
      <ul className="flex-1 min-w-40 text-sm space-y-2">
        {data.map((d) => (
          <li key={d.name} className="flex items-center gap-2">
            <i style={{ background: d.color }} />
            <span className="min-w-0 truncate">{d.name}</span>
            <span className="ml-auto numeric font-medium">{d.share}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
