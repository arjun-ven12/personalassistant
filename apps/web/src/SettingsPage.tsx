import { CloudCompute } from "./CloudCompute.js";
import { useEffect } from "react";
import { ModelConnections } from "./ModelConnections.js";
import { ArrowUpRight, ChevronRight, Laptop, Sparkles, Compass, UserRound } from "lucide-react";
import "./account-settings.css";
import { CommercialSettings } from "./CommercialSettings.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ApiClient } from "./api.js";

export const SettingsPage = ({ apiClient, onPersonalise, email, onReplay, showCompute }: {
  showCompute?: boolean;
  apiClient: ApiClient;
  onPersonalise?: () => void;
  email?: string;
  onReplay?: (() => void) | undefined;
}) => {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (showCompute) document.getElementById("account-compute")?.scrollIntoView();
  }, [showCompute]);
  const sessions = useQuery({
    queryKey: ["sessions"],
    queryFn: apiClient.getSessions,
  });
  const revoke = useMutation({
    mutationFn: apiClient.revokeSession,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["auth-session"] }),
      ]);
    },
  });

  return (
    <section className="account-settings" aria-labelledby="settings-heading">
      <header className="account-header">
        <span className="account-avatar">{email ? email[0]?.toUpperCase() : <UserRound />}</span>
        <div><h1 id="settings-heading">Account settings</h1>{email && <p>{email}</p>}</div>
      </header>
      <div id="account-compute"><CloudCompute apiClient={apiClient}/></div>
      <div className="account-grid">
        <CommercialSettings apiClient={apiClient} />
        <ModelConnections apiClient={apiClient} mode="settings"/>
        <section className="account-panel account-preferences">
          <h2>Workspace</h2>
          {onPersonalise && <button type="button" onClick={onPersonalise}>
            <Sparkles size={19}/><span>Personalise Athena<small>Roles, goals and AI experience</small></span><ChevronRight size={16}/>
          </button>}
          <a href="/skills"><Compass size={19}/><span>Skills<small>Learned capabilities and health</small></span><ArrowUpRight size={16}/></a>
          {onReplay && <button type="button" onClick={onReplay}>
            <UserRound size={19}/><span>Replay tour<small>Explore your workspace</small></span><ChevronRight size={16}/>
          </button>}
        </section>
      </div>
      <section className="account-panel account-sessions">
        <h2>Sessions</h2>
        <p>Revoke a session to sign out that device immediately.</p>
        {sessions.isPending && <p>Loading sessions…</p>}
        {sessions.isError && <p role="alert">Sessions unavailable. <button onClick={() => void sessions.refetch()}>Retry</button></p>}
        {revoke.isError && <p role="alert">Could not revoke the session. Try again.</p>}
        {sessions.data?.map((session) => (
          <article key={session.id}>
            <Laptop size={21} />
            <div>
              <strong>{session.current ? "Current session" : "Session"}</strong>
              <span>{session.ipAddress}</span>
            </div>
            <small>
              Last seen {new Date(session.lastSeenAt).toLocaleString()} · expires{" "}
              {new Date(session.expiresAt).toLocaleString()}
            </small>
            {session.revokedAt ? (
              <span className="trust-pill trust-revoked">REVOKED</span>
            ) : (
              <button
                disabled={revoke.isPending}
                className="session-revoke"
                onClick={() => revoke.mutate(session.id)}
                type="button"
              >
                Revoke
              </button>
            )}
          </article>
        ))}
      </section>
    </section>
  );
};
