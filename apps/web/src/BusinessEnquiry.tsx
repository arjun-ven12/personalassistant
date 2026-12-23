import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BusinessEnquiryRequestSchema,
  CommercialAccountConfigurationSchema,
  type BusinessEnquiryRequest,
} from "@alexa-control/shared";
import { useState } from "react";
import type { ApiClient } from "./api.js";

export function BusinessEnquiry({ apiClient }: { apiClient: ApiClient }) {
  const [input, setInput] = useState<BusinessEnquiryRequest>({
    organisation: "",
    contactEmail: "",
    interest: "Bespoke AI solutions",
    description: "",
    requestId: crypto.randomUUID(),
  });
  const send = useMutation({
    mutationFn: () => apiClient.createBusinessEnquiry(input),
  });
  return (
    <details className="commercial-admin">
      <summary>Athena Business enquiries</summary>
      <p>
        Bespoke AI systems, private infrastructure, software, automation and
        implementation support. Submit a brief for internal review.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send.mutate();
        }}
      >
        <label>
          Organisation
          <input
            required
            maxLength={160}
            value={input.organisation}
            onChange={(event) =>
              setInput({ ...input, organisation: event.target.value })
            }
          />
        </label>
        <label>
          Contact email
          <input
            type="email"
            required
            value={input.contactEmail}
            onChange={(event) =>
              setInput({ ...input, contactEmail: event.target.value })
            }
          />
        </label>
        <label>
          Interest
          <select
            value={input.interest}
            onChange={(event) =>
              setInput({
                ...input,
                interest: BusinessEnquiryRequestSchema.shape.interest.parse(
                  event.target.value,
                ),
              })
            }
          >
            {BusinessEnquiryRequestSchema.shape.interest.options.map((item) => (
              <option key={item}>{item}</option>
            ))}
          </select>
        </label>
        <label>
          Project brief
          <textarea
            required
            maxLength={1000}
            value={input.description}
            onChange={(event) =>
              setInput({ ...input, description: event.target.value })
            }
          />
        </label>
        <button disabled={send.isPending || send.isSuccess}>Submit enquiry</button>
        {send.error && <p role="alert">{send.error.message}</p>}
        {send.isSuccess && <p role="status">Enquiry saved for administrator review.</p>}
      </form>
    </details>
  );
}
export function CommercialAccountAdmin({
  apiClient,
  sandboxConfigured,
}: {
  apiClient: ApiClient;
  sandboxConfigured: boolean;
}) {
  const client = useQueryClient();
  const accounts = useQuery({
    queryKey: ["commercial-admin-accounts"],
    queryFn: apiClient.getCommercialAccounts,
  });
  const enquiries = useQuery({
    queryKey: ["commercial-admin-enquiries"],
    queryFn: apiClient.getBusinessEnquiries,
  });
  const [record, setRecord] = useState("");
  const [password, setPassword] = useState("");
  const [selected, setSelected] = useState("");
  const [customerId, setCustomerId] = useState("");
  const binding = useMutation({
    mutationFn: async () => {
      const challenge = await apiClient.createRecentAuthChallenge(
        "commercial_configuration",
      );
      await apiClient.verifyRecentPassword({
        challengeId: challenge.challengeId,
        challengeToken: challenge.challengeToken,
        password,
      });
      return apiClient.bindSandboxCustomer({
        ownerId: selected,
        provider: "PADDLE",
        environment: "SANDBOX",
        customerId,
      });
    },
    onSettled: () => setPassword(""),
  });
  const save = useMutation({
    mutationFn: async () => {
      const update = CommercialAccountConfigurationSchema.parse(JSON.parse(record));
      if (update.account.ownerId !== selected)
        throw new Error("Select the registered account to edit.");
      const challenge = await apiClient.createRecentAuthChallenge(
        "commercial_configuration",
      );
      await apiClient.verifyRecentPassword({
        challengeId: challenge.challengeId,
        challengeToken: challenge.challengeToken,
        password,
      });
      return apiClient.saveCommercialAccount(update);
    },
    onSuccess: (value) => {
      setRecord(JSON.stringify(value, null, 2));
      void client.invalidateQueries({ queryKey: ["commercial-admin-accounts"] });
    },
    onSettled: () => setPassword(""),
  });
  return (
    <section className="commercial-admin">
      <h3>Registered commercial accounts</h3>
      <p>
        Review account-level limits, promotional and grandfathered access, feature
        overrides and Business contracts. Customer signup creates an independent Free
        account.
      </p>
      {accounts.data?.length === 0 && <p>No provisioned commercial accounts.</p>}
      {accounts.error && <p role="alert">Account records could not be loaded.</p>}
      {accounts.data?.map((item) => (
        <button
          className="text-button"
          key={item.account.ownerId}
          onClick={() => {
            setSelected(item.account.ownerId);
            setRecord(
              JSON.stringify({ version: item.version, account: item.account }, null, 2),
            );
          }}
        >
          {item.displayName} · {item.email} · {item.account.plan}
        </button>
      ))}
      {selected && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <label>
            Account configuration
            <textarea
              rows={16}
              value={record}
              onChange={(event) => setRecord(event.target.value)}
            />
          </label>
          <label>
            Confirm account password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </label>
          <button disabled={!password || save.isPending}>
            Save existing account configuration
          </button>
          {save.error && <p role="alert">{save.error.message}</p>}
          {sandboxConfigured && (
            <>
              <label>
                Verified Paddle sandbox customer ID
                <input
                  value={customerId}
                  onChange={(event) => setCustomerId(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={!password || !customerId || binding.isPending}
                onClick={() => binding.mutate()}
              >
                Verify and bind payment customer
              </button>
              {binding.error && <p role="alert">{binding.error.message}</p>}
              {binding.isSuccess && (
                <p role="status">Sandbox payment account linked.</p>
              )}
            </>
          )}
        </form>
      )}
      <h3>Business enquiries</h3>
      {enquiries.data?.length === 0 && <p>No enquiries received.</p>}
      {enquiries.error && <p role="alert">Enquiries could not be loaded.</p>}
      {enquiries.data?.map((item) => (
        <article key={item.id}>
          <div>
            <strong>{item.organisation}</strong>
            <span>{item.contactEmail}</span>
            <span>{item.interest}</span>
            <p>{item.description}</p>
          </div>
          <small>{new Date(item.createdAt).toLocaleString()}</small>
        </article>
      ))}
    </section>
  );
}
