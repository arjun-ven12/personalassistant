import { Layers, ChevronDown } from "lucide-react";
import { BusinessEnquiry, CommercialAccountAdmin } from "./BusinessEnquiry.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ProductFeatureSchema,
  ProductPlanSchema,
  type ProductPlanConfiguration,
} from "@alexa-control/shared";
import type { ApiClient } from "./api.js";

const emptyPlan = (
  plan: ProductPlanConfiguration["plan"],
): ProductPlanConfiguration => ({
  plan,
  version: 0,
  enabled: false,
  entitlements: {
    features: [],
    models: [],
    integrations: [],
    limits: {
      dailyUnits: 0,
      monthlyUnits: 0,
      agentConcurrency: 0,
      workflowSteps: 0,
      automationRunsPerDay: 0,
      storageBytes: 0,
      projects: 0,
      priority: 0,
    },
  },
  monthlyPriceId: null,
  annualPriceId: null,
  usagePriceId: null,
});

export function CommercialSettings({ apiClient }: { apiClient: ApiClient }) {
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ["commercial-status"],
    queryFn: apiClient.getCommercialStatus,
    retry: false,
  });
  const [confirming, setConfirming] = useState(false);
  const switchPlan = useMutation({
    mutationFn: apiClient.changePreviewPlan,
    onSuccess: async () => {
      setConfirming(false);
      await client.invalidateQueries({ queryKey: ["commercial-status"] });
    },
    onError: async () => {
      await client.invalidateQueries({ queryKey: ["commercial-status"] });
    },
  });
  const [plan, setPlan] = useState<ProductPlanConfiguration | null>(null);
  const [password, setPassword] = useState("");
  const [checkoutPassword, setCheckoutPassword] = useState("");
  const [checkoutSku, setCheckoutSku] = useState<
    "PRO_MONTHLY" | "PRO_ANNUAL" | "USAGE_PACK" | "PORTAL"
  >("PRO_MONTHLY");
  const [checkoutId, setCheckoutId] = useState(() => crypto.randomUUID());
  const checkout = useMutation({
    mutationFn: async () => {
      const challenge =
        await apiClient.createRecentAuthChallenge("commercial_checkout");
      await apiClient.verifyRecentPassword({
        challengeId: challenge.challengeId,
        challengeToken: challenge.challengeToken,
        password: checkoutPassword,
      });
      if (checkoutSku === "PORTAL") return (await apiClient.getSandboxPortal()).url;
      return (await apiClient.startSandboxCheckout(checkoutSku, checkoutId))
        .checkoutUrl;
    },
    onSettled: () => setCheckoutPassword(""),
  });
  const save = useMutation({
    mutationFn: async (input: ProductPlanConfiguration) => {
      const challenge = await apiClient.createRecentAuthChallenge(
        "commercial_configuration",
      );
      await apiClient.verifyRecentPassword({
        challengeId: challenge.challengeId,
        challengeToken: challenge.challengeToken,
        password,
      });
      return apiClient.saveCommercialPlan({
        ...input,
        entitlements: {
          ...input.entitlements,
          models: input.entitlements.models.filter(Boolean),
          integrations: input.entitlements.integrations.filter(Boolean),
        },
      });
    },
    onSuccess: (updated) => {
      setPlan(updated);
      void client.invalidateQueries({ queryKey: ["commercial-status"] });
    },
    onSettled: () => setPassword(""),
  });
  useEffect(() => {
    if (
      status.data?.checkoutAvailable &&
      checkoutSku !== "PORTAL" &&
      !status.data.sandboxSkus.includes(checkoutSku)
    )
      setCheckoutSku(status.data.sandboxSkus[0] ?? "PORTAL");
  }, [status.data, checkoutSku]);
  if (!status.data)
    return (
      <section>
        <h2>Product access</h2>
        <p>
          {status.isError
            ? "Commercial account information is unavailable."
            : "Loading account access…"}
        </p>
      </section>
    );
  const account = status.data.account;
  const current = account?.plan;
  const target = current === "PRO" ? "FREE" : "PRO";
  const eligible = status.data.previewPro && account?.state === "ACTIVE" &&
    !account.validUntil && !account.featureOverrides.length &&
    (current === "FREE" || (current === "PRO" && account.source === "PROMOTION"));
  return (
    <section className="account-panel account-product">
      <h2>Product access</h2>
      <div className="account-plan">
        <span className="account-plan-icon"><Layers size={22}/></span>
        <div>
          <strong>{status.data.account ? "Athena " + status.data.account.plan.toLowerCase().replace(/^./, c => c.toUpperCase()) : "Private workspace"}</strong>
          <small>{status.data.account?.state === "ACTIVE" ? "Active plan" : status.data.account?.state ?? "Owner account"}</small>
        </div>
        {status.data.availableUnits !== null && <div className="account-units">
          <strong>{status.data.availableUnits.toLocaleString()}</strong>
          <small>Units available</small>
        </div>}
      </div>
      {eligible && (current === "FREE" || current === "PRO") && (
        <div className="account-switch">
          {confirming ? <>
            <p>{target === "PRO"
              ? "Pro preview includes higher limits and access to Demonstrations and Spatial. No payment required."
              : "Free limits apply immediately. You’ll lose access to Pro features. Your saved work and preferences stay intact."}</p>
            <div>
              <button type="button" disabled={switchPlan.isPending} onClick={() => setConfirming(false)}>Cancel</button>
              <button type="button" disabled={switchPlan.isPending}
                onClick={() => switchPlan.mutate({current,target})}>
                {switchPlan.isPending ? "Switching…" : target === "PRO" ? "Confirm upgrade" : "Confirm downgrade"}
              </button>
            </div>
          </> : <button type="button" disabled={switchPlan.isPending} onClick={() => {
            switchPlan.reset();
            setConfirming(true);
          }}>{target === "PRO" ? "Upgrade to Pro" : "Downgrade to Free"}</button>}
          {switchPlan.isError && <p role="alert">{switchPlan.error.message}</p>}
          {switchPlan.isSuccess && <p role="status">Plan changed successfully.</p>}
        </div>
      )}
      {status.data.effectiveEntitlements && <details className="account-disclosure" open>
        <summary>Current allowances <ChevronDown size={16}/></summary>
        <dl className="account-allowances">
          {Object.entries(status.data.effectiveEntitlements.limits).map(([key, value]) => (
            <div key={key}>
              <dt>{({
                dailyUnits: "Daily units", monthlyUnits: "Monthly units", agentConcurrency: "Concurrent agents",
                workflowSteps: "Steps per workflow", automationRunsPerDay: "Daily automations",
                storageBytes: "Storage (bytes)", projects: "Projects", priority: "Priority",
              } as Record<string,string>)[key] ?? key}</dt>
              <dd>{value.toLocaleString()}</dd>
            </div>
          ))}
        </dl>
      </details>}
      {status.data.account && <details className="account-disclosure">
        <summary>Compare plans <ChevronDown size={16}/></summary>
        <div className="account-comparison">
          <div><h3>Free</h3><p>5 active agents, 3 workflows and 5 campaigns.</p></div>
          <div><h3>Pro</h3><p>15 active agents, 10 workflows, demonstrations, activity and spatial tools.</p></div>
          <div><h3>Business</h3><p>Company management, services and agent experiments by agreement.</p></div>
        </div>
        <p>Plan targets are under review. Your current allowances appear above.</p>
      </details>}
      {status.data.checkoutAvailable && (
        <section className="commercial-admin">
          <h3>Sandbox billing</h3>
          <p>Test a subscription or credit purchase using Paddle sandbox.</p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              checkout.mutate();
            }}
          >
            <label>
              Action
              <select
                value={checkoutSku}
                onChange={(event) => {
                  const value = event.target.value as typeof checkoutSku;
                  setCheckoutSku(value);
                  setCheckoutId(crypto.randomUUID());
                  checkout.reset();
                }}
              >
                {status.data.sandboxSkus.map((sku) => (
                  <option key={sku} value={sku}>
                    {sku.replaceAll("_", " ")}
                  </option>
                ))}
                <option value="PORTAL">Manage sandbox billing</option>
              </select>
            </label>
            <label>
              Confirm account password
              <input
                type="password"
                autoComplete="current-password"
                value={checkoutPassword}
                onChange={(event) => setCheckoutPassword(event.target.value)}
              />
            </label>
            <button
              disabled={
                !checkoutPassword ||
                checkout.isPending ||
                (checkoutSku !== "PORTAL" &&
                  !status.data.sandboxSkus.includes(checkoutSku))
              }
            >
              Prepare sandbox session
            </button>
            {checkout.error && <p role="alert">{checkout.error.message}</p>}
            {checkout.data && (
              <a href={checkout.data} target="_blank" rel="noreferrer">
                Open Paddle sandbox
              </a>
            )}
          </form>
        </section>
      )}
      {status.data.businessEnquiryAvailable && (
        <BusinessEnquiry apiClient={apiClient} />
      )}
      {status.data.adminAvailable && (
        <CommercialAccountAdmin
          apiClient={apiClient}
          sandboxConfigured={status.data.sandboxProviderConfigured}
        />
      )}
      {status.data.adminAvailable && (
        <section className="commercial-admin">
          <h2>Commercial controls</h2>
          <p>
            Configure approved plan templates. Checkout remains unavailable while
            customer enrollment and billing reconciliation are under review.
          </p>
          <div className="segmented-control">
            {ProductPlanSchema.options.map((name) => (
              <button
                type="button"
                key={name}
                onClick={() =>
                  setPlan(
                    status.data.plans.find((item) => item.plan === name) ??
                      emptyPlan(name),
                  )
                }
              >
                {name}
              </button>
            ))}
          </div>
          {plan && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                save.mutate(plan);
              }}
            >
              <h3>{plan.plan} configuration</h3>
              <label>
                <input
                  type="checkbox"
                  checked={plan.enabled}
                  onChange={(event) =>
                    setPlan({ ...plan, enabled: event.target.checked })
                  }
                />{" "}
                Configured and enabled
              </label>
              <fieldset>
                <legend>Product features</legend>
                {ProductFeatureSchema.options.map((feature) => (
                  <label key={feature}>
                    <input
                      type="checkbox"
                      checked={plan.entitlements.features.includes(feature)}
                      onChange={() =>
                        setPlan({
                          ...plan,
                          entitlements: {
                            ...plan.entitlements,
                            features: plan.entitlements.features.includes(feature)
                              ? plan.entitlements.features.filter(
                                  (item) => item !== feature,
                                )
                              : [...plan.entitlements.features, feature],
                          },
                        })
                      }
                    />
                    {feature.replaceAll("_", " ")}
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend>Allowances</legend>
                {(
                  Object.keys(plan.entitlements.limits) as Array<
                    keyof typeof plan.entitlements.limits
                  >
                ).map((name) => (
                  <label key={name}>
                    {name}
                    <input
                      type="number"
                      min={0}
                      max={name === "priority" ? 100 : Number.MAX_SAFE_INTEGER}
                      value={plan.entitlements.limits[name]}
                      onChange={(event) =>
                        setPlan({
                          ...plan,
                          entitlements: {
                            ...plan.entitlements,
                            limits: {
                              ...plan.entitlements.limits,
                              [name]: Number(event.target.value),
                            },
                          },
                        })
                      }
                    />
                  </label>
                ))}
              </fieldset>
              {(["models", "integrations"] as const).map((name) => (
                <label key={name}>
                  {name} (comma separated)
                  <input
                    value={plan.entitlements[name].join(",")}
                    onChange={(event) =>
                      setPlan({
                        ...plan,
                        entitlements: {
                          ...plan.entitlements,
                          [name]: event.target.value
                            .split(",")
                            .map((item) => item.trim()),
                        },
                      })
                    }
                  />
                </label>
              ))}
              {plan.plan === "PRO" && (
                <>
                  <label>
                    Sandbox monthly price ID
                    <input
                      value={plan.monthlyPriceId ?? ""}
                      onChange={(event) =>
                        setPlan({ ...plan, monthlyPriceId: event.target.value || null })
                      }
                    />
                  </label>
                  <label>
                    Sandbox annual price ID
                    <input
                      value={plan.annualPriceId ?? ""}
                      onChange={(event) =>
                        setPlan({ ...plan, annualPriceId: event.target.value || null })
                      }
                    />
                  </label>
                  <label>
                    Sandbox usage pack price ID
                    <input
                      value={plan.usagePriceId ?? ""}
                      onChange={(event) =>
                        setPlan({ ...plan, usagePriceId: event.target.value || null })
                      }
                    />
                  </label>
                </>
              )}
              <label>
                Confirm account password
                <input
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>
              <button type="submit" disabled={!password || save.isPending}>
                Save reviewed configuration
              </button>
              {save.error && <p role="alert">{save.error.message}</p>}
              {save.isSuccess && <p role="status">Configuration saved.</p>}
            </form>
          )}
        </section>
      )}
    </section>
  );
}
