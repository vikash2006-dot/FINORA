import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { loadEnv } from "../src/config/env";

async function seed() {
  const env = loadEnv();
  if (
    env.NODE_ENV !== "development" ||
    [env.SUPABASE_URL, env.DATABASE_URL].some(
      (value) => !["127.0.0.1", "localhost"].includes(new URL(value).hostname),
    )
  )
    throw new Error(
      "Seed data requires a loopback development Auth and database.",
    );
  const email = z
    .email()
    .regex(/^finora-seed[-\w]*@example\.com$/)
    .parse(process.env.FINORA_SEED_EMAIL);
  const password = z
    .string()
    .min(12)
    .max(72)
    .parse(process.env.FINORA_SEED_PASSWORD);
  if (!env.serviceRoleKey)
    throw new Error("The local Supabase admin key is required.");
  const options = {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  };
  const admin = createClient(env.SUPABASE_URL, env.serviceRoleKey, options).auth
    .admin;
  const created = await admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { finora_development_seed: true },
    user_metadata: { full_name: "Asha Demo" },
  });
  let identity = created.data.user;
  if (created.error) {
    const auth = createClient(
      env.SUPABASE_URL,
      env.SUPABASE_PUBLISHABLE_KEY,
      options,
    ).auth;
    const existing = await auth.signInWithPassword({ email, password });
    if (
      existing.error ||
      existing.data.user?.app_metadata.finora_development_seed !== true
    )
      throw new Error("Could not provision the synthetic development account.");
    identity = existing.data.user;
    await auth.signOut();
  }
  if (!identity) throw new Error("The synthetic account is unavailable.");
  const completedAt = new Date();
  const db = new PrismaClient();
  try {
    await db.user.upsert({
      where: { authProviderId: identity.id },
      update: {},
      create: {
        email,
        authProviderId: identity.id,
        profile: {
          create: {
            fullName: "Asha Demo",
            ageRange: "18–24",
            occupation: "Student",
            financialExperience: "Beginner",
            onboardingCompletedAt: completedAt,
          },
        },
        financial: {
          create: {
            estimatedMonthlyIncome: "18000.00",
            estimatedMonthlyExpenses: "13000.00",
            currency: "INR",
          },
        },
        objectives: { create: { objectiveType: "Build an emergency fund" } },
        preferences: { create: {} },
        progress: {
          create: {
            currentStep: 7,
            completedSteps: [1, 2, 3, 4, 5, 6, 7],
            completedAt,
          },
        },
      },
    });
    console.log("The isolated synthetic development profile is ready.");
  } finally {
    await db.$disconnect();
  }
}

void seed().catch(() => {
  console.error(
    "Seed failed. Check the loopback services and FINORA_SEED_EMAIL and FINORA_SEED_PASSWORD settings.",
  );
  process.exitCode = 1;
});
