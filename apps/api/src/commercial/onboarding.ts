import {
  initialOnboardingPreferences,
  OnboardingPreferencesSchema,
  OnboardingProfileSchema,
  type OnboardingPreferences,
  type OnboardingUpdateSchema,
} from "@alexa-control/shared";
import type { z } from "zod";
import type { PostgresDatabase } from "../persistence/database.js";
import { ApiSecurityError } from "../identity/errors.js";

type StoredProfile = {
  version: number;
  preferences: OnboardingPreferences;
  updatedAt: string | null;
};
export interface OnboardingStore {
  get(ownerId: string): Promise<StoredProfile | undefined>;
  save(
    ownerId: string,
    version: number,
    preferences: OnboardingPreferences,
  ): Promise<StoredProfile | undefined>;
}
export class MemoryOnboardingStore implements OnboardingStore {
  private readonly profiles = new Map<string, StoredProfile>();
  get(ownerId: string) {
    return Promise.resolve(structuredClone(this.profiles.get(ownerId)));
  }
  save(ownerId: string, version: number, preferences: OnboardingPreferences) {
    if ((this.profiles.get(ownerId)?.version ?? 0) !== version)
      return Promise.resolve(undefined);
    const record = {
      version: version + 1,
      preferences: structuredClone(preferences),
      updatedAt: new Date().toISOString(),
    };
    this.profiles.set(ownerId, record);
    return Promise.resolve(structuredClone(record));
  }
}
export class PostgresOnboardingStore implements OnboardingStore {
  constructor(private readonly database: PostgresDatabase) {}
  async get(ownerId: string) {
    const result = await this.database.pool.query<{
      version: number;
      preferences: unknown;
      updated_at: Date;
    }>(
      "SELECT version, preferences, updated_at FROM commercial_onboarding WHERE owner_id=$1",
      [ownerId],
    );
    const row = result.rows[0];
    return row
      ? {
          version: row.version,
          preferences: OnboardingPreferencesSchema.parse(row.preferences),
          updatedAt: row.updated_at.toISOString(),
        }
      : undefined;
  }
  async save(ownerId: string, version: number, preferences: OnboardingPreferences) {
    const result =
      version === 0
        ? await this.database.pool.query<{ version: number; updated_at: Date }>(
            "INSERT INTO commercial_onboarding(owner_id, version, preferences) VALUES ($1,1,$2) ON CONFLICT DO NOTHING RETURNING version,updated_at",
            [ownerId, preferences],
          )
        : await this.database.pool.query<{ version: number; updated_at: Date }>(
            "UPDATE commercial_onboarding SET version=version+1, preferences=$3, updated_at=now() WHERE owner_id=$1 AND version=$2 RETURNING version,updated_at",
            [ownerId, version, preferences],
          );
    const row = result.rows[0];
    return row
      ? { version: row.version, preferences, updatedAt: row.updated_at.toISOString() }
      : undefined;
  }
}
export const recommendations = (preferences: OnboardingPreferences) => {
  const roles = new Set(preferences.roles);
  const results = [];
  if (roles.has("Software developer") || roles.has("Engineer"))
    results.push({
      label: "Engineering Lab",
      description: "Plan and review a registered software project.",
      route: "/engineering",
    });
  if (
    roles.has("Marketer") ||
    roles.has("Advertising professional") ||
    roles.has("Designer") ||
    roles.has("Content creator") ||
    roles.has("Founder or entrepreneur") ||
    roles.has("Business owner")
  )
    results.push({
      label: "Campaign workspace",
      description: "Prepare research, strategy and creative drafts.",
      route: "/marketing",
    });
  if (
    roles.has("Student") ||
    roles.has("Researcher") ||
    roles.has("Educator") ||
    roles.has("Data analyst")
  )
    results.push({
      label: "Research conversation",
      description: "Explore evidence and develop a research plan.",
      route: "/conversation",
    });
  results.push(
    {
      label: "Objectives",
      description: "Define a practical outcome and track progress.",
      route: "/objectives",
    },
    {
      label: "Specialist agents",
      description: "Explore the available specialist roles.",
      route: "/agents",
    },
    {
      label: "Workflows",
      description: "Explore governed workflows and review steps.",
      route: "/workflows",
    },
  );
  return results;
};
export class OnboardingService {
  constructor(private readonly store: OnboardingStore) {}
  async get(ownerId: string) {
    const profile = (await this.store.get(ownerId)) ?? {
      version: 0,
      preferences: initialOnboardingPreferences,
      updatedAt: null,
    };
    return OnboardingProfileSchema.parse({
      ...profile,
      recommendations: recommendations(profile.preferences),
    });
  }
  async save(ownerId: string, input: z.infer<typeof OnboardingUpdateSchema>) {
    const saved = await this.store.save(ownerId, input.version, input.preferences);
    if (!saved)
      throw new ApiSecurityError(
        409,
        "ONBOARDING_VERSION_CONFLICT",
        "Preferences changed on another device. Reload before saving.",
      );
    return OnboardingProfileSchema.parse({
      ...saved,
      recommendations: recommendations(saved.preferences),
    });
  }
}
