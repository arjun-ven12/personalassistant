import {
  LabHandoffAcceptSchema,
  LabHandoffChallengeSchema,
} from "@alexa-control/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { ApiClient } from "./api.js";

export type LabHandoffPeer = { role: "issuer" | "receiver"; origin: string };

export function LabHandoffReceiver({
  apiClient,
  issuer,
  compact = false,
}: {
  apiClient: ApiClient;
  issuer: string;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);

  function signIn() {
    const popup = window.open("about:blank", "_blank");
    if (!popup) {
      setMessage("Allow pop-ups for this site to sign in.");
      return;
    }
    setPending(true);
    setMessage("Continue in the Athena sign-in window.");
    const stop = () => {
      window.removeEventListener("message", receive);
      window.clearInterval(monitor);
      popup.close();
    };
    function receive(event: MessageEvent<unknown>) {
      if (event.source !== popup || event.origin !== issuer) return;
      const data = LabHandoffAcceptSchema.safeParse(event.data);
      if (!data.success) return;
      stop();
      void apiClient
        .acceptLabHandoff(data.data.proof)
        .then(() => queryClient.invalidateQueries({ queryKey: ["auth-session"] }))
        .catch(() =>
          setMessage("Lab sign-in was denied. Start a new sign-in to retry."),
        )
        .finally(() => setPending(false));
    }
    const expiry = Date.now() + 180_000;
    const monitor = window.setInterval(() => {
      if (!popup.closed && Date.now() < expiry) return;
      stop();
      setPending(false);
      setMessage("The sign-in window closed or expired. Start a new sign-in to retry.");
    }, 500);
    cleanup.current = stop;
    window.addEventListener("message", receive);
    void apiClient
      .beginLabHandoff()
      .then(({ challenge }) => {
        if (!popup.closed) popup.location.replace(`${issuer}/lab-sign-in#${challenge}`);
      })
      .catch(() => {
        stop();
        setPending(false);
        setMessage("The Lab could not start sign-in.");
      });
  }

  const controls = (
    <>
      {!compact && <h1>Athena Lab sign in</h1>}
      <button disabled={pending} onClick={signIn} type="button">
        Continue with Athena
      </button>
      {message && <p role="status">{message}</p>}
    </>
  );
  return compact ? controls : (
    <main className="auth-shell">
      <section className="auth-card">{controls}</section>
    </main>
  );
}

export function LabHandoffIssuer({
  apiClient,
  audience,
}: {
  apiClient: ApiClient;
  audience: string;
}) {
  const [challenge] = useState(() =>
    LabHandoffChallengeSchema.safeParse(window.location.hash.slice(1)),
  );
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const opener = window.opener as Window | null;

  async function continueToLab() {
    if (!opener || !challenge.success) return;
    setPending(true);
    try {
      const proof = await apiClient.issueLabHandoff(challenge.data);
      opener.postMessage(proof, audience);
      setMessage("Return to the Athena Lab tab.");
    } catch {
      setMessage("This Athena account could not authorize Lab sign-in.");
      setPending(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-card">
        <h1>Continue to Athena Lab</h1>
        {opener && challenge.success ? (
          <button disabled={pending} onClick={() => void continueToLab()} type="button">
            Authorize Lab sign-in
          </button>
        ) : (
          <p>Start sign-in from the Athena Lab tab.</p>
        )}
        <p role="status">{message}</p>
      </section>
    </main>
  );
}
