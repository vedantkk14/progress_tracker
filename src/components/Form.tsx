import { useState, type ReactNode } from "react";
import { Button } from "./ui";

export function Form({
  submit,
  children,
  label,
}: {
  submit: (form: FormData) => Promise<void>;
  children?: ReactNode;
  label: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        const form = new FormData(e.currentTarget);
        setBusy(true);
        setError("");
        try {
          await submit(form);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Please try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      {children}
      {error && (
        <p className="text-red-600 dark:text-red-400" role="alert">
          {error}
        </p>
      )}
      <Button type="submit" variant="primary" disabled={busy}>
        {busy ? "Saving…" : label}
      </Button>
    </form>
  );
}

export function NameField({
  label,
  value = "",
}: {
  label: string;
  value?: string;
}) {
  return (
    <label>
      {label}
      <input
        className="mt-1"
        name="name"
        defaultValue={value}
        maxLength={80}
        required
        pattern=".*\S.*"
      />
    </label>
  );
}
