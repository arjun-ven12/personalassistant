import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, ChevronLeft, X } from "lucide-react";
import { workspaceLimits, type WorkspaceTier } from "@alexa-control/shared";
import { pageTourSteps, type PageStep } from "./pageTourSteps.js";

const deviceTips = {
  generate: "Generate a one-use code. In the Mac Agent, check that its API endpoint matches this Athena installation.",
  code: "Enter the code in the Mac Agent and choose Request pairing. Keep this page open. The request will appear below.",
  approve: "Compare the fingerprint with the one in the Mac Agent. Approve only if they match. Otherwise, revoke the request.",
  confirm: "Confirm the matching device with your Athena password. Then select Check status in the Mac Agent.",
  trusted: "Your Mac is approved. Select Check status in the Mac Agent to finish connecting. You can revoke access here.",
};
type DeviceStage = keyof typeof deviceTips;

function useTourAnchor(path: string, deviceGuide: boolean, target?: string) {
  const card = useRef<HTMLElement>(null);
  const [deviceStage, setDeviceStage] = useState<DeviceStage>();
  useLayoutEffect(() => {
    const panel = card.current;
    if (!panel) return;
    const mobile = window.matchMedia("(max-width: 800px), (pointer: coarse) and (max-height: 500px)");
    let anchor: HTMLElement | null = null;
    let frame = 0;
    const position = () => {
      if (!anchor) return;
      const box = anchor.getBoundingClientRect();
      const gap = 15;
      const viewport = window.visualViewport;
      const width = viewport?.width ?? innerWidth;
      const height = viewport?.height ?? innerHeight;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const bottom = top + height - 12;
      const right = left + width - 12;
      const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));
      const side = !mobile.matches && right - box.right > panel.offsetWidth + gap;
      const above = !side && box.top - top > bottom - box.bottom;
      const space = side ? height - 24 : (above ? box.top - top - 12 : bottom - box.bottom) - gap;
      panel.style.maxHeight = Math.max(110, space) + "px";
      const x = clamp(side ? box.right + gap : box.left + (box.width - panel.offsetWidth) / 2,
        left + 12, right - panel.offsetWidth);
      const y = clamp(side ? box.top + (box.height - panel.offsetHeight) / 2 :
        above ? box.top - panel.offsetHeight - gap : box.bottom + gap, top + 12, bottom - panel.offsetHeight);
      panel.style.left = x + "px";
      panel.style.top = y + "px";
      panel.dataset.placement = side ? "right" : above ? "above" : "below";
      panel.style.setProperty("--tip", clamp(side ? box.top + box.height / 2 - y : box.left + box.width / 2 - x,
        20, (side ? panel.offsetHeight : panel.offsetWidth) - 20) + "px");
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(position);
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(panel);
    const findTarget = () => {
      const device = deviceGuide ? document.querySelector<HTMLElement>(
        '[data-tour-device="confirm"], [data-tour-device="approve"]'
      ) ?? document.querySelector<HTMLElement>('[data-tour-device="trusted"]') ??
        document.querySelector<HTMLElement>('[data-tour-device="code"]') ??
        document.querySelector<HTMLElement>('[data-tour-device="generate"]') : null;
      const nav = mobile.matches
        ? document.querySelector<HTMLElement>(`[data-tour-nav="${path}"]`) ?? document.querySelector<HTMLElement>('[data-tour-nav="more"]')
        : document.querySelector<HTMLElement>(`.sidebar a[href="${path}"]`);
      const control = target ? document.querySelector<HTMLElement>(".content " + target) : null;
      const next = device ?? control ?? nav;
      if (next === anchor) return;
      if (anchor) {
        anchor.classList.remove("tour-highlight");
        resize.unobserve(anchor);
      }
      anchor = next;
      setDeviceStage(device?.dataset.tourDevice as DeviceStage | undefined);
      if (!anchor) return;
      anchor.classList.add("tour-highlight");
      resize.observe(anchor);
      if (!anchor.matches("form")) anchor.scrollIntoView({block:"nearest", inline:"nearest"});
      position();
    };
    findTarget();
    const observer = new MutationObserver(findTarget);
    const devicePage = document.querySelector(".content");
    if ((deviceGuide || target) && devicePage) observer.observe(devicePage, {subtree:true, childList:true, attributes:true, attributeFilter:["data-tour-device"]});
    mobile.addEventListener("change", findTarget);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      anchor?.classList.remove("tour-highlight");
      mobile.removeEventListener("change", findTarget);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
    };
  }, [path, deviceGuide, target]);
  return {card, deviceStage};
}

export function PageTour({path, storageKey, canPair, canDraft, skip}: {
  path: string;
  storageKey: string;
  canPair: boolean;
  skip: () => void;
  canDraft: boolean;
}) {
  const [done, setDone] = useState(() => localStorage.getItem(storageKey) === "done");
  const [index, setIndex] = useState(0);
  const [steps, setSteps] = useState<PageStep[]>([]);
  const deviceGuide = path === "/devices" && canPair;
  useLayoutEffect(() => {
    if (done || (path === "/marketing" && !canDraft)) return;
    const content = document.querySelector(".content");
    if (!content) return;
    const update = () => {
      const visible = (pageTourSteps[path] ?? []).filter(step => {
        const control = content.querySelector<HTMLElement>(step.target);
        return control && control.getClientRects().length > 0 && !control.closest("[hidden], [inert]");
      });
      setSteps(previous => previous.length === visible.length && previous.every((item, i) => item === visible[i])
        ? previous : visible);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(content, {subtree:true, childList:true, attributes:true, attributeFilter:["hidden","inert"]});
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [path, canDraft, done]);
  const current = Math.min(index, steps.length - 1);
  const step = steps[current];
  const {card, deviceStage} = useTourAnchor(path, deviceGuide, step?.target);
  if (done || !step) return null;
  const finish = () => {
    localStorage.setItem(storageKey, "done");
    setDone(true);
  };
  const last = current === steps.length - 1;
  return createPortal(<aside ref={card} className="athena-tour" aria-label="Page tour">
    <div className="tour-heading">
      <small>{deviceGuide ? "Pair your Mac" : `Page tour · ${current + 1} of ${steps.length}`}</small>
      <button type="button" onClick={skip} title="Skip all tours until replayed in Settings">Skip tour <X size={14}/></button>
    </div>
    <div aria-live="polite">
      <h2>{step.title}</h2>
      <p>{deviceGuide && deviceStage ? deviceTips[deviceStage] : step.copy}</p>
    </div>
    <footer>
      {current > 0 && <button type="button" onClick={() => setIndex(current - 1)}><ChevronLeft size={15}/>Back</button>}
      <button type="button" className="tour-next" onClick={() => last ? finish() : setIndex(current + 1)}>
        {last ? "Finish" : "Next"}<ArrowRight size={15}/>
      </button>
    </footer>
  </aside>, document.body);
}

export function WorkspaceTour({tier, finish, pathname, navigate, canPair, skip}: {
  tier: WorkspaceTier;
  finish: () => void;
  pathname: string;
  navigate: (path: string) => void;
  canPair: boolean;
  skip: () => void;
}) {
  const limits = workspaceLimits[tier];
  const phone = window.matchMedia("(max-width: 800px), (pointer: coarse) and (max-height: 500px)").matches;
  const steps = [
    {path:"/", title:"Home", copy:phone ? "Review approvals and see which agents are running. Open Settings to personalise Athena." : "Start with a recommended shortcut, or select a node in the Athena Brain to inspect its current activity."},
    {path:"/conversation", title:phone ? "Ask" : "Conversation", copy:phone ? "Type a message or tap the microphone to speak. Select a conversation to view its history." : "Ask Athena to draft a brief or explain a topic. Use Voice to speak your request and Memory to review saved context."},
    {path:"/agents", title:"Agents", copy:`Choose a specialist for your task. Workforce shows how agents coordinate.${limits.agents ? ` Your plan allows ${limits.agents} active agents.` : ""}`},
    {path:"/objectives", title:"Objectives", copy:"Describe a result you want, such as a market research brief. Review the proposed work before starting it."},
    {path:"/workflows", title:"Workflows", copy:"Combine repeatable steps into a workflow. In Automation, use Tasks and schedules to decide when work should run."},
    {path:"/approvals", title:"Approvals", copy:"Review the requested action and its scope here. Approve only the work you recognise."},
    {path:"/devices", title:"Devices", copy:canPair ? "Connect your Mac to build projects locally. Open Devices to follow the pairing steps." :
      "Device pairing is unavailable for this account. Check your plan and local setup in Settings."},
    ...(canPair ? [{path:"/engineering", title:"Engineering", copy:"Choose New project and your paired Mac’s development root. Describe the product, select Build and review any requested approval."}] : []),
    {path:"/settings", title:"Settings", copy:phone ? "Open your profile to review the plan, personalise Athena or edit Home." : "Review your plan, update your preferences or replay this tour."},
  ];
  const [index, setIndex] = useState(() => Math.max(0, steps.findIndex(step => step.path === pathname)));
  const step = steps[index] ?? steps[0]!;
  const deviceGuide = step.path === "/devices" && pathname === "/devices" && canPair;
  const {card, deviceStage} = useTourAnchor(step.path, deviceGuide);
  const last = index === steps.length - 1;
  return createPortal(<aside ref={card} className="athena-tour" aria-label="Workspace tour">
    <div className="tour-heading"><small>Workspace tour · {index + 1} of {steps.length}</small>
      <button type="button" onClick={skip} title="Skip all tours until replayed in Settings">Skip tour <X size={14}/></button>
    </div>
    <div aria-live="polite">
      <h2>{step.title}</h2>
      <p>{deviceGuide && deviceStage ? deviceTips[deviceStage] : step.copy}</p>
    </div>
    <footer>
      {index > 0 && <button type="button" onClick={() => setIndex(index - 1)}><ChevronLeft size={15}/>Back</button>}
      {pathname !== step.path && <button type="button" onClick={() => navigate(step.path)}>Open {step.title}</button>}
      <button className="tour-next" type="button" onClick={() => last ? finish() : setIndex(index + 1)}>
        {last ? "Finish" : "Next"}<ArrowRight size={15}/>
      </button>
    </footer>
  </aside>, document.body);
}
