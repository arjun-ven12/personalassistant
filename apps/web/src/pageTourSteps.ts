export type PageStep = {
  target: string;
  title: string;
  copy: string;
};

// Select only controls rendered by the current page. Optional controls disappear
// from the guide when their tab, plan or permission is unavailable.
export const pageTourSteps: Record<string, PageStep[]> = {
  "/": [
    {target: ".phone-home header", title: "Active agents", copy: "See which agents are busy. Open Agents for the full team."},
    {target: ".workspace-recommendations button", title: "Your shortcuts", copy: "Start with a tool suggested from your roles and goals. You can change these in Settings."},
    {target: ".command-core-tag", title: "Athena Brain", copy: "Select a node in the globe to see its activity and supporting evidence in the adjacent panel."},
    {target: ".command-metric-grid > :nth-child(2)", title: "Mac connection", copy: "Check whether your Mac Agent is online. Open Devices to pair it before building a local project."},
  ],
  "/voice": [
    {target: "#Voice-session-tab", title: "Voice session", copy: "Use the session controls to manage your microphone. You can also type a request."},
    {target: '[aria-label="Voice command"]', title: "Try a request", copy: "Ask a question or describe the task you want to do. Review any proposed action before approving it."},
    {target: "#Voice-personality-tab", title: "Personality", copy: "Choose how Athena speaks and responds to you."},
  ],
  "/conversation": [
    {target: ".phone-ask form", title: "Ask Athena", copy: "Type a message or tap the microphone to speak."},
    {target: ".phone-ask select", title: "Conversation history", copy: "Select a conversation to see previous messages."},
    {target: "#Conversation-page-title", title: "Conversation history", copy: "Revisit earlier conversations, inspect individual turns and review saved moments."},
    {target: '[aria-label="Search conversation history"]', title: "Find a conversation", copy: "Search by topic or phrase. Select a result to inspect the conversation."},
    {target: '[aria-label="Filter conversation route"]', title: "Filter results", copy: "Choose a route to narrow the history to a particular kind of request."},
  ],
  "/memory": [
    {target: "#Memory-memories-tab", title: "Personal memory", copy: "Review the information Athena remembers about your work."},
    {target: '[aria-label="Search cognitive items"]', title: "Search memory", copy: "Find a saved preference or fact, then select it to see its source."},
    {target: "#Memory-knowledge-tab", title: "Knowledge", copy: "Explore relationships between topics and saved information."},
    {target: "#Memory-retrieval-tab", title: "Retrieval", copy: "Review how Athena finds relevant context for a request."},
  ],
  "/automation": [
    {target: "#Automation-tasks-tab", title: "Tasks and schedules", copy: "Track individual tasks and organise recurring work here."},
    {target: ".policy-form .command-row input", title: "Add a task", copy: "Describe one action, such as preparing a weekly update. Review the task before submitting it."},
    {target: "#Automation-commands-tab", title: "Reusable commands", copy: "Save instructions you use often so you can call them again."},
    {target: "#Automation-demonstrations-tab", title: "Demonstrations", copy: "Review a recorded process and its proposed steps before saving a skill."},
    {target: "#Automation-history-tab", title: "History", copy: "Check previous commands and their outcomes."},
  ],
  "/automation?tab=demonstrations": [
    {target: ".command-recorder-launch", title: "Record a demonstration", copy: "Choose Create command to name your recording. Recording begins only when you select Start."},
    {target: ".studio-events h2", title: "Follow your actions", copy: "As you use Athena, check that the recorded actions match the task you want to teach."},
    {target: ".studio-workflow h2", title: "Check the sequence", copy: "Stop recording to review how Athena interpreted each step and its target."},
    {target: ".studio-review h2", title: "Review the command", copy: "Check the request, risk and approval requirements before saving. You can add a voice phrase here."},
    {target: ".studio-skills h2", title: "Test your skill", copy: "Validate dependencies and simulate the skill before saving it for reuse."},
    {target: ".studio-analytics h2", title: "Review performance", copy: "Look for frequent failures and long runs. Review any suggested changes before approving them."},
  ],
  "/agents": [
    {target: ".agent-operations-tabs button:first-child", title: "Specialists", copy: "Explore specialists by role. Choose one that fits the work you want to delegate."},
    {target: ".agent-operations-tabs button:nth-child(2)", title: "Workforce", copy: "See how specialists are assigned and how work is coordinated across the team."},
    {target: ".agent-task-panel textarea", title: "Delegate a task", copy: "Give the specialist a clear outcome and the context it needs. Review the task before submitting."},
    {target: ".agent-task-history-panel h2", title: "Task history", copy: "Check the result of a previous task and see which specialist handled it."},
  ],
  "/workflows": [
    {target: ".workflow-page-header .workflow-primary-action", title: "Create a workflow", copy: "Build a repeatable sequence, such as researching a topic and drafting a report."},
    {target: ".workflow-tabs button:first-child", title: "Workflow views", copy: "Switch between current work, reusable processes and past runs."},
    {target: ".workflow-metrics > :first-child", title: "Monitor progress", copy: "Review the summary, then open a run to see where work has paused or needs approval."},
  ],
  "/objectives": [
    {target: ".objectives-header .primary-action", title: "New objective", copy: "Start with an outcome you can check, such as comparing three suppliers and recommending one."},
    {target: ".objectives-tabs button:nth-child(3)", title: "Drafts", copy: "Review the plan and its requirements before activating an objective."},
    {target: ".objectives-tabs button:nth-child(2)", title: "Active work", copy: "Follow the tasks in progress and see which ones need your attention."},
    {target: ".objectives-tabs button:last-child", title: "Completed work", copy: "Return here to review results and deliverables."},
  ],
  "/marketing": [
    {target: ".campaign-brief input[required]", title: "Campaign brief", copy: "Give the campaign a recognisable title and add the product or business you’re promoting."},
    {target: ".campaign-brief select", title: "Choose an objective", copy: "Select market research, brand direction or a campaign type to define the deliverables."},
    {target: ".campaign-brief footer button", title: "Save a draft", copy: "Save your brief to review its plan. Saving keeps the campaign in draft status."},
    {target: ".marketing-campaign-list button", title: "Campaign library", copy: "Select a saved draft to review the brief and its planned deliverables."},
  ],
  "/applications": [
    {target: "#Applications-applications-tab", title: "Applications", copy: "Review registered applications and the connections available in your workspace."},
    {target: "#Applications-capabilities-tab", title: "Capabilities", copy: "Check which actions each application supports and what permissions they need."},
    {target: "#Applications-integrations-tab", title: "Integrations", copy: "Inspect connection status and available integrations."},
  ],
  "/workspace": [
    {target: "#Workspace-workspaces-tab", title: "Development roots", copy: "See the registered folders Athena can use. Approved local Macs provide a dedicated development root."},
    {target: "#Workspace-context-tab", title: "Project context", copy: "Review the project information Athena can use to understand your work."},
  ],
  "/devices": [
    {target: "#device-heading", title: "Devices", copy: "Review device access for this account. Mac pairing requires an eligible plan and a configured local agent."},
  ],
  "/spatial": [
    {target: ".space-dock button", title: "Spatial dock", copy: "Select a destination to explore agents, workflows or knowledge."},
    {target: ".space-actions button", title: "Return to the dashboard", copy: "Exit spatial mode to go back to your usual workspace."},
  ],
  "/ai": [
    {target: "#AI-models-tab", title: "Models", copy: "Check which models are available and which roles they support."},
    {target: "#AI-routing-tab", title: "Routing", copy: "See how requests are directed to eligible model providers."},
    {target: "#AI-usage-tab", title: "Usage", copy: "Review recorded consumption and costs for your workspace."},
  ],
  "/companies": [
    {target: ".company-list", title: "Companies", copy: "Choose a company to review its information and projects."},
    {target: ".management-tabs button", title: "Management", copy: "Inspect the selected company’s operational priorities and progress."},
  ],
  "/portfolio": [
    {target: ".portfolio-tabs button", title: "Portfolio", copy: "Switch views to review the companies and activity available to you."},
    {target: ".portfolio-page .status-card", title: "Overview", copy: "Check the latest summary before opening an individual company."},
  ],
  "/services": [
    {target: ".service-request-form h2", title: "Service requests", copy: "Describe the outcome a second company should deliver and review the proposed terms."},
    {target: ".service-readiness", title: "Readiness", copy: "Check for policy or approval blockers before submitting a request."},
    {target: ".services-contracts h2", title: "Contracts", copy: "Review the status of existing agreements and their execution history."},
  ],
  "/settings": [
    {target: ".account-plan", title: "Plan and access", copy: "Check your plan and compare available options. The plan badge in the header opens this page."},
    {target: ".account-preferences button:first-of-type", title: "Personalise Athena", copy: "Update your roles, goals and preferred level of guidance. You can replay the workspace tour here too."},
    {target: ".account-sessions h2", title: "Sessions", copy: "Review signed-in sessions and revoke any you no longer recognise."},
  ],
  "/security": [
    {target: "#Security-overview-tab", title: "Security overview", copy: "Check the current security state and whether execution is paused."},
    {target: "#Security-policies-tab", title: "Policies", copy: "Review the rules governing actions and their approval requirements."},
    {target: "#Security-sessions-tab", title: "Sessions", copy: "Check which sessions have access to your account."},
  ],
  "/approvals": [
    {target: ".governance-page h1", title: "Approvals", copy: "Check the scope of each request here. Approving a proposal allows only the specific action shown."},
    {target: ".registry-list article h2", title: "Inspect the request", copy: "Compare the action and target with what you requested. Reject anything you don’t recognise."},
  ],
  "/engineering": [
    {target: '[aria-label="Software objective"]', title: "Describe the project", copy: "Explain what you want to build and what a successful result should do."},
    {target: '[aria-label="Development root"]', title: "Choose a location", copy: "Select the development root from your approved Mac. If none is available, check Devices."},
    {target: ".engineering-request-form button[type=submit]", title: "Build", copy: "Submit the request, review any required approval and return here to follow validation and preview."},
  ],
  "/skills": [
    {target: "#Skills-page-title", title: "Skills", copy: "Review learned capabilities and their health. Use the history to understand how they have changed."},
    {target: ".dashboard-grid article h2", title: "Skill evidence", copy: "Review the evidence behind a capability before using it in a workflow."},
  ],
};
