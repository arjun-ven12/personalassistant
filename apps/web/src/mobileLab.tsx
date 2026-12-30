import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { LabHandoffOriginSchema } from "@alexa-control/shared";
import { App } from "./App.js";
import { createApiClient } from "./api.js";
import { expireSessionQueryCache } from "./sessionQueryCache.js";
import "./styles.css";
import "./phone.css";

const apiClient = createApiClient("");
const issuer = LabHandoffOriginSchema.safeParse(
  import.meta.env.VITE_LAB_HANDOFF_PEER_ORIGIN,
);
const handoffIssuer =
  import.meta.env.VITE_LAB_HANDOFF_ROLE === "receiver" &&
  issuer.success &&
  issuer.data !== location.origin
    ? issuer.data
    : undefined;
const handoffAudience =
  import.meta.env.VITE_LAB_HANDOFF_ROLE === "issuer" &&
  issuer.success &&
  issuer.data !== location.origin
    ? issuer.data
    : undefined;
const client: QueryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => expireSessionQueryCache(client, error),
  }),
  mutationCache: new MutationCache({
    onError: (error) => expireSessionQueryCache(client, error),
  }),
  defaultOptions: {
    queries: { retry: false, staleTime: 5000, refetchOnWindowFocus: "always" },
    mutations: { networkMode: "always", retry: false },
  },
});

window.addEventListener("athena-lab-resume", () => {
  if (navigator.onLine) void client.invalidateQueries({ refetchType: "active" });
});

const target = document.getElementById("root");
if (!target) throw new Error("Athena root is missing");
createRoot(target).render(
  <QueryClientProvider client={client}>
    <App {...(handoffAudience ? { handoffAudience } : {})} apiClient={apiClient} native {...(handoffIssuer ? { handoffIssuer } : {})} />
  </QueryClientProvider>,
);
