import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mic, Send, Square, VolumeX } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ApiClient } from "./api.js";
import { usePersistentVoiceRuntime } from "./PersistentVoiceRuntime.js";

export function PhoneAsk({ apiClient }: { apiClient: ApiClient }) {
  const runtime = usePersistentVoiceRuntime();
  const client = useQueryClient();
  const [draft, setDraft] = useState("");
  const [thread, setThread] = useState(() => new URLSearchParams(window.location.hash.split("?")[1] ?? window.location.search).get("thread") ?? "");
  const history = useQuery({
    queryKey: ["conversation-center"],
    queryFn: apiClient.getConversationCenter,
    refetchInterval: 10000,
  });
  const session = history.data?.sessions.find(item => item.id === thread);
  const voiceSession = session?.voiceSessionId ?? undefined;
  const readOnly = !!thread && (!voiceSession || !!session?.archivedAt ||
    (runtime.active && runtime.frame.sessionId !== voiceSession));
  const send = useMutation({
    mutationFn: (text: string) => runtime.submitText(text, voiceSession),
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: ["conversation-center"] });
    },
  });
  const turns = history.data?.history;
  const lastTranscript = runtime.frame.finalTranscript;
  useEffect(() => {
    if (lastTranscript)
      void client.invalidateQueries({ queryKey: ["conversation-center"] });
  }, [client, lastTranscript]);
  const messages = (turns ?? [])
    .filter(
      (turn) =>
        turn.role !== "system" &&
        (!thread || turn.conversationId === thread || turn.sessionId === thread),
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const list = useRef<HTMLDivElement>(null);
  const lastId = messages.at(-1)?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [lastId, thread]);
  return (
    <section className="phone-ask" aria-label="Ask Athena">
      <header>
        <h1>Ask Athena</h1>
        <button aria-label="Stop speaking" onClick={runtime.stopSpeaking}>
          <VolumeX size={19} />
        </button>
      </header>
      {history.data?.sessions.length ? (
        <select
          aria-label="Conversation history"
          value={thread}
          disabled={send.isPending}
          onChange={(event) => { setThread(event.target.value); setDraft(""); send.reset(); }}
        >
          <option value="">All conversations</option>
          {history.data.sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.title}
            </option>
          ))}
        </select>
      ) : null}
      <div className="ask-history" ref={list} role="log" aria-label="Messages">
        {history.isError && (
          <button onClick={() => void history.refetch()}>
            Retry loading conversations
          </button>
        )}
        {history.isPending && <p>Loading conversations…</p>}
        {history.isSuccess && !messages.length && (
          <p>
            {thread ? "No messages in this conversation." : "What can I help you with?"}
          </p>
        )}
        {messages.map((turn) => (
          <div className="ask-turn" key={turn.id}>
            <p className={turn.role === "user" ? "ask-user" : "ask-athena"}>
              <strong>{turn.role === "user" ? "You" : "Athena"}</strong>
              {turn.transcript}
            </p>
            {turn.role === "user" && turn.responseText && (
              <p className="ask-athena">
                <strong>Athena</strong>
                {turn.responseText}
              </p>
            )}
          </div>
        ))}
      </div>
      <div role="status">
        {readOnly ? "Choose an active conversation to reply." : send.isPending
          ? "Working…"
          : send.isError
            ? "Unable to send. Check your connection and voice session."
            : !runtime.frame.providerSupported && runtime.runtimeError
              ? "Use typing or keyboard dictation on this device."
              : (runtime.runtimeError ??
                (runtime.active ||
                (lastTranscript &&
                  !turns?.some((turn) => turn.transcript === lastTranscript))
                  ? runtime.frame.message
                  : ""))}
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!draft.trim() || send.isPending || readOnly) return;
          send.mutate(draft.trim());
          setDraft("");
        }}
      >
        <button
          type="button"
          disabled={send.isPending || (readOnly && !runtime.active)}
          aria-label={runtime.active ? "Stop listening" : "Start listening"}
          onClick={() => {
            if (runtime.active) runtime.stop();
            else {
              void runtime.start(false, voiceSession);
            }
          }}
        >
          {runtime.active ? <Square size={19} /> : <Mic size={20} />}
        </button>
        <input
          aria-label="Message Athena"
          placeholder="Message Athena"
          maxLength={4000}
          disabled={readOnly}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button aria-label="Send message" disabled={!draft.trim() || send.isPending || readOnly}>
          <Send size={19} />
        </button>
      </form>
    </section>
  );
}
