import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it } from "vitest";
import { ComputeView } from "@alexa-control/shared";
import { createApiClient } from "./api.js";
import { ComputeEditor, RehearsalPanel } from "./CloudCompute.js";

const render = (pro: boolean, scope: string) => {
  const view = ComputeView.parse({
    version: 1,
    profiles: { account: { monthly: 100, localOnly: true, mode: "Cloud" } },
    stopped: false,
    pro,
    available: false,
    running: 3,
    agents: 2,
    updated: null,
    recent: [],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ComputeEditor
        scope={scope}
        view={view}
        apiClient={createApiClient("http://127.0.0.1")}
      />
    </QueryClientProvider>,
  );
};
it("shows unavailable infrastructure and scoped activity without invented prices", () => {
  for (const pro of [true, false]) {
    const html = render(pro, "account");
    expect(html).toContain("Provisioning unavailable");
    expect(html).toContain(pro ? "Provider offline" : "Requires Pro");
    expect(html).toContain("$1.00");
    expect(html).not.toContain("Provision now");
  }
});
it("shows inherited local restrictions and budget controls in a task", () => {
  const html = render(true, "engineering");
  expect(html).toContain("Local");
  expect(html).toContain("Inherit defaults");
  expect(html).toContain("Budget limits");
  expect(html).toContain("Data permissions");
});

it("renders Free and Pro rehearsal controls with explicit synthetic cost labels", () => {
  for (const pro of [false, true]) {
    const view = ComputeView.parse({
      version: 0,
      profiles: {},
      pro,
      available: false,
      rehearsal: true,
      localRehearsal: true,
      stopped: false,
      running: 0,
      agents: 0,
      updated: null,
      recent: [],
    });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RehearsalPanel view={view} apiClient={createApiClient("http://127.0.0.1")} />
      </QueryClientProvider>,
    );
    expect(html).toContain("Review rehearsal");
    expect(html).toContain("Actual charge: $0.00");
    expect(html.includes("Free supports local rehearsal")).toBe(!pro);
    expect(html).not.toContain("Provision now");
  }
});
