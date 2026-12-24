import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import type { GeneratedDocumentReceipt } from "@alexa-control/shared";
import type { ApiClient } from "./api.js";

export function GeneratedPdfDownload({
  apiClient,
  document,
}: {
  apiClient: ApiClient;
  document: GeneratedDocumentReceipt;
}) {
  const [status, setStatus] = useState<"idle" | "loading" | "failed">("idle");
  const download = async () => {
    setStatus("loading");
    try {
      const url = URL.createObjectURL(
        await apiClient.downloadGeneratedPdf(document.documentId),
      );
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = `athena-${document.documentId}.pdf`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
      setStatus("idle");
    } catch {
      setStatus("failed");
    }
  };
  return (
    <div>
      <button
        type="button"
        disabled={status === "loading"}
        onClick={() => void download()}
      >
        {status === "loading" ? "Downloading…" : `Download ${document.title} (PDF)`}
      </button>
      {status === "failed" ? (
        <p role="alert">Download failed. Check the selected company and try again.</p>
      ) : null}
    </div>
  );
}

export function GenerateDocumentForm({ apiClient }: { apiClient: ApiClient }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<GeneratedDocumentReceipt | null>(null);
  const documents = useQuery({
    queryKey: ["generated-documents"],
    queryFn: apiClient.getGeneratedDocuments,
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      setResult(await apiClient.generateDocument({ title, body, idempotencyKey: key }));
      void documents.refetch();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The PDF could not be created.",
      );
    } finally {
      setPending(false);
    }
  };
  const edited = () => {
    setResult(null);
    setError(null);
    setKey(crypto.randomUUID());
  };
  return (
    <section className="workflow-section">
      <form className="workflow-builder" onSubmit={(event) => void submit(event)}>
        <h2>Create a PDF</h2>
        <label>
          Title
          <input
            value={title}
            maxLength={120}
            required
            disabled={pending}
            onChange={(event) => {
              setTitle(event.target.value);
              edited();
            }}
          />
        </label>
        <label>
          Content
          <textarea
            value={body}
            maxLength={5000}
            required
            disabled={pending}
            rows={6}
            onChange={(event) => {
              setBody(event.target.value);
              edited();
            }}
          />
        </label>
        <small>Start a line with # for a heading or - for a bullet.</small>
        <div className="button-row">
          <button className="workflow-primary-action" type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create PDF"}
          </button>
        </div>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {result ? <GeneratedPdfDownload apiClient={apiClient} document={result} /> : null}
      {documents.data?.some(
        (document) => document.documentId !== result?.documentId,
      ) ? (
        <>
          <h3>Recent PDFs</h3>
          <ul>
            {documents.data
              .filter((document) => document.documentId !== result?.documentId)
              .map((document) => (
                <li key={document.documentId}>
                  <GeneratedPdfDownload apiClient={apiClient} document={document} />
                </li>
              ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}
