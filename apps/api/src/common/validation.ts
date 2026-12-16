import { BadRequestException } from "@nestjs/common";
import { z } from "zod";
export const ageRanges = ["18–24", "25–34", "35–44", "45–54", "55+"] as const;
export const occupations = [
  "Student",
  "Salaried professional",
  "Freelancer",
  "Self-employed",
  "Other",
  "Prefer not to say",
] as const;
export const experience = [
  "Beginner",
  "Intermediate",
  "Advanced",
  "Prefer not to say",
] as const;
export const currencies = ["INR", "USD", "EUR", "GBP"] as const;
export const objectives = [
  "Understand my spending",
  "Save more money",
  "Build an emergency fund",
  "Create a monthly budget",
  "Manage existing debt",
  "Learn about investing",
  "Plan future purchases",
  "Improve financial habits",
] as const;
export const consentTypes = [
  "ai_processing",
  "analytics",
  "email_notifications",
  "personalised_insights",
  "companion_enabled",
  "companion_financial_context",
  "companion_history",
  "companion_external_education",
  "companion_local_model",
  "companion_local_reasoning",
] as const;
export const step = z.strictObject({
  currentStep: z.number().int().min(1).max(7),
});
const timezone = z
  .string()
  .min(1)
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: value });
      return true;
    } catch {
      return false;
    }
  });
export const profile = z
  .strictObject({
    fullName: z.string().trim().min(2).max(80),
    ageRange: z.enum(ageRanges),
    occupation: z.enum(occupations),
    preferredCurrency: z.enum(currencies),
    timezone,
    financialExperience: z.enum(experience),
  })
  .partial();
export const money = z
  .string()
  .regex(/^\d{1,14}(?:\.\d{1,2})?$/)
  .nullable();
export const financial = z.strictObject({
  estimatedMonthlyIncome: money,
  estimatedMonthlyExpenses: money,
  estimatedSavings: money,
  estimatedOutstandingDebt: money,
});
export const consent = z.enum(consentTypes);
export const consentPatch = z
  .strictObject({
    ai_processing: z.boolean(),
    analytics: z.boolean(),
    email_notifications: z.boolean(),
    personalised_insights: z.boolean(),
  })
  .partial();
export const preference = z
  .strictObject({
    theme: z.enum(["light", "dark", "system"]),
    language: z.literal("en-IN"),
  })
  .partial();
export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new BadRequestException();
  return result.data;
}
