import { HomeCommandCenter } from "./HomeCommandCenter.js";
import type { ApiClient } from "./api.js";

export const Dashboard = ({ apiClient, privateWorkspace = true }: { apiClient: ApiClient; privateWorkspace?: boolean }) => (
  <HomeCommandCenter apiClient={apiClient} privateWorkspace={privateWorkspace} />
);
