import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { ApiClientError, type ApiClient } from "./api.js";

export const ApprovalsPage = ({ apiClient, selected }: { apiClient: ApiClient; selected?: string | null }) => {
  const queryClient = useQueryClient();
  const [recentApprovalId, setRecentApprovalId] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const confirmationRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (recentApprovalId) {
      confirmationRef.current?.scrollIntoView({ block: "center" });
      confirmationRef.current?.focus();
    }
  }, [recentApprovalId]);
  const approvals = useQuery({
    queryKey: ["approvals"],
    queryFn: () => apiClient.getApprovals(),
  });
  useEffect(() => {
    if (selected && approvals.data?.some(item => item.id === selected))
      document.getElementById("approval-" + selected)?.focus();
  }, [selected, approvals.data]);
  const business = useQuery({
    queryKey: ["business-operations"],
    queryFn: apiClient.getBusinessOperations,
    refetchInterval: 15_000,
  });
  const recentAuthenticate = useMutation({
    mutationFn: async () => {
      if (!recentApprovalId) throw new Error("No approval selected.");
      const challenge = await apiClient.createRecentAuthChallenge(
        "approve_high_risk_action",
      );
      await apiClient.verifyRecentPassword({
        challengeId: challenge.challengeId,
        challengeToken: challenge.challengeToken,
        password,
      });
      return apiClient.approveApproval(recentApprovalId);
    },
    onSuccess: async () => {
      setRecentApprovalId(null);
      await queryClient.invalidateQueries({ queryKey: ["approvals"] });
    },
    onSettled: () => {
      setPassword("");
    },
  });
  const decide = useMutation({
    mutationFn: ({
      action,
      approvalId,
    }: {
      action: "approve" | "reject" | "cancel";
      approvalId: string;
    }) => {
      if (action === "approve") return apiClient.approveApproval(approvalId);
      if (action === "reject") return apiClient.rejectApproval(approvalId);
      return apiClient.cancelApproval(approvalId);
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["approvals"] }),
        queryClient.invalidateQueries({ queryKey: ["policy-evaluations"] }),
        queryClient.invalidateQueries({ queryKey: ["audit"] }),
      ]);
    },
  });

  return (
    <section className="placeholder-page wide-page governance-page">
      <p className="eyebrow">Digest-bound owner decisions</p>
      <h1>Approvals</h1>
      <p>
        Approvals authorize only the exact canonical proposal. They never call an
        executor. High-risk decisions require a fresh password verification.
      </p>
      {approvals.isPending ? <p>Loading approvals…</p> : null}
      {approvals.error instanceof ApiClientError ? (
        <p className="form-error">{approvals.error.message}</p>
      ) : null}
      {decide.error instanceof Error ? (
        <p className="form-error">{decide.error.message}</p>
      ) : null}
      {approvals.data?.length === 0 ? (
        <div className="notice">No approval requests have been created.</div>
      ) : null}
      <div className="registry-list">
        {approvals.data?.map((approval) => {
          const pending = approval.status === "PENDING";
          const externalAction = business.data?.executions.find((item) => item.approvalId === approval.id);
          const needsRecentAuth =
            approval.approvalRequirement === "recent_authentication";
          return (
            <article key={approval.id} id={"approval-" + approval.id} tabIndex={-1}>
              <div className="registry-card-heading">
                <div>
                  <span className={`trust-pill trust-${approval.status.toLowerCase()}`}>
                    {approval.status}
                  </span>
                  <h2>{approval.toolName}</h2>
                  <p>{approval.humanSummary}</p>
                </div>
                <div className="device-actions">
                  <button
                    disabled={!pending || decide.isPending || recentAuthenticate.isPending}
                    onClick={() => {
                      if (needsRecentAuth) {
                        setPassword("");
                        recentAuthenticate.reset();
                        setRecentApprovalId(approval.id);
                      } else {
                        decide.mutate({
                          action: "approve",
                          approvalId: approval.id,
                        });
                      }
                    }}
                    type="button"
                  >
                    Approve
                  </button>
                  <button
                    className="danger-button"
                    disabled={!pending || decide.isPending || recentAuthenticate.isPending}
                    onClick={() =>
                      decide.mutate({
                        action: "reject",
                        approvalId: approval.id,
                      })
                    }
                    type="button"
                  >
                    Reject
                  </button>
                  <button
                    className="text-button"
                    disabled={!pending || decide.isPending || recentAuthenticate.isPending}
                    onClick={() =>
                      decide.mutate({
                        action: "cancel",
                        approvalId: approval.id,
                      })
                    }
                    type="button"
                  >
                    Cancel
                  </button>
                </div>
              </div>
              <dl>
                <div>
                  <dt>Risk</dt>
                  <dd>{approval.riskLevel}</dd>
                </div>
                <div>
                  <dt>Requirement</dt>
                  <dd>{approval.approvalRequirement}</dd>
                </div>
                <div>
                  <dt>Requested</dt>
                  <dd>{new Date(approval.requestedAt).toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Expires</dt>
                  <dd>{new Date(approval.expiresAt).toLocaleString()}</dd>
                </div>
              </dl>
              {approval.applicationId || approval.workspaceId ? (
                <small>Target: {approval.applicationId ?? approval.workspaceId}</small>
              ) : null}
              {needsRecentAuth && pending ? (
                <div className="notice">
                  Select Approve, then confirm with your Athena password. This
                  authorizes only this request; return to the original action to execute it.
                </div>
              ) : null}
              {externalAction ? <section className="approval-impact"><div><span>IF APPROVED</span><p>The exact {externalAction.capability} action may continue after current policy, capability, and provider checks. {externalAction.references.workflowRunId ? "Its linked workflow branch can resume." : "No linked workflow impact is recorded."}</p></div><div><span>IF REJECTED</span><p>This exact action remains denied. {externalAction.references.taskId || externalAction.references.workflowRunId ? "Its dependent branch remains blocked until a different governed path is selected." : "No downstream dependency is recorded."}</p></div></section> : null}
            </article>
          );
        })}
      </div>
      {recentApprovalId ? (
        <div ref={confirmationRef} role="region" tabIndex={-1} aria-labelledby="recent-auth-title">
          <h2 id="recent-auth-title">Confirm this high-risk approval</h2>
          <p>{approvals.data?.find((approval) => approval.id === recentApprovalId)?.humanSummary}</p>
          <p>
            Re-enter your owner password. The password is submitted directly and is
            never retained by this page.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              recentAuthenticate.mutate();
            }}
          >
            <label>
              Password
              <input
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
                type="password"
                value={password}
              />
            </label>
            <button disabled={!password || recentAuthenticate.isPending} type="submit">
              Authenticate and approve
            </button>
            <button
              className="text-button"
              disabled={recentAuthenticate.isPending}
              onClick={() => {
                setPassword("");
                setRecentApprovalId(null);
              }}
              type="button"
            >
              Cancel
            </button>
          </form>
          {recentAuthenticate.error instanceof Error ? (
            <p className="form-error">{recentAuthenticate.error.message}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
};
