import { SharingNotice } from "./SharingNotice.js";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Cloud,
  Cpu,
  KeyRound,
  MessageCircle,
  ShieldCheck,
} from "lucide-react";
import { ApiClientError, type ApiClient } from "./api.js";
import "./model-connections.css";

const labels: Record<string, string> = {
  local: "Athena local",
  chatgpt: "ChatGPT",
  openai: "OpenAI",
  anthropic: "Anthropic · Claude",
  gemini: "Google · Gemini",
};
type Props = {
  apiClient: ApiClient;
  mode?: "settings" | "engineering" | "onboarding" | "models";
};

export function ModelConnections({ apiClient, mode = "models" }: Props) {
  const [showSharing,setShowSharing]=useState(false);
  const [waiting, setWaiting] = useState(false);
  const [signInUrl,setSignInUrl]=useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [source, setSource] = useState(mode === "onboarding" ? "chatgpt" : "local");
  const [choice, setChoice] = useState("");
  const [answer, setAnswer] = useState("");
  const [consent, setConsent] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const credential = useRef<HTMLInputElement>(null);
  const prompt = useRef<HTMLTextAreaElement>(null);
  const query = useQuery({
    queryKey: ["model-connections"],
    queryFn: apiClient.getModelConnections,
    refetchInterval: waiting ? 2500 : 60000,
    staleTime: 0,
    retry: false,
  });
  const data = query.data;
  const engineering = mode === "engineering";
  const compact = mode === "settings" || engineering;
  const link = data?.connections.find((item) => item.source === source);
  const available = source === "local" ? (data?.local ?? []) : (link?.models ?? []);
  const selected = data?.[engineering ? "engineering" : "specialist"];
  const chosen = available.includes(choice) ? choice : selected?.source === source && available.includes(selected.model) ? selected.model : (available[0] ?? "");
  const disconnected = selected && selected.source !== "local" && !data?.connections.some(item=>item.source===selected.source && item.models.includes(selected.model));
  const connected = data?.connections.some((item) => item.source === "chatgpt");
  const select = (id: string) => {
    setSource(id);
    setChoice("");
    setConsent(false);
    setMessage("");
    setAnswer("");
    if (credential.current) credential.current.value = "";
    if (password.current) password.current.value = "";
  };
  async function run(action: string, model = chosen) {
    if (busy || !data) return;
    setBusy(true);
    setMessage("");
    setAnswer("");
    const input: Record<string, string> = { action };
    try {
      if (
        action === "connect" ||
        action === "disconnect" ||
        action === "choose" ||
        action === "download"
      )
        input.source = source;
      if (action === "download") delete input.source;
      if (action === "choose" || action === "download") input.model = model;
      if (action === "choose")
        input.target = engineering ? "engineering" : "specialist";
      if (action === "test") input.prompt = prompt.current?.value ?? "";
      if (action === "connect") {
        input.credential = credential.current?.value.trim() ?? "";
        if (credential.current) credential.current.value = "";
      }
      if (action !== "test") {
        const value = password.current?.value;
        if (!value) {
          setMessage("Confirm your Athena password to continue.");
          return;
        }
        if (password.current) password.current.value = "";
        const challenge = await apiClient.createRecentAuthChallenge(
          "modify_security_settings",
        );
        await apiClient.verifyRecentPassword({
          challengeId: challenge.challengeId,
          challengeToken: challenge.challengeToken,
          password: value,
        });
      }
      const result = await apiClient.changeModelConnection(input);
      if (result.url) {
        const url = new URL(result.url);
        if (
          url.origin !== "https://auth.openai.com" ||
          url.pathname !== "/api/accounts/authorize"
        )
          throw Error();
        const login = document.createElement("a");
        login.href = url.href;
        login.target = "_blank";
        login.rel = "noopener noreferrer";
        setSignInUrl(url.href);
        login.click();
        setWaiting(true);
        window.setTimeout(() => {setWaiting(false);setSignInUrl("");}, 300000);
      }
      if (result.answer) setAnswer(result.answer);
      if (action === "disconnect") setWaiting(false);
      await query.refetch();
      setMessage(
        (
          {
            connect: "Key verified. Choose a model below.",
            disconnect: "Disconnected.",
            choose: "Model selected.",
            download: "Download complete.",
            signin: "Complete sign-in in your browser. Allow pop-ups if needed.",
          } as Record<string, string>
        )[action] ?? "",
      );
    } catch (error) {
      if(error instanceof ApiClientError && ["EMERGENCY_STOP","COMMERCIAL_USAGE_DENIED","PRIVATE_MODEL_INPUT"].includes(error.code)){setMessage(error.message);return;}
      setMessage(
        "Request failed. Check your Athena password, provider access and model availability.",
      );
    } finally {
      delete input.credential;
      setBusy(false);
    }
  }
  const title = engineering
    ? "Local engineering model"
    : mode === "onboarding"
      ? "Connect your ChatGPT account"
      : "Your AI connections";
  const panel = (
    <div className="ath-model" aria-busy={busy}>
      {!compact && <h2>{title}</h2>}
      <button type="button" className="ath-info" onClick={()=>setShowSharing(true)}>What data does Athena share?</button>
      {showSharing && <SharingNotice onClose={()=>setShowSharing(false)}/>}
      {!data ? (
        <p>
          {query.isError
            ? "Model connections unavailable."
            : "Checking available models…"}
        </p>
      ) : (
        <>
          {data.stopped && <p role="alert">Emergency stop is active. Model requests and downloads are paused until an authorised owner releases it in Security.</p>}
          {mode !== "onboarding" && (
            <div className="ath-source">
              {(engineering ? ["local"] : Object.keys(labels)).map((id) => (
                <button
                  type="button"
                  aria-pressed={source === id}
                  key={id}
                  onClick={() => select(id)}
                  disabled={busy}
                >
                  {id === "local" ? (
                    <Cpu />
                  ) : id === "chatgpt" ? (
                    <MessageCircle />
                  ) : (
                    <KeyRound />
                  )}
                  <span>
                    {labels[id]}
                    <small>
                      {id === "local"
                        ? data.local.length + " installed"
                        : data.connections.some((c) => c.source === id)
                          ? "Connected"
                          : id === "chatgpt"
                            ? "Plan access"
                            : "API key"}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
          {source === "local" ? (
            <>
              <p>
                Models run on Athena’s dedicated local runtime. Athena Coder requires
                its reviewed model package.{" "}
                {data.local.some((id) => id.includes("coder"))
                  ? "Coding models are listed by their original names."
                  : "Athena Coder is currently unavailable."}
              </p>
              {engineering && (
                <p>
                  This sets the local model for builds. To use ChatGPT, choose it in the new project form and review what will be shared.
                </p>
              )}
              {data.downloads.some((id) => !available.includes(id)) && (
                <details>
                  <summary>Download a local model</summary>
                  <p>
                    Downloads to this Athena host through Ollama. Each model can use
                    several GB of disk space and bandwidth. Review the publisher’s
                    licence before use.
                  </p>
                  {data.downloads
                    .filter((id) => !available.includes(id))
                    .map((id) => (
                      <div className="ath-row" key={id}>
                        <span>{id}</span>
                        <button
                          type="button"
                          disabled={busy || data.stopped}
                          onClick={() => void run("download", id)}
                        >
                          Download
                        </button>
                      </div>
                    ))}
                </details>
              )}
            </>
          ) : source === "chatgpt" ? (
            <>
              <p>
                Use an eligible ChatGPT plan with your permission. Your chats stay
                private. OpenAI API billing is separate.
              </p>
              {!link && !data.signIn && (
                <p>
                  Sign-in requires Athena’s local preview on this computer. Hosted
                  access needs OpenAI approval.
                </p>
              )}
            </>
          ) : (
            !link && (
              <>
                <p>
                  Use your {labels[source]} developer key. Connecting checks the model
                  catalogue. Requests can incur charges from your provider.
                </p>
                <label>
                  API key
                  <input
                    ref={credential}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste a provider key"
                    maxLength={512}
                  />
                </label>
              </>
            )
          )}
          {link && (
            <div className="ath-row">
              <span>
                <Check size={14} /> Connected until{" "}
                {new Date(link.expiresAt).toLocaleTimeString()}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run("disconnect")}
              >
                Disconnect
              </button>
            </div>
          )}
          {available.length > 0 && (
            <label>
              Model
              <select value={chosen} onChange={(e) => setChoice(e.target.value)}>
                {available.map((id) => (
                  <option key={id} value={id}>
                    {id}
                  </option>
                ))}
              </select>
            </label>
          )}
          {link && (
            <label className="ath-allow">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              Allow this provider to receive my test prompts and specialist text
              assignments for this workspace. Usage may be billed.
            </label>
          )}
          {(source === "local" || link || source !== "chatgpt" || data.signIn) && (
            <label>
              Confirm Athena password
              <input
                type="password"
                ref={password}
                autoComplete="current-password"
                placeholder="Required to change connections"
              />
            </label>
          )}
          <div className="ath-row">
            {source !== "local" && !link && (
              <button
                type="button"
                className="ath-primary"
                disabled={busy || (source === "chatgpt" && !data.signIn)}
                onClick={() => void run(source === "chatgpt" ? "signin" : "connect")}
              >
                {source === "chatgpt" ? "Connect with ChatGPT" : "Verify API key"}
              </button>
            )}
            {chosen && (
              <button
                className="ath-primary"
                disabled={busy || (!!link && !consent)}
                type="button"
                onClick={() => void run("choose")}
              >
                {engineering
                  ? "Use for Engineering"
                  : data.customer
                    ? "Use for specialists"
                    : "Use for test prompts"}
              </button>
            )}
            <button type="button" onClick={() => void query.refetch()} disabled={busy}>
              Refresh
            </button>
          </div>
          {selected && !disconnected && (
            <p>
              <ShieldCheck size={14} /> Selected · {labels[selected.source]} /{" "}
              {selected.model}
            </p>
          )}
          {disconnected && <p>Reconnect this provider or select another model to continue.</p>}
          {selected && !disconnected && mode === "models" && (
            <div className="ath-try">
              <label>
                Try {selected.model}
                <textarea
                  ref={prompt}
                  maxLength={800}
                  placeholder="Ask a short question without private data."
                />
              </label>
              <button type="button" disabled={busy || data.stopped} onClick={() => void run("test")}>
                Send to {labels[selected.source]}
                {data.customer ? " · 1 unit" : ""}
              </button>
              {answer && <p style={{ whiteSpace: "pre-wrap" }}>{answer}</p>}
            </div>
          )}
          <small>
            Connections expire within an hour or on server restart. Reconnect here when
            needed.
          </small>
        </>
      )}
      {waiting && !connected && signInUrl && <a href={signInUrl} target="_blank" rel="noopener noreferrer">Open ChatGPT sign-in</a>}
      <p role="status">
        {busy
          ? "Working…"
          : connected && waiting
            ? "ChatGPT connected. Choose your model."
            : message}
      </p>
    </div>
  );
  return compact ? (
    <details className="panel ath-compact">
      <summary>
        {engineering ? <Cpu size={16} /> : <Cloud size={16} />}
        {title} <small>{selected?.model ?? "Manage"}</small>
        <ChevronDown size={16} />
      </summary>
      {panel}
    </details>
  ) : (
    panel
  );
}
