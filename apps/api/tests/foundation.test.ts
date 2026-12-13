import "reflect-metadata";
import type { ExecutionContext } from "@nestjs/common";
import { AuthGuard, validateClaims, type AuthProvider } from "../src/auth/auth";
import {
  consentPatch,
  financial,
  money,
  parse,
  profile,
  step,
} from "../src/common/validation";

const subject = "0b0ac3c8-290a-4a7e-b307-82b0c5d690ff";
const issuer = "http://localhost:54321/auth/v1";
const claims = { sub: subject, iss: issuer, aud: "authenticated", exp: 2_000 };

test("rejects a mismatched identity, issuer, audience, and expiry", () => {
  for (const modification of [
    { sub: "user" },
    { iss: "https://elsewhere.test" },
    { aud: "admin" },
    { exp: 1_000 },
  ]) {
    expect(() =>
      validateClaims(
        { ...claims, ...modification },
        subject,
        issuer,
        "authenticated",
        1_000,
      ),
    ).toThrow("Unauthorized");
  }
});

test("requires recent password authentication, not recent token issuance", () => {
  const authTime = (timestamp: number) => ({
    ...claims,
    iat: 999,
    amr: [{ method: "password", timestamp }],
  });
  expect(
    validateClaims(authTime(800), subject, issuer, "authenticated", 1_000),
  ).toBe(true);
  expect(
    validateClaims(authTime(699), subject, issuer, "authenticated", 1_000),
  ).toBe(false);
});

test("guard rejects missing credentials and propagates provider rejection", async () => {
  const verify = jest.fn().mockRejectedValue(new Error("token rejected"));
  const guard = new AuthGuard({ verify } as unknown as AuthProvider);
  const context = (authorization?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({ headers: { authorization } }),
      }),
    }) as ExecutionContext;
  await expect(guard.canActivate(context())).rejects.toThrow("Unauthorized");
  expect(verify).not.toHaveBeenCalled();
  await expect(
    guard.canActivate(context("Bearer one.two.three")),
  ).rejects.toThrow("token rejected");
  expect(verify).toHaveBeenCalledWith("one.two.three");
});

test("validates monetary amounts as exact optional decimal strings", () => {
  for (const value of ["-0.01", "1e3", "1.001", "100000000000000", 25, ""])
    expect(money.safeParse(value).success).toBe(false);
  for (const value of ["0", "99999999999999.99", null])
    expect(parse(money, value)).toBe(value);
  expect(financial.safeParse({ estimatedSavings: null }).success).toBe(false);
});

test("blocks underage profiles, mass assignment, and invalid progress and consents", () => {
  expect(profile.safeParse({ ageRange: "17" }).success).toBe(false);
  expect(
    profile.safeParse({ fullName: "Asha Rao", userId: subject }).success,
  ).toBe(false);
  expect(profile.safeParse({ timezone: "Asia/Kolkata" }).success).toBe(true);
  expect(step.safeParse({ currentStep: 8 }).success).toBe(false);
  expect(consentPatch.safeParse({ ai_processing: "true" }).success).toBe(false);
});
