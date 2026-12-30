import {
  AudioLines,
  Hand,
  Mic,
  ChevronRight,
  Grid2X2,
  House,
  CheckCircle2,
  FlaskConical,
  LogOut,
  Search,
  Sparkles,
  Target,
  X,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { usePersistentSpatialRuntime } from "./PersistentSpatialRuntime.js";
import { usePersistentVoiceRuntime } from "./PersistentVoiceRuntime.js";

export function PhoneRuntimeControls() {
  const voice = usePersistentVoiceRuntime();
  const spatial = usePersistentSpatialRuntime();
  const [panel, setPanel] = useState("");
  return (
    <div className="phone-controls">
      {(
        [
          ["voice", Mic, voice],
          ["camera", Hand, spatial],
        ] as const
      ).map(([id, Icon, runtime]) => (
        <button
          key={id}
          className={"phone-" + id}
          aria-label={
            id +
            " controls" +
            (runtime.active ? ", active" : runtime.paused ? ", paused" : "")
          }
          aria-expanded={panel === id}
          data-active={runtime.active}
          onClick={() => setPanel(panel === id ? "" : id)}
        >
          {panel === id ? <X size={18} /> : <Icon size={18} />}
        </button>
      ))}
    </div>
  );
}

const dock = [
  ["/", "Home", House],
  ["/objectives", "Goals", Target],
  ["/conversation", "Ask", AudioLines],
  ["/approvals", "Approvals", CheckCircle2],
] as const;

export function PhoneNavigation({
  labHref,
  pages,
  tabs,
  pathname,
  navigate,
  pending,
  logout,
  spatial,
  showSpatial = true,
  spatialBusy,
}: {
  labHref: string | undefined;
  pages: { path: string; label: string; icon: LucideIcon; section: string }[];
  tabs: Record<string, { id: string; label: string }[]>;
  pathname: string;
  navigate: (path: string) => void;
  pending: number | undefined;
  logout: () => Promise<void>;
  spatial: () => void;
  showSpatial?: boolean;
  spatialBusy: boolean;
}) {
  const sheet = useRef<HTMLDialogElement>(null);
  const [term, setTerm] = useState("");
  const [logoutFailed, setLogoutFailed] = useState(false);
  const query = term.trim().toLowerCase();
  const results = pages.flatMap(({ path, label, icon, section }) => {
    const matches = [
      label,
      section,
      path,
      path === "/marketing" ? "campaigns" : "",
      path === "/companies" ? "business" : "",
      path === "/objectives" ? "goals" : "",
      path === "/approvals" ? "inbox" : "",
      path === "/conversation" ? "ask" : "",
      path === "/agents" ? "workforce" : "",
    ];
    return [
      ...(matches.some((text) => text.toLowerCase().includes(query))
        ? [{ path, label, icon, section }]
        : []),
      ...(query
        ? (tabs[path] ?? [])
            .filter((tab) => tab.label.toLowerCase().includes(query))
            .map((tab) => ({
              path: path + "?tab=" + tab.id,
              label: label + " · " + tab.label,
              icon,
              section,
            }))
        : []),
    ];
  });
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 800px), (pointer: coarse) and (max-height: 500px)");
    const close = () => sheet.current?.close();
    mobile.addEventListener("change", close);
    close();
    if (mobile.matches) document.querySelector(".app-shell > .content")?.scrollTo(0, 0);
    return () => mobile.removeEventListener("change", close);
  }, [pathname]);
  function visit(path: string) {
    sheet.current?.close();
    navigate(path);
    document.querySelector(".app-shell > .content")?.scrollTo(0, 0);
  }
  const showLab =
    labHref &&
    (!query || "athena lab machine learning quantum computing".includes(query));
  return (
    <>
      <nav className="phone-dock" aria-label="Phone navigation">
        {dock.map(([path, label, Icon]) => (
          <button
            key={path}
            data-tour-nav={path}
            aria-current={pathname === path ? "page" : undefined}
            onClick={() => visit(path)}
          >
            <Icon size={22} />
            {label}
            {path === "/approvals" && !!pending && <b>{pending}</b>}
          </button>
        ))}
        <button
          aria-haspopup="dialog"
          data-tour-nav="more"
          aria-current={!dock.some(([path]) => pathname === path) ? "page" : undefined}
          onClick={() => sheet.current?.showModal()}
        >
          <Grid2X2 size={21} />
          More
        </button>
      </nav>
      <dialog
        ref={sheet}
        className="phone-sheet"
        aria-labelledby="phone-title"
        onClose={() => setTerm("")}
      >
        <header>
          <h2 id="phone-title">Explore</h2>
          <button aria-label="Close menu" onClick={() => sheet.current?.close()}>
            <X size={19} />
          </button>
        </header>
        <label>
          <Search size={19} />
          <input
            type="search"
            aria-label="Search Athena"
            placeholder="Search pages and tools"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
        </label>
        <div key={term} className="phone-results">
          {showLab && (
            <a className="phone-lab" href={labHref}>
              <FlaskConical size={26} />
              <span>
                Athena Lab<small>Machine learning & quantum computing</small>
              </span>
              <ChevronRight size={20} />
            </a>
          )}
          {results.map(({ path, section, icon: Icon, label }, index) => (
            <div key={path}>
              {results[index - 1]?.section !== section && <h3>{section}</h3>}
              <button onClick={() => visit(path)}>
                <Icon size={19} />
                {label}
                <ChevronRight size={16} />
              </button>
            </div>
          ))}
          {!results.length && !showLab && <p>No matching tools</p>}
          {!query && (
            <>
              <h3>Controls</h3>
              {showSpatial && (
                <button
                  disabled={spatialBusy}
                  onClick={() => {
                    sheet.current?.close();
                    spatial();
                  }}
                >
                  <Sparkles size={19} />
                  Spatial mode
                </button>
              )}
              {logoutFailed && <p role="alert">Sign-out could not be confirmed. Retry when connected.</p>}
              <button onClick={() => void logout().catch(() => setLogoutFailed(true))}>
                <LogOut size={19} />
                Log out
              </button>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
