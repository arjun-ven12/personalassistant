import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Sparkles, X } from "lucide-react";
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
const experienceOptions = [
  ["exploring", "Just exploring", "Show me the essentials."],
  ["comfortable", "Comfortable with AI", "Help me find my next workflow."],
  [
    "experienced",
    "Experienced professional",
    "Give me practical, detailed starting points.",
  ],
  ["autonomous", "Advanced workflows", "Help me plan coordinated work."],
] as const;
const headings = [
  "Welcome to Athena.",
  "What do you do?",
  "What would you like to achieve?",
  "How do you like to work?",
  "Your workspace, shaped around you.",
  "Let’s start something meaningful.",
  "Your Athena workspace is ready.",
];
const toggle = <T,>(items: T[], item: T) =>
  items.includes(item) ? items.filter((value) => value !== item) : [...items, item];

export function Onboarding({
  apiClient,
  profile,
  onClose,
  onEnter,
  canPrepareObjective = true,
}: {
  apiClient: ApiClient;
  profile: OnboardingProfile;
  onClose: () => void;
  onEnter: () => void;
  canPrepareObjective?: boolean;
}) {
  const queryClient = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<OnboardingPreferences>(() => ({
    ...profile.preferences,
    ...(profile.preferences.completed ? { stage: 2, completed: false } : {}),
  }));
  const [version, setVersion] = useState(profile.version);
  const [preview, setPreview] = useState(profile.recommendations);
  const save = useMutation({
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: ["commercial-onboarding"] });
    },
    mutationFn: (value: OnboardingPreferences) =>
      apiClient.saveOnboarding(version, value),
    onSuccess: (result) => {
      setVersion(result.version);
      setDraft(result.preferences);
      setPreview(result.recommendations);
      queryClient.setQueryData(["commercial-onboarding"], result);
      if (result.preferences.completed) onEnter();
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
  const goals = [
    ...new Set([
      ...draft.roles.flatMap((role) => roleGoals[role] ?? []),
      "Organise projects",
      "Automate work",
    ]),
  ];
  const valid =
    draft.stage === 2
      ? draft.roles.length > 0 || draft.customRole.trim().length > 0
      : draft.stage === 3
        ? draft.objectives.length > 0 || draft.customObjective.trim().length > 0
        : draft.stage === 4
          ? draft.experience !== null
          : draft.stage === 6
            ? draft.firstObjective.trim().length > 0
            : true;
  return (
    <dialog
      ref={dialog}
      className="athena-onboarding"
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
        <div className="onboarding-progress" aria-label={`Step ${draft.stage} of 7`}>
          {Array.from({ length: 7 }, (_, index) => (
            <span key={index} className={index < draft.stage ? "active" : ""} />
          ))}
        </div>
        <p className="onboarding-step">{draft.stage} / 7</p>
        <h1 ref={heading} tabIndex={-1} id="onboarding-title">
          {headings[draft.stage - 1]}
        </h1>
        {draft.stage === 1 && (
          <>
            <div className="onboarding-orbit">
              <Sparkles size={80} strokeWidth={1} />
            </div>
            <p>
              Coordinate specialised intelligence across engineering, research,
              creativity and business. Shape your workspace around the way you work.
            </p>
          </>
        )}
        {draft.stage === 2 && (
          <>
            <p>Select all roles that describe your work.</p>
            <div className="onboarding-grid">
              {OnboardingRoleSchema.options.map((role) => (
                <button
                  type="button"
                  aria-pressed={draft.roles.includes(role)}
                  key={role}
                  onClick={() => update({ roles: toggle(draft.roles, role) })}
                >
                  {role}
                  {draft.roles.includes(role) && <Check size={16} />}
                </button>
              ))}
            </div>
            <label>
              Something else
              <input
                maxLength={160}
                value={draft.customRole}
                onChange={(e) => update({ customRole: e.target.value })}
              />
            </label>
          </>
        )}
        {draft.stage === 3 && (
          <>
            <p>Choose the outcomes that matter most.</p>
            <div className="onboarding-grid">
              {goals.map((goal) => (
                <button
                  type="button"
                  aria-pressed={draft.objectives.includes(goal)}
                  key={goal}
                  onClick={() => update({ objectives: toggle(draft.objectives, goal) })}
                >
                  {goal}
                  {draft.objectives.includes(goal) && <Check size={16} />}
                </button>
              ))}
            </div>
            <label>
              Describe another goal
              <textarea
                maxLength={300}
                value={draft.customObjective}
                onChange={(e) => update({ customObjective: e.target.value })}
              />
            </label>
          </>
        )}
        {draft.stage === 4 && (
          <div className="onboarding-grid experience">
            {experienceOptions.map(([value, label, description]) => (
              <button
                type="button"
                key={value}
                aria-pressed={draft.experience === value}
                onClick={() => update({ experience: value })}
              >
                <strong>{label}</strong>
                <small>{description}</small>
              </button>
            ))}
          </div>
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
            <p>
              Choose an objective or write your own.{" "}
              {canPrepareObjective
                ? "Athena will prepare it for review in Objectives."
                : "Your starting objective will be saved in your profile."}
            </p>
            <div className="onboarding-grid">
              {[
                ...new Set([
                  ...draft.objectives,
                  ...(draft.customObjective ? [draft.customObjective] : []),
                ]),
              ].map((goal) => (
                <button
                  type="button"
                  key={goal}
                  aria-pressed={draft.firstObjective === goal}
                  onClick={() => update({ firstObjective: goal })}
                >
                  {goal}
                </button>
              ))}
            </div>
            <label>
              Your first objective
              <textarea
                maxLength={500}
                value={draft.firstObjective}
                onChange={(e) => update({ firstObjective: e.target.value })}
              />
            </label>
          </>
        )}
        {draft.stage === 7 && (
          <>
            <p>
              Your preferences will follow your account across devices.{" "}
              {canPrepareObjective
                ? "Review your first objective in the workspace before starting any work."
                : "Your first objective is saved for future review."}
            </p>
            <div className="onboarding-preview">
              <article>
                <Check />
                <div>
                  <strong>{draft.firstObjective}</strong>
                  <p>Ready for review</p>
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
          disabled={draft.stage === 1 || save.isPending}
          onClick={() => update({ stage: draft.stage - 1 })}
        >
          Back
        </button>
        <button
          className="onboarding-continue"
          type="button"
          disabled={!valid || save.isPending}
          onClick={() =>
            save.mutate({
              ...draft,
              stage: Math.min(7, draft.stage + 1),
              completed: draft.stage === 7,
            })
          }
        >
          {save.isPending ? "Saving…" : draft.stage === 7 ? "Enter Athena" : "Continue"}
          <ArrowRight size={18} />
        </button>
      </footer>
    </dialog>
  );
}
