import type { OnboardingProfile } from "@alexa-control/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ApiClient } from "./api.js";

import {
  defaults,
  headings,
  options,
  type Layout,
  type Pin,
  type Topic,
} from "./homePreferences.js";

function ordered<T>(items: T[], index: number, delta: number) {
  const result = [...items];
  const target = index + delta;
  if (target >= 0 && target < items.length)
    result.splice(target, 0, ...result.splice(index, 1));
  return result;
}

function toggle<T>(items: T[], item: T) {
  return items.includes(item)
    ? items.filter((value) => value !== item)
    : [...items, item];
}

export function LayoutEditor({
  profile,
  apiClient,
  close,
  available,
  initial,
  recommended,
  topics,
}: {
  profile: OnboardingProfile;
  apiClient: ApiClient;
  close: () => void;
  available: Partial<Record<Pin, string>>;
  initial: Layout;
  recommended: Pin[];
  topics: Topic[];
}) {
  const client = useQueryClient();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, set] = useState(initial);
  // A background refresh must never overwrite edits from another device.
  const [baseline] = useState(profile);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const save = useMutation({
    mutationFn: () =>
      apiClient.saveOnboarding(baseline.version, {
        ...baseline.preferences,
        home: draft,
      }),
    onSuccess: (result) => {
      client.setQueryData(["commercial-onboarding"], result);
      close();
    },
    onError: () =>
      void client.invalidateQueries({ queryKey: ["commercial-onboarding"] }),
  });
  const hidden = draft.hiddenPins ?? [];
  const pins = [
    ...new Set([...draft.pins, ...recommended, ...(Object.keys(available) as Pin[])]),
  ];
  function move(label: string, index: number, key: "sections" | "pins") {
    return [-1, 1].map((delta) => (
      <button
        type="button"
        key={delta}
        aria-label={"Move " + label + (delta < 0 ? " up" : " down")}
        disabled={index + delta < 0 || index + delta >= draft[key].length}
        onClick={() =>
          set({ ...draft, [key]: ordered<string>(draft[key], index, delta) })
        }
      >
        {delta < 0 ? <ArrowUp /> : <ArrowDown />}
      </button>
    ));
  }
  return (
    <dialog
      className="home-editor"
      ref={dialog}
      onCancel={close}
      aria-label="Edit Home"
    >
      <header>
        <h2>Edit Home</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </header>
      <label className="mh-name">
        Preferred name
        <input
          maxLength={48}
          autoComplete="nickname"
          value={draft.preferredName ?? ""}
          placeholder="Use account name"
          onChange={(event) => set({ ...draft, preferredName: event.target.value })}
        />
      </label>
      <h3>Sections</h3>
      {draft.sections.map((id, index) => (
        <div key={id}>
          <label>
            <input
              type="checkbox"
              checked={!draft.hidden.includes(id)}
              onChange={() => set({ ...draft, hidden: toggle(draft.hidden, id) })}
            />
            {headings[id]}
          </label>
          {move(headings[id], index, "sections")}
        </div>
      ))}
      <h3>Intelligence briefing</h3>
      {topics.map((topic) => (
        <label key={topic}>
          <input
            type="checkbox"
            checked={draft.topics.includes(topic)}
            onChange={() => set({ ...draft, topics: toggle(draft.topics, topic) })}
          />
          {options[topic]}
        </label>
      ))}
      <h3>Shortcuts</h3>
      <label>
        <input
          type="checkbox"
          checked={draft.recommendations}
          onChange={() => set({ ...draft, recommendations: !draft.recommendations })}
        />
        Personalised recommendations
      </label>
      <p>Pin up to eight shortcuts. Hide any you don’t want recommended.</p>
      {pins.map((id) => {
        const label = available[id];
        if (!label) return null;
        const pinned = draft.pins.includes(id);
        return (
          <div key={id}>
            <label>
              <input
                type="checkbox"
                checked={pinned}
                disabled={!pinned && draft.pins.length >= 8}
                onChange={() =>
                  set({
                    ...draft,
                    pins: toggle(draft.pins, id),
                    hiddenPins: hidden.filter((item) => item !== id),
                  })
                }
              />
              {label}
            </label>
            {pinned && move(label, draft.pins.indexOf(id), "pins")}
            <button
              aria-label={(hidden.includes(id) ? "Show " : "Hide ") + label}
              onClick={() =>
                set({
                  ...draft,
                  pins: draft.pins.filter((item) => item !== id),
                  hiddenPins: toggle(hidden, id),
                })
              }
            >
              {hidden.includes(id) ? "Show" : "Hide"}
            </button>
          </div>
        );
      })}
      {save.isError && (
        <p role="alert">
          Couldn’t save. Close and reopen the editor to load your latest settings.
        </p>
      )}
      <footer>
        <button onClick={() => set(defaults)}>Reset layout</button>
        <button disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? "Saving…" : "Save Home"}
        </button>
      </footer>
    </dialog>
  );
}
