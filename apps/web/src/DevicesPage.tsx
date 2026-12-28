import { ComputeShortcut } from "./CloudCompute.js";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiClientError, type ApiClient } from "./api.js";

export const DevicesPage = ({ apiClient, privateWorkspace = true, canRequestPairing = false, engineeringEnabled = false }: {
  apiClient: ApiClient;
  privateWorkspace?: boolean;
  engineeringEnabled?: boolean;
  canRequestPairing?: boolean;
}) => {
  const queryClient = useQueryClient();
  const canManage = privateWorkspace || engineeringEnabled;
  const [confirmation, setConfirmation] = useState<{deviceId:string; action:"approve" | "revoke"}>();
  const [password, setPassword] = useState("");
  const [pairingPollUntil, setPairingPollUntil] = useState<number | null>(null);
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: apiClient.getDevices,
    enabled: canManage,
    refetchInterval: pairingPollUntil !== null ? 1_500 : false,
  });
  const intent = useMutation({
    mutationFn: apiClient.createPairingIntent,
    gcTime: 0,
    onSuccess: async (code) => {
      if (!canManage) return;
      setPairingPollUntil(Date.parse(code.expiresAt));
      await queryClient.invalidateQueries({ queryKey: ["devices"] });
    },
  });

  useEffect(() => {
    if (pairingPollUntil === null) return;
    const remainingMs = pairingPollUntil - Date.now();
    if (remainingMs <= 0) {
      setPairingPollUntil(null);
      return;
    }
    const timeout = window.setTimeout(() => setPairingPollUntil(null), remainingMs);
    return () => window.clearTimeout(timeout);
  }, [pairingPollUntil]);
  const mutateDevice = useMutation({
    mutationFn: async ({
      action,
      deviceId,
    }: {
      action: "approve" | "revoke";
      deviceId: string;
    }) => {
      if (!privateWorkspace) {
        const challenge = await apiClient.createRecentAuthChallenge(action === "approve" ? "approve_engineering_device" : "revoke_trusted_device");
        await apiClient.verifyRecentPassword({challengeId: challenge.challengeId, challengeToken: challenge.challengeToken, password});
      }
      return action === "approve"
        ? apiClient.approveDevice(deviceId)
        : apiClient.revokeDevice(deviceId);
    },
    onSettled: () => setPassword(""),
    onSuccess: async () => {
      setConfirmation(undefined);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["devices"] }),
        queryClient.invalidateQueries({ queryKey: ["workspaces"] }),
        queryClient.invalidateQueries({ queryKey: ["audit"] }),
      ]);
    },
  });

  const decide = (input: {deviceId:string; action:"approve" | "revoke"}) => {
    if (privateWorkspace) mutateDevice.mutate(input);
    else { setPassword(""); setConfirmation(input); }
  };

  return (
    <section className="placeholder-page wide-page" aria-labelledby="device-heading">
      <p className="eyebrow">Registered-device identity</p>
      <h1 id="device-heading">Devices</h1>
      {canManage ? <><p>
        Generate a five-minute pairing code, enter it on the Mac agent, then compare the
        fingerprint before approving the pending device.
      </p>
      <div className="notice">
        Pairing codes are one-use and expire quickly. Generate the code here, paste it
        into the Mac Agent, click Request pairing there, then return here to approve
        the pending device.
      </div></> : <p>{canRequestPairing
        ? "Enter the code in the Mac Agent to request pairing. Device approval and local execution are unavailable for this account."
        : "Mac pairing requests are unavailable for this account."}</p>}
      <div className="pairing-control">
        <button
          data-tour-device="generate"
          disabled={intent.isPending || (!privateWorkspace && !canRequestPairing)}
          onClick={() => intent.mutate()}
          type="button"
        >
          {intent.isPending ? "Generating…" : "Generate pairing code"}
        </button>
        {intent.isError && <p role="alert">{intent.error instanceof ApiClientError && intent.error.status === 429
          ? "Too many pairing requests. Wait 15 minutes and try again."
          : "Could not generate a pairing code. Check your session and try again."}</p>}
        {intent.data && (!canManage || pairingPollUntil !== null) ? (
          <div className="pairing-code" aria-live="polite" data-tour-device="code">
            <strong>{intent.data.pairingCode}</strong>
            <span>
              Paste this exact code into the Mac Agent. Expires{" "}
              {new Date(intent.data.expiresAt).toLocaleTimeString()}.
            </span>
            {pairingPollUntil !== null ? (
              <span>Waiting for the Mac Agent until the code expires. Check that its API endpoint matches this Athena installation.</span>
            ) : null}
          </div>
        ) : intent.data && !devices.data?.some(device => device.trustStatus === "PENDING") ? (
          <p role="status">This code has expired. Generate another code to pair a new device.</p>
        ) : null}
      </div>
      {canManage && <div className="device-list">
        {devices.isError && <p role="alert">Could not load device requests. <button type="button" onClick={() => void devices.refetch()}>Retry</button></p>}
        {mutateDevice.isError && <p role="alert">Device request failed. Check your password and device permissions.</p>}
        {devices.isPending ? <p>Loading devices…</p> : null}
        {devices.data?.length === 0 ? (
          <div className="notice">No devices have requested pairing.</div>
        ) : null}
        {devices.data?.map((device) => (
          <article className="device-card" key={device.id}
            data-tour-device={device.trustStatus === "TRUSTED" ? "trusted" : undefined}>
            <div>
              <span className={`trust-pill trust-${device.trustStatus.toLowerCase()}`}>
                {device.trustStatus}
              </span>
              <h2>{device.deviceName}</h2>
              {device.trustStatus==="TRUSTED" && <ComputeShortcut apiClient={apiClient} scope={`device:${device.id}`}/>}
              <p>{device.deviceType.replace("_", " ")}</p>
              <code>{device.fingerprint}</code>
            </div>
            {confirmation?.deviceId === device.id && <form data-tour-device="confirm" onSubmit={event => {
              event.preventDefault();
              mutateDevice.mutate(confirmation);
            }}>
              <label>Confirm {confirmation.action} with your Athena password
                <input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} />
              </label>
              <button disabled={!password || mutateDevice.isPending} type="submit">Confirm</button>
              <button type="button" disabled={mutateDevice.isPending} onClick={() => { setPassword(""); setConfirmation(undefined); }}>Cancel</button>
            </form>}
            <div className="device-actions">
              {device.trustStatus === "PENDING" ? (
                <button
                  data-tour-device="approve"
                  onClick={() =>
                    decide({
                      action: "approve",
                      deviceId: device.id,
                    })
                  }
                  type="button"
                >
                  Approve
                </button>
              ) : null}
              {device.trustStatus !== "REVOKED" ? (
                <button
                  className="danger-button"
                  onClick={() =>
                    decide({
                      action: "revoke",
                      deviceId: device.id,
                    })
                  }
                  type="button"
                >
                  Revoke
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>}
    </section>
  );
};
