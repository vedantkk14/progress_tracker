import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Auth, Card, captureInvite } from "./features/auth";
import { connect } from "./lib/supabase";
import "./theme.css";

document.documentElement.classList.toggle(
  "dark",
  localStorage.theme === "dark",
);
captureInvite();
const client = connect();
const cache = new QueryClient({
  // The workspace pulse invalidates data when it changes, so it can stay cached until then.
  defaultOptions: { queries: { retry: 1, staleTime: 300000 } },
});
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={cache}>
    <BrowserRouter>
      {client ? (
        <Auth client={client} />
      ) : (
        <Card title="Connect Supabase">
          <p>
            Set the project URL and publishable key in .env.local, then restart
            Vite. See README.md for setup.
          </p>
        </Card>
      )}
    </BrowserRouter>
  </QueryClientProvider>,
);
