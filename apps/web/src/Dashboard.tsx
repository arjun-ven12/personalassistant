import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { usePhone } from "./phoneRoute.js";
import { HomeCommandCenter } from "./HomeCommandCenter.js";
import type { ApiClient } from "./api.js";

export const Dashboard = ({
  apiClient,
  navigate,
  privateWorkspace = true,
}: {
  apiClient: ApiClient;
  navigate: (path: string) => void;
  privateWorkspace?: boolean;
}) =>
  usePhone() ? (
    <PhoneHome
      apiClient={apiClient}
      navigate={navigate}
      privateWorkspace={privateWorkspace}
    />
  ) : (
    <HomeCommandCenter apiClient={apiClient} privateWorkspace={privateWorkspace} />
  );

function PhoneHome({
  apiClient,
  navigate,
  privateWorkspace,
}: {
  apiClient: ApiClient;
  navigate: (path: string) => void;
  privateWorkspace: boolean;
}) {
  const client = useQueryClient();
  const agents = useQuery({
    queryKey: ["agents-dashboard"],
    queryFn: apiClient.getAgentsDashboard,
    refetchInterval: 10000,
  });
  const security = useQuery({
    queryKey: ["security-status"],
    enabled: privateWorkspace,
    queryFn: apiClient.getSecurityStatus,
    refetchInterval: 15000,
  });
  const stop = useMutation({
    mutationFn: apiClient.emergencyStop,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["security-status"] });
      await client.invalidateQueries({ queryKey: ["system-status"] });
    },
  });
  const activeAgents =
    agents.data?.agents.filter((agent) => agent.status === "busy") ?? [];
  return (
    <section className="phone-home" aria-label="Home overview">
      <header>
        <h2>Active agents</h2>
        <button onClick={() => navigate("/agents")}>
          {activeAgents.length > 3 ? "View more" : "All agents"}
        </button>
      </header>
      {agents.isError ? (
        <button onClick={() => void agents.refetch()}>Retry agent activity</button>
      ) : !agents.data ? (
        <p>Checking activity…</p>
      ) : !activeAgents.length ? (
        <p>No agents running</p>
      ) : (
        activeAgents
          .slice(0, 3)
          .map((agent) => <p key={agent.id}>{agent.displayName}</p>)
      )}
      <button onClick={() => navigate("/settings")}>Settings & personalisation</button>
      {privateWorkspace && (
        <button
          className="holo-danger-button"
          disabled={stop.isPending}
          onClick={() => void stop.mutate()}
        >
          {stop.isSuccess || security.data?.emergencyStopActive
            ? "Emergency stop active"
            : "Emergency stop"}
        </button>
      )}
      {stop.isError && <p role="alert">Stop could not be confirmed. Retry.</p>}
    </section>
  );
}
