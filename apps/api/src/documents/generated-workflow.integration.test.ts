import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CompanyListResponseSchema,
  CsrfTokenResponseSchema,
  GeneratedDocumentReceiptSchema,
  UserSchema,
  VoiceDashboardResponseSchema,
  VoiceTranscriptResponseSchema,
} from "@alexa-control/shared";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { expect, it, vi } from "vitest";
import { AIEconomicsService } from "../ai/economics/service.js";
import { buildApi } from "../app.js";
import { BUILT_IN_TOOLS } from "../governance/defaults.js";
import { InMemoryGovernanceStore } from "../governance/store.js";
import { hashPassword } from "../identity/crypto.js";
import { PostgresIdentityStore } from "../identity/postgres-store.js";
import { PostgresDatabase } from "../persistence/database.js";
import {
  provisionTestDefaultCompany,
  safeTestDatabaseUrl,
} from "../persistence/test-database.js";
import { FileDocumentAssets } from "./assets.js";
import { renderGeneratedPdf } from "./generated-pdf.js";

const fixture = {
  title: "Workshop agenda",
  body: "# Session plan\n- Review the prototype\n- Agree on the next milestone",
};

async function pdfText(bytes: Uint8Array) {
  const task = getDocument({
    data: bytes,
    useSystemFonts: true,
  });
  try {
    const pdf = await task.promise;
    const pages = await Promise.all(
      Array.from({ length: pdf.numPages }, async (_, i) => {
        const text = await (await pdf.getPage(i + 1)).getTextContent();
        return text.items.map((item) => ("str" in item ? item.str : "")).join(" ");
      }),
    );
    return pages.join("\n");
  } finally {
    await task.destroy();
  }
}

it("exports real selectable title, heading and bullets to a paginated PDF", async () => {
  const bytes = await renderGeneratedPdf({
    ...fixture,
    idempotencyKey: crypto.randomUUID(),
    body: `${fixture.body}\n${"Prepare the next group.\n".repeat(40)}Last item`,
  });
  const text = await pdfText(Uint8Array.from(bytes));
  for (const value of [
    "Workshop agenda",
    "Session plan",
    "• Review the prototype",
    "Last item",
    "2 / 2",
  ])
    expect(text).toContain(value);
});

it.skipIf(process.env.ATHENA_GENERATED_PDF_LIVE !== "1")(
  "creates, saves, extracts and privately returns PDFs through the typed and Web voice entry points",
  async () => {
    const connection = safeTestDatabaseUrl();
    if (
      !connection ||
      !["127.0.0.1", "localhost"].includes(new URL(connection).hostname)
    )
      throw Error(
        "Set TEST_DATABASE_URL to a migrated disposable loopback test database.",
      );
    const origin = "http://localhost:5173";
    const database = new PostgresDatabase(connection);
    const identityStore = new PostgresIdentityStore(database.pool);
    const root = await mkdtemp(join(tmpdir(), "athena-pdf-workflow-"));
    const assets = new FileDocumentAssets(root);
    const put = FileDocumentAssets.prototype.put.bind(assets);
    const read = FileDocumentAssets.prototype.read.bind(assets);
    const putFixture = vi
      .spyOn(FileDocumentAssets.prototype, "put")
      .mockImplementation(put);
    const readFixture = vi
      .spyOn(FileDocumentAssets.prototype, "read")
      .mockImplementation(read);
    let app: Awaited<ReturnType<typeof buildApi>> | undefined;
    try {
      const ownerId = crypto.randomUUID();
      const email = `${ownerId}@example.test`;
      const password = "Synthetic-Workshop-2026!";
      const at = new Date().toISOString();
      await identityStore.createUser(
        UserSchema.parse({
          id: ownerId,
          email,
          displayName: "Workflow test owner",
          passwordHash: await hashPassword(password),
          createdAt: at,
          updatedAt: at,
          lastLoginAt: null,
          accountStatus: "ACTIVE",
        }),
      );
      const companyId = await provisionTestDefaultCompany(database.pool, ownerId);
      app = await buildApi({
        corsOrigin: origin,
        nodeEnvironment: "test",
        logger: false,
        privateNetworkRequired: false,
        identityStore,
        database,
        aiEconomics: new AIEconomicsService(),
        governanceStore: new InMemoryGovernanceStore(BUILT_IN_TOOLS, false),
      });
      const login = await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { origin },
        payload: { email, password },
      });
      expect(login.statusCode, login.body).toBe(200);
      const token = login.cookies.find((item) => item.name === "alexa_session")!;
      const headers = {
        origin,
        cookie: `${token.name}=${token.value}`,
        "x-company-id": companyId,
      };
      const csrf = CsrfTokenResponseSchema.parse(
        (await app.inject({ url: "/api/security/csrf", headers })).json(),
      );
      const mutation = { ...headers, "x-csrf-token": csrf.token };
      const generate = (payload: Record<string, string>, requestHeaders = mutation) =>
        app!.inject({
          method: "POST",
          url: "/api/documents/generate",
          headers: requestHeaders,
          payload,
        });
      const request = { ...fixture, idempotencyKey: crypto.randomUUID() };
      const missingCsrf = await app.inject({
        method: "POST",
        url: "/api/documents/generate",
        headers,
        payload: request,
      });
      expect(missingCsrf.statusCode).toBe(403);
      const external = await generate({
        ...request,
        recipient: "external@example.test",
      });
      expect(external.statusCode, external.body).toBe(400);
      const generated = await generate(request);
      expect(generated.statusCode, generated.body).toBe(200);
      const receipt = GeneratedDocumentReceiptSchema.parse(generated.json());
      expect((await generate(request)).json()).toEqual(receipt);
      expect(
        (await generate({ ...request, body: "Different content" })).statusCode,
      ).toBe(409);
      expect(
        (
          await generate({
            ...request,
            idempotencyKey: crypto.randomUUID(),
            body: "Private password for this account",
          })
        ).statusCode,
      ).toBe(403);
      expect(putFixture).toHaveBeenCalledTimes(1);

      const pdfUrl = `/api/documents/${receipt.documentId}/pdf`;
      const unauthenticated = await app.inject({ url: pdfUrl });
      expect(unauthenticated.statusCode).toBe(401);
      const second = await app.inject({
        method: "POST",
        url: "/api/companies",
        headers: mutation,
        payload: { name: "Other workflow company" },
      });
      expect(second.statusCode, second.body).toBe(200);
      const otherId = CompanyListResponseSchema.parse(second.json()).companies.find(
        (c) => c.id !== companyId,
      )!.id;
      expect(
        (
          await app.inject({
            url: pdfUrl,
            headers: { ...headers, "x-company-id": otherId },
          })
        ).statusCode,
      ).toBe(404);
      const downloaded = await app.inject({ url: pdfUrl, headers });
      expect(downloaded.statusCode, downloaded.body.slice(0, 80)).toBe(200);
      expect(downloaded.headers["content-type"]).toBe("application/pdf");
      expect(downloaded.headers["cache-control"]).toBe("private, no-store");
      expect(await pdfText(Uint8Array.from(downloaded.rawPayload))).toContain(
        "• Review the prototype",
      );

      const session = await app.inject({
        method: "POST",
        url: "/api/voice/sessions",
        headers: mutation,
        payload: { wakeWordEnabled: true },
      });
      expect(session.statusCode, session.body).toBe(200);
      const voiceSessionId = VoiceDashboardResponseSchema.parse(session.json())
        .sessions[0]!.id;
      const lease = await app.inject({
        method: "POST",
        url: "/api/voice/capture-lease",
        headers: mutation,
        payload: { voiceSessionId, action: "acquire" },
      });
      expect(lease.statusCode, lease.body).toBe(200);
      const utterance = {
        sessionId: voiceSessionId,
        turnId: crypto.randomUUID(),
        transcript:
          "Create a PDF titled Repair checklist containing Replace the lamp and test the switch.",
        confidence: 0.95,
        wakeWordDetected: true,
      };
      const voice = await app.inject({
        method: "POST",
        url: "/api/voice/transcripts",
        headers: mutation,
        payload: utterance,
      });
      expect(voice.statusCode, voice.body).toBe(200);
      const voiceResult = VoiceTranscriptResponseSchema.parse(voice.json());
      expect(voiceResult.generatedDocument?.title).toBe("Repair checklist");
      expect(voice.body).not.toContain("Replace the lamp");
      const voicePdf = await app.inject({
        url: `/api/documents/${voiceResult.generatedDocument!.documentId}/pdf`,
        headers,
      });
      expect(await pdfText(Uint8Array.from(voicePdf.rawPayload))).toContain(
        "Replace the lamp and test the switch.",
      );
      expect(
        (await app.inject({ url: "/api/documents/generated", headers })).json(),
      ).toEqual([voiceResult.generatedDocument, receipt]);
      expect(
        (await app.inject({ url: "/api/documents", headers })).json(),
      ).toMatchObject({
        documents: [],
      });

      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/security/emergency-stop",
            headers: mutation,
            payload: {},
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (await generate({ ...request, idempotencyKey: crypto.randomUUID() }))
          .statusCode,
      ).toBe(409);
      expect(putFixture).toHaveBeenCalledTimes(2);
      if (process.env.ATHENA_GENERATED_PDF_SAVE_SAMPLE === "1") {
        await mkdir(".local", { recursive: true });
        await writeFile(".local/athena-workshop-agenda.pdf", downloaded.rawPayload, {
          mode: 0o600,
          flag: "wx",
        });
      }
    } finally {
      await app?.close();
      putFixture.mockRestore();
      readFixture.mockRestore();
      await database.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  45_000,
);
