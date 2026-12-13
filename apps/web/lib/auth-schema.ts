import { z } from "zod";
const email = z.email().max(254);
const password = z
  .string()
  .min(12, "Use at least 12 characters.")
  .max(72)
  .refine(
    (value) => new TextEncoder().encode(value).length <= 72,
    "Use at most 72 bytes.",
  );
const matches = (value: { password: string; confirmation: string }) =>
  value.password === value.confirmation;
export const authSchemas = {
  "sign-up": z
    .object({
      email,
      password,
      confirmation: z.string(),
      fullName: z.string().trim().min(2).max(80),
      acknowledge: z.literal(
        true,
        "Acknowledge the terms and privacy information.",
      ),
    })
    .refine(matches, {
      path: ["confirmation"],
      message: "Passwords must match.",
    }),
  "sign-in": z.object({ email, password: z.string().min(1).max(72) }),
  "forgot-password": z.object({ email }),
  "reset-password": z
    .object({ password, confirmation: z.string() })
    .refine(matches, {
      path: ["confirmation"],
      message: "Passwords must match.",
    }),
};
export type AuthFlow = keyof typeof authSchemas;
