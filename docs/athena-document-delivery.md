# Create and receive a PDF in Athena

In **Workflows → Overview**, use **Create a PDF**. Enter a title and the text to
lay out. Start a line with `# ` for a section heading or `- ` for a bullet.
Athena creates a PDF with selectable text, saves it in the active company’s
private document vault, and returns a download. The most recent 25 generated
PDFs are available from the same screen. The Web voice panel also returns a
download for a request such as “Athena, create a PDF titled Repair checklist
containing Replace the lamp and test the switch.” Spoken content is treated as
literal document text.

The workflow requires an authenticated owner, the existing company and network
guards, and a configured PostgreSQL document vault with private asset storage.
Document creation respects the emergency stop and rejects content flagged by
the vault’s sensitive-content filter. The API accepts an idempotency key and
rejects the same key with changed content. Audit events identify the document
without including its body. For the Web voice command, only a generic creation
phrase goes into conversation history. The renderer uses the PDF standard font
character set and rejects unsupported characters. This path uses no model
inference.

The acceptance test exercises creation from the authenticated documents and
Web voice APIs, downloads the artifacts, and independently extracts their
contents with PDF.js. The live run used local PostgreSQL 16, a disposable test
database and a private temporary asset directory. The local fixture used array
columns in place of pgvector and omitted vector indexes. The document vault,
identity and company SQL ran unchanged. The test also checks CSRF, idempotency,
cross-company isolation, and emergency stop.

```sh
pnpm exec vitest run apps/api/src/documents/generated-workflow.integration.test.ts
```

For the live test, point `TEST_DATABASE_URL` at a migrated, disposable loopback
PostgreSQL database with `test`, `testing`, or `ci` in its name. The test writes
synthetic owner, company and document records.

```sh
ATHENA_GENERATED_PDF_LIVE=1 pnpm exec vitest run apps/api/src/documents/generated-workflow.integration.test.ts
```

This workflow delivers files inside Athena. Figma editing and plugins, native
voice clients, Dot, WhatsApp and Gmail attachment delivery were outside this
acceptance test. The Gmail adapter currently supports text drafts and separately
approved sends.
