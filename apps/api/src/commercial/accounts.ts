import {
  CommercialAccountConfigurationSchema,
  CommercialAccountAdminViewSchema,
  BusinessEnquiryReceiptSchema,
  type CommercialAccountConfiguration,
  type BusinessEnquiryRequest,
} from "@alexa-control/shared";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";

export class CommercialAccountStore {
  constructor(private readonly database: PostgresDatabase) {}
  async list() {
    const result = await this.database.pool.query<{
      owner_id: string;
      version: number;
      record: unknown;
      email: string;
      display_name: string;
    }>(
      "SELECT a.owner_id,a.version,a.record,o.email,coalesce(o.record->>'displayName',o.email) AS display_name FROM commercial_accounts a JOIN owners o ON o.id=a.owner_id WHERE o.account_kind='CUSTOMER' ORDER BY a.owner_id LIMIT 100",
    );
    return result.rows.map((row) => {
      const record = CommercialAccountConfigurationSchema.parse({
        version: row.version,
        account: row.record,
      });
      if (record.account.ownerId !== row.owner_id)
        throw new Error("COMMERCIAL_ACCOUNT_STATE_INCONSISTENT");
      return CommercialAccountAdminViewSchema.parse({
        ...record,
        role: "CUSTOMER",
        email: row.email,
        displayName: row.display_name,
      });
    });
  }
  // Existing registered customer records only. This cannot convert a private owner into a customer.
  async update(input: CommercialAccountConfiguration) {
    const ownerId = input.account.ownerId;
    if (
      (input.account.plan === "BUSINESS") !==
      (input.account.source === "BUSINESS_CONTRACT")
    )
      throw new ApiSecurityError(
        400,
        "COMMERCIAL_CONTRACT_INVALID",
        "Business entitlements require a separate contract source.",
      );
    const result = await this.database.pool.query(
      "UPDATE commercial_accounts SET record=$3,version=version+1,updated_at=now() WHERE owner_id=$1 AND version=$2 AND EXISTS(SELECT 1 FROM owners WHERE id=$1 AND account_kind='CUSTOMER')",
      [ownerId, input.version, input.account],
    );
    if (result.rowCount !== 1)
      throw new ApiSecurityError(
        409,
        "COMMERCIAL_ACCOUNT_VERSION_CONFLICT",
        "Existing account or version is unavailable.",
      );
    return CommercialAccountConfigurationSchema.parse({
      ...input,
      version: input.version + 1,
    });
  }
  async submitEnquiry(ownerId: string, input: BusinessEnquiryRequest) {
    const record = BusinessEnquiryReceiptSchema.parse({
      id: crypto.randomUUID(),
      organisation: input.organisation,
      contactEmail: input.contactEmail,
      interest: input.interest,
      description: input.description,
      createdAt: new Date().toISOString(),
    });
    const inserted = await this.database.pool.query(
      "INSERT INTO commercial_business_enquiries(id,owner_id,request_id,record) VALUES($1,$2,$3,$4) ON CONFLICT(owner_id,request_id) DO NOTHING",
      [record.id, ownerId, input.requestId, record],
    );
    if (inserted.rowCount === 1) return record;
    const previous = await this.database.pool.query<{ record: unknown }>(
      "SELECT record FROM commercial_business_enquiries WHERE owner_id=$1 AND request_id=$2",
      [ownerId, input.requestId],
    );
    const prior = BusinessEnquiryReceiptSchema.parse(previous.rows[0]?.record);
    if (
      prior.organisation !== input.organisation ||
      prior.contactEmail !== input.contactEmail ||
      prior.interest !== input.interest ||
      prior.description !== input.description
    )
      throw new ApiSecurityError(
        409,
        "BUSINESS_ENQUIRY_CONFLICT",
        "Request identity already used.",
      );
    return prior;
  }
  async listEnquiries() {
    const result = await this.database.pool.query<{ record: unknown }>(
      "SELECT record FROM commercial_business_enquiries ORDER BY created_at DESC LIMIT 100",
    );
    return result.rows.map((row) => BusinessEnquiryReceiptSchema.parse(row.record));
  }
}
