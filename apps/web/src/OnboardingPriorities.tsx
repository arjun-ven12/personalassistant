import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, GripVertical, Plus } from "lucide-react";

export function OnboardingPriorities({ options, selected, onChange }: {
  options: string[];
  selected: string[];
  onChange: (goals: string[]) => void;
}) {
  const list = useRef<HTMLOListElement>(null);
  const [dragging, setDragging] = useState<string>();
  const move = (goal: string, position: number) => {
    if (position < 0 || position >= selected.length || selected[position] === goal) return;
    const next = selected.filter(item => item !== goal);
    next.splice(position, 0, goal);
    onChange(next);
  };
  return <div className="onboarding-priorities">
    <section>
      <h2>Suggested goals</h2>
      <div className="onboarding-options">
        {options.map(goal => {
          const active = selected.includes(goal);
          return <button key={goal} type="button" aria-pressed={active}
            disabled={!active && selected.length >= 20}
            onClick={() => onChange(active ? selected.filter(item => item !== goal) : [...selected, goal])}>
            {goal}{active ? <Check size={17}/> : <Plus size={17}/>}
          </button>;
        })}
      </div>
    </section>
    <section>
      <h2>Your priorities <small>{selected.length} selected</small></h2>
      <ol ref={list} aria-label="Goals in priority order" className="onboarding-ranked"
        onPointerMove={event => {
          if (!dragging || !list.current?.hasPointerCapture(event.pointerId)) return;
          const target = Array.from(list.current.children).findIndex(row => {
            const bounds = row.getBoundingClientRect();
            return event.clientY >= bounds.top && event.clientY < bounds.bottom;
          });
          move(dragging, target);
        }}
        onLostPointerCapture={() => setDragging(undefined)}>
        {selected.map((goal, index) => <li key={goal} className={dragging === goal ? "dragging" : ""}>
          <span className="onboarding-grip" aria-hidden="true"
            onPointerDown={event => {
              if (event.button !== 0) return;
              list.current?.setPointerCapture(event.pointerId);
              setDragging(goal);
            }}><GripVertical size={17}/></span>
          <span>{index + 1}</span><strong>{goal}</strong>
          <button type="button" aria-label={`Move ${goal} up`} disabled={index === 0}
            onClick={() => move(goal, index - 1)}><ArrowUp size={16}/></button>
          <button type="button" aria-label={`Move ${goal} down`} disabled={index === selected.length - 1}
            onClick={() => move(goal, index + 1)}><ArrowDown size={16}/></button>
        </li>)}
      </ol>
      {!selected.length && <p className="onboarding-empty">Choose a goal to start your list.</p>}
    </section>
  </div>;
}
