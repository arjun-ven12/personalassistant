import type { OnboardingPreferences } from "@alexa-control/shared";

export type Layout = NonNullable<OnboardingPreferences["home"]>;
export type Pin = Layout["pins"][number];
export type Section = Layout["sections"][number];
export type Topic = Layout["topics"][number];

export const headings = {
  progress: "In progress",
  shortcuts: "Shortcuts",
  chats: "Recent conversations",
  work: "Recent deliverables",
  activity: "Recent activity",
  compute: "Devices & compute",
};
export const options = {
  goals: "Objectives",
  agents: "Agents",
  workflows: "Workflows",
  conversations: "Conversations",
  documents: "Documents",
  engineering: "Engineering",
  campaigns: "Campaigns",
  integrations: "Integration alerts",
  schedules: "Upcoming schedules",
};
export const defaults: Layout = {
  sections: ["progress", "shortcuts", "chats", "work", "activity", "compute"],
  hidden: [],
  topics: Object.keys(options) as Topic[],
  pins: [],
  recommendations: true,
};
