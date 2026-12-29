import { Component, type ReactNode } from "react";
import { Button } from "./ui";

/** Loading, error and empty messages for one query. Renders nothing once there is data to show. */
export function QueryState({
  query,
  empty,
  className = "p-5",
}: {
  query: {
    data?: unknown;
    error: Error | null;
    isPending: boolean;
    refetch: () => unknown;
  };
  empty?: string;
  className?: string;
}) {
  if (query.error)
    return (
      <div role="alert" className={className}>
        <p className="mb-3 text-red-600 dark:text-red-400">
          {query.error.message}
        </p>
        <Button onClick={() => query.refetch()}>Try again</Button>
      </div>
    );
  if (query.isPending)
    return <p className={className + " text-muted"}>Loading…</p>;
  if (empty && Array.isArray(query.data) && !query.data.length)
    return <p className={className + " text-muted"}>{empty}</p>;
  return null;
}

/** Keeps the rest of the app usable when one screen fails. Changing `reset` tries again. */
export class ErrorBoundary extends Component<
  { children: ReactNode; reset?: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: { reset?: string }) {
    if (this.state.failed && previous.reset !== this.props.reset)
      this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <section role="alert" className="p-5">
        <h2 className="mb-2">This screen could not be shown</h2>
        <p className="mb-4 text-muted">
          Your saved work is not affected. Reload the page to continue.
        </p>
        <Button onClick={() => location.reload()}>Reload</Button>
      </section>
    );
  }
}
