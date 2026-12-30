import { ModelConnections } from "./ModelConnections.js";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight, Check, Sparkles, X, GraduationCap, Code2, Wrench, Microscope, Rocket,
  Store, Megaphone, Target, PenTool, Camera, ChartNoAxesCombined, BriefcaseBusiness,
  BookOpen, UserRound, CircleEllipsis, Layers, Boxes, Compass, KeyRound, MessageCircle,
  ArrowLeft, Lightbulb, Search, Plus, type LucideIcon,
} from "lucide-react";
import { OnboardingPriorities } from "./OnboardingPriorities.js";
import {
  OnboardingRoleSchema,
  type OnboardingPreferences,
  type OnboardingProfile,
} from "@alexa-control/shared";
import type { ApiClient } from "./api.js";
import "./onboarding.css";

const roleGoals: Record<string, string[]> = {
  Student: ["Learn a subject", "Research a topic", "Develop a project"],
  "Software developer": [
    "Build software",
    "Debug and review code",
    "Design architecture",
  ],
  Engineer: ["Build software", "Automate work", "Design architecture"],
  Researcher: ["Analyse literature", "Plan an experiment", "Analyse data"],
  "Founder or entrepreneur": [
    "Research a market",
    "Develop a product",
    "Plan business strategy",
  ],
  "Business owner": ["Plan business strategy", "Automate work", "Research a market"],
  Marketer: ["Plan campaigns", "Research audiences", "Create content"],
  "Advertising professional": [
    "Plan campaigns",
    "Research audiences",
    "Create content",
  ],
  Designer: ["Explore creative concepts", "Develop visual assets"],
  "Content creator": ["Create content", "Plan campaigns"],
  "Data analyst": ["Analyse data", "Automate work"],
  Educator: ["Learn a subject", "Develop a project"],
};
const roleDetails: Record<OnboardingPreferences["roles"][number], [LucideIcon, string]> = {
  Student: [GraduationCap, "Study and coursework"],
  "Software developer": [Code2, "Build and debug"],
  Engineer: [Wrench, "Design and validate"],
  Researcher: [Microscope, "Evidence and experiments"],
  "Founder or entrepreneur": [Rocket, "Launch a product"],
  "Business owner": [Store, "Grow a business"],
  Marketer: [Megaphone, "Reach an audience"],
  "Advertising professional": [Target, "Plan and test ads"],
  Designer: [PenTool, "Visual concepts"],
  "Content creator": [Camera, "Stories and media"],
  "Data analyst": [ChartNoAxesCombined, "Find patterns"],
  "Business professional": [BriefcaseBusiness, "Strategy and operations"],
  Educator: [BookOpen, "Teach and mentor"],
  "Independent professional": [UserRound, "Manage client work"],
  "Financial analyst": [CircleEllipsis, "Analyse financial data and review reports"],
  Other: [CircleEllipsis, "Describe your work"],
};

const introductions = [
  {
    label: "Research", icon: Search, title: "Evaluate a new market",
    steps: [
      ["Define the market", "Identify the customer segment, geography and decision you need to make."],
      ["Compare competitors", "Map product positioning, pricing and gaps in the market."],
      ["Prepare a research brief", "Summarise the evidence and highlight unresolved questions."],
    ],
  },
  {
    label: "Build", icon: Boxes, title: "Build a customer portal",
    steps: [
      ["Set requirements", "Define the user journey and what a successful release looks like."],
      ["Plan the implementation", "Break the work into interface, data and integration tasks."],
      ["Review the build", "Inspect changes and check the project against your requirements."],
    ],
  },
  {
    label: "Launch", icon: Rocket, title: "Launch a new product",
    steps: [
      ["Identify your audience", "Choose a customer segment and the problem your product solves."],
      ["Develop the campaign", "Draft messaging for your launch page and outreach channels."],
      ["Set a launch schedule", "Organise the first week of activity and define the success metrics."],
    ],
  },
] as const;

const experienceOptions = [
  ["exploring", "Beginner", "Walk me through the basics with examples."],
  ["comfortable", "Intermediate", "Suggest a workflow I can customise."],
  [
    "experienced",
    "Advanced",
    "Give me detailed plans and precise controls.",
  ],
  ["autonomous", "Advanced workflows", "Help me coordinate multiple specialists."],
] as const;
const headings = [
  <>Welcome to <span>Athena.</span></>,
  "What do you do?",
  "What comes first?",
  "How do you like to work?",
  "Your workspace, shaped around you.",
  "Define your first objective.",
  "Your workspace is ready.",
];
const toggle = <T,>(items: T[], item: T) =>
  items.includes(item) ? items.filter((value) => value !== item) : [...items, item];

export function Onboarding({
  apiClient,
  profile,
  onClose,
  onEnter,
  preferredPlan,
  canPrepareObjective = true,
}: {
  apiClient: ApiClient;
  profile: OnboardingProfile;
  onClose: () => void;
  onEnter: () => void;
  preferredPlan?: "FREE" | "PRO";
  canPrepareObjective?: boolean;
}) {
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<OnboardingPreferences>(() => ({
    ...profile.preferences,
    ...(profile.preferences.completed ? { stage: 2, completed: false } : {}),
  }));
  const [intro, setIntro] = useState(0);
  const example = introductions[intro]!;
  const [subject, setSubject] = useState("");
  const [deliverable, setDeliverable] = useState("");
  const [version, setVersion] = useState(profile.version);
  const [preview, setPreview] = useState(profile.recommendations);
  const status = useQuery({queryKey: ["commercial-status"], queryFn: apiClient.getCommercialStatus, enabled: !canPrepareObjective});
  const [choice, setChoice] = useState<"FREE" | "PRO" | undefined>(preferredPlan);
  const currentPlan = status.data?.account?.plan;
  const save = useMutation({
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ["commercial-status"] });
      void queryClient.invalidateQueries({ queryKey: ["commercial-onboarding"] });
    },
    mutationFn: (value: OnboardingPreferences) =>
      apiClient.saveOnboarding(version, value, value.completed && canSwitch && choice !== currentPlan ? choice : undefined),
    onSuccess: async (result) => {
      setVersion(result.version);
      setDraft(result.preferences);
      if (result.preferences.stage === 7) {
        setSubject("");
        setDeliverable("");
      }
      setPreview(result.recommendations);
      queryClient.setQueryData(["commercial-onboarding"], result);
      if (result.preferences.completed) {
        await queryClient.invalidateQueries({queryKey: ["commercial-status"]});
        onEnter();
      }
    },
  });
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [draft.stage]);
  const update = (value: Partial<OnboardingPreferences>) =>
    setDraft((current) => ({ ...current, ...value }));
  const canSwitch = status.data?.previewPro && status.data.account?.state === "ACTIVE" &&
    !status.data.account.validUntil && !status.data.account.featureOverrides.length &&
    (currentPlan === "FREE" || (currentPlan === "PRO" && status.data.account.source === "PROMOTION"));
  const goals = [
    ...new Set([
      ...draft.roles.flatMap((role) => roleGoals[role] ?? []),
      ...draft.objectives,
      "Research a market", "Develop a product", "Plan business strategy", "Build software",
      "Plan campaigns", "Create content", "Analyse data", "Learn a subject",
      "Organise projects",
      "Automate work",
    ]),
  ];
  const startingGoals = [...new Set([...draft.objectives, draft.customObjective.trim()].filter(Boolean))];
  const objective = [draft.firstObjective.trim(), subject.trim(), deliverable.trim()].filter(Boolean).join("\n");
  const valid =
    draft.stage === 2
      ? draft.roles.length > 0 || draft.customRole.trim().length > 0
      : draft.stage === 3
        ? draft.objectives.length > 0 || draft.customObjective.trim().length > 0
        : draft.stage === 4
          ? draft.experience !== null
          : draft.stage === 6
            ? draft.firstObjective.trim().length > 0 && objective.length <= 500
            : true;
  return (
    <dialog
      ref={dialog}
      className={`athena-onboarding${draft.stage === 1 ? " welcome" : ""}`}
      onCancel={(event) => {
        event.preventDefault();
        if (!save.isPending) onClose();
      }}
      aria-labelledby="onboarding-title"
    >
      <header className="onboarding-top">
        <span>
          <Sparkles size={20} /> ATHENA
        </span>
        <div className="onboarding-progress" role="progressbar" aria-label="Onboarding progress"
          aria-valuemin={0} aria-valuemax={headings.length} aria-valuenow={draft.stage}
          aria-valuetext={`Step ${draft.stage} of ${headings.length}`}>
          <div style={{ transform: `scaleX(${draft.stage / headings.length})` }}/>
        </div>
        <button
          type="button"
          aria-label="Close onboarding"
          disabled={save.isPending}
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      <main className="onboarding-main" key={draft.stage}>
        {draft.stage !== 1 && <div className="onboarding-section-name">
          {["", "Your work", "Priorities", "Working style", "Recommendations", "First objective", "Workspace setup"][draft.stage - 1]}
        </div>}
        <h1 ref={heading} tabIndex={-1} id="onboarding-title">
          {headings[draft.stage - 1]}
        </h1>
        {draft.stage === 1 && (
          <>
            <p>See how Athena turns an idea into a plan. Choose an example to explore the steps.</p>
            <div className="onboarding-intro" role="group" aria-label="Example objectives">
              {introductions.map(({label, icon: Icon}, index) => (
                <button key={label} type="button" aria-pressed={intro === index} onClick={() => setIntro(index)}>
                  <Icon size={18} />{label}
                </button>
              ))}
            </div>
            <section className="intro-plan" aria-label="Example plan" key={example.title}>
              <div className="intro-plan-title"><Target size={21}/><h2>{example.title}</h2></div>
              {example.steps.map(([title, text], index) => (
                <details key={title} open={index === 0}>
                  <summary><span>{index + 1}</span>{title}<Plus size={18}/></summary>
                  <p>{text}</p>
                </details>
              ))}
            </section>
          </>
        )}
        {draft.stage === 2 && (
          <>
            <p>Choose any roles that fit. Athena will suggest tools for each one.</p>
            <div className="onboarding-grid roles">
              {OnboardingRoleSchema.options.map(role => {
                const [Icon, detail] = roleDetails[role];
                return <button type="button" aria-pressed={draft.roles.includes(role)} key={role}
                  onClick={() => update({roles: toggle(draft.roles, role)})}>
                  <Icon size={20}/><span><strong>{role}</strong><small>{detail}</small></span>
                  {draft.roles.includes(role) && <Check size={16}/>}
                </button>;
              })}
            </div>
            <label>Describe your work in your own words
              <input maxLength={160} placeholder="I study business analytics and run a small design studio"
                value={draft.customRole} onChange={event => update({customRole: event.target.value})}/>
            </label>
          </>
        )}
        {draft.stage === 3 && (
          <>
            <p>Pick your goals, then drag them into priority order.</p>
            <OnboardingPriorities options={goals} selected={draft.objectives} onChange={objectives => update({objectives})}/>
            <label>Another goal
              <input maxLength={300} placeholder="For example, compare suppliers for my next product"
                value={draft.customObjective} onChange={event => update({customObjective: event.target.value})}/>
            </label>
          </>
        )}
        {draft.stage === 4 && (
          <>
            <p>Choose the level of guidance you prefer.</p>
            <div className="onboarding-grid experience">
              {experienceOptions.map(([value, label, description], index) => {
                const Icon = [Compass, Lightbulb, Layers, Boxes][index]!;
                return <button type="button" key={value} aria-pressed={draft.experience === value}
                  onClick={() => update({experience: value})}>
                  <Icon size={22}/><strong>{label}</strong><small>{description}</small>
                  {draft.experience === value && <Check size={16}/>}
                </button>;
              })}
            </div>
            <fieldset>
              <legend>Which AI services do you use? <small>Optional</small></legend>
              <div className="onboarding-grid services">
                <button type="button" aria-pressed={draft.hasApiAccess ?? false}
                  onClick={() => update({hasApiAccess: !draft.hasApiAccess})}>
                  <KeyRound size={21}/><span><strong>AI provider API</strong><small>I have access to a developer API.</small></span>
                  {draft.hasApiAccess && <Check size={16}/>}
                </button>
                <button type="button" aria-pressed={draft.hasChatGPTPlus ?? false}
                  onClick={() => update({hasChatGPTPlus: !draft.hasChatGPTPlus})}>
                  <MessageCircle size={21}/><span><strong>ChatGPT Plus</strong><small>Check subscription support. API access is separate.</small></span>
                  {draft.hasChatGPTPlus && <Check size={16}/>}
                </button>
              </div>
              <p className="onboarding-note">Connecting is optional. You can change models later in Settings.</p>
              {(draft.hasChatGPTPlus || draft.hasApiAccess) && <ModelConnections key={String(draft.hasApiAccess)} apiClient={apiClient} mode={draft.hasApiAccess ? "models" : "onboarding"}/>}
            </fieldset>
          </>
        )}
        {draft.stage === 5 && (
          <>
            <p>Recommended starting areas for your selected roles.</p>
            <div className="onboarding-preview">
              {preview.map((item) => (
                <article key={item.route}>
                  <Sparkles size={18} />
                  <div>
                    <strong>{item.label}</strong>
                    <p>{item.description}</p>
                  </div>
                </article>
              ))}
            </div>
          </>
        )}
        {draft.stage === 6 && (
          <>
            <p>Pick a starting point or write your own. You can review it before any work begins.</p>
            <div className="onboarding-options starting-goals">
              {startingGoals.map(goal => <button type="button" key={goal}
                aria-pressed={draft.firstObjective === goal} onClick={() => update({firstObjective: goal})}>
                {goal}{draft.firstObjective === goal && <Check size={16}/>}
              </button>)}
            </div>
            <label>Your first objective
              <textarea maxLength={500} placeholder="Research the market for a new product"
                value={draft.firstObjective} onChange={event => update({firstObjective: event.target.value})}/>
            </label>
            <div className="onboarding-fields">
              <label>Scope or audience <input value={subject} maxLength={160}
                placeholder="Independent retailers in the UK" onChange={event => setSubject(event.target.value)}/></label>
              <label>What should Athena produce? <input value={deliverable} maxLength={160}
                placeholder="A brief comparing three competitors" onChange={event => setDeliverable(event.target.value)}/></label>
            </div>
            <p className="onboarding-note">{objective.length > 500 ? "Shorten your objective to 500 characters." :
              "The last two fields are optional. Athena saves them with your objective."} <span>{objective.length} / 500</span></p>
          </>
        )}
        {draft.stage === 7 && (
          <>
            {!canPrepareObjective && currentPlan && <fieldset>
              <legend>Choose your plan <small>Current plan · {currentPlan === "PRO" ? "Pro" : currentPlan === "FREE" ? "Free" : "Business"}</small></legend>
              <div className="onboarding-grid plans">
                {(["FREE", "PRO"] as const).map(plan => {
                  const pro = plan === "PRO";
                  const selected = ((canSwitch ? choice : undefined) ?? currentPlan) === plan;
                  return <button key={plan} type="button" aria-pressed={selected} disabled={save.isPending || !canSwitch}
                    onClick={() => setChoice(plan)}>
                    <strong> {pro ? "Pro" : "Free"}</strong>
                    <small>{pro ? "For complex, recurring projects" : "For everyday projects"}</small>
                    <span><Check size={16}/>{pro ? 15 : 5} active agents</span>
                    <span><Check size={16}/>{pro ? 10 : 3} workflows</span>
                    <span><Check size={16}/>{pro ? "Demonstrations, Activity and Spatial" : "5 marketing campaigns"}</span>
                    <span className="plan-check">{selected && <Check size={15}/>}</span>
                  </button>;
                })}
              </div>
              <p className="onboarding-note">{canSwitch
                ? "Pro is free for now. No card is required, and you won’t be charged automatically later."
                : "Your current plan stays active. Plan changes are unavailable for this account."}</p>
              <p className="onboarding-note">For private infrastructure or custom integrations, enquire about Business in Settings.</p>
            </fieldset>}
            {!canPrepareObjective && !currentPlan && <p role="status">{status.isError ? "Plan details are unavailable. Your current plan stays active." : "Loading plan details…"}</p>}
            <div className="onboarding-preview">
              <article>
                <Target size={22}/>
                <div>
                  <small>First objective</small>
                  <strong>{draft.firstObjective}</strong>
                  <p>{canPrepareObjective ? "Review this in Objectives before starting." : "Saved to your profile when you enter Athena."}</p>
                </div>
              </article>
            </div>
          </>
        )}
        {save.error && (
          <p role="alert" className="onboarding-error">
            {save.error.message}
          </p>
        )}
      </main>
      <footer className="onboarding-footer">
        <button
          type="button"
          hidden={draft.stage === 1}
          disabled={draft.stage === 1 || save.isPending}
          onClick={() => update({ stage: draft.stage - 1 })}
        >
          <ArrowLeft size={18}/> Back
        </button>
        <button
          className="onboarding-continue"
          type="button"
          disabled={!valid || save.isPending || (draft.stage === 7 && !canPrepareObjective && status.isPending)}
          onClick={() =>
            save.mutate({
              ...draft,
              ...(draft.stage === 6 ? {firstObjective: objective} : {}),
              stage: Math.min(7, draft.stage + 1),
              completed: draft.stage === 7,
            })
          }
        >
          {save.isPending ? "Saving…" : draft.stage !== 7 ? "Continue" :
            canSwitch && choice === "PRO" && currentPlan === "FREE" ? "Upgrade to Pro and enter Athena" :
            canSwitch && choice === "FREE" && currentPlan === "PRO" ? "Switch to Free and enter Athena" : "Enter Athena"}
          <ArrowRight size={18} />
        </button>
      </footer>
    </dialog>
  );
}
