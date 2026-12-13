"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { Eye, EyeOff } from "lucide-react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { Resolver } from "react-hook-form";
import { authSchemas, type AuthFlow } from "@/lib/auth-schema";
import { authenticate } from "@/lib/auth-actions";
import { Button } from "../ui/button";

type FormValues = {
  email: string;
  password: string;
  confirmation: string;
  fullName: string;
  acknowledge: boolean;
};
const submitLabels = {
  "sign-up": "Create account",
  "sign-in": "Sign in",
  "forgot-password": "Send reset link",
  "reset-password": "Update password",
};

const watchHydration = () => () => {};
const hydrated = () => true;
const beforeHydration = () => false;

export function AuthForm({ flow }: { flow: AuthFlow }) {
  const ready = useSyncExternalStore(watchHydration, hydrated, beforeHydration);
  const [pending, transition] = useTransition();
  const [failure, setFailure] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(authSchemas[flow]) as Resolver<FormValues>,
    defaultValues: { acknowledge: false },
  });
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const signup = flow === "sign-up",
    signin = flow === "sign-in",
    reset = flow === "reset-password";
  function field(
    name: Exclude<keyof FormValues, "acknowledge">,
    label: string,
    type: string,
    autoComplete: string,
  ) {
    return (
      <div className="field">
        <label htmlFor={name}>{label}</label>
        <div className={type === "password" ? "password-field" : undefined}>
          <input
            id={name}
            type={type === "password" && revealed[name] ? "text" : type}
            autoComplete={autoComplete}
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `${name}-error` : undefined}
            {...register(name)}
          />
          {type === "password" && (
            <button
              type="button"
              className="icon-button"
              aria-label={`Show ${label.toLowerCase()}`}
              aria-pressed={Boolean(revealed[name])}
              onClick={() =>
                setRevealed((current) => ({
                  ...current,
                  [name]: !current[name],
                }))
              }
            >
              {revealed[name] ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          )}
        </div>
        {errors[name] && (
          <small id={`${name}-error`} className="error">
            {errors[name]?.message}
          </small>
        )}
      </div>
    );
  }
  return (
    <form
      noValidate
      method="post"
      onSubmit={handleSubmit((values) =>
        transition(async () => {
          setFailure("");
          const result = await authenticate(flow, values);
          if (result.error) setFailure(result.error);
        }),
      )}
    >
      <fieldset disabled={!ready}>
        {signup && field("fullName", "Full name", "text", "name")}
        {!reset && field("email", "Email address", "email", "email")}
        {(signup || signin || reset) &&
          field(
            "password",
            "Password",
            "password",
            signin ? "current-password" : "new-password",
          )}
        {(signup || reset) &&
          field("confirmation", "Confirm password", "password", "new-password")}
        {signup && (
          <div className="field">
            <label className="choice">
              <input type="checkbox" {...register("acknowledge")} />
              <span>
                I acknowledge the <Link href="/terms">terms</Link> and{" "}
                <Link href="/privacy">privacy information</Link>.
              </span>
            </label>
            {errors.acknowledge && (
              <small className="error">{errors.acknowledge.message}</small>
            )}
          </div>
        )}
        {signin && (
          <Link className="form-link" href="/forgot-password">
            Forgot password?
          </Link>
        )}
        {failure && (
          <p className="error" role="alert">
            {failure}
          </p>
        )}
        <Button className="full" disabled={pending}>
          {pending ? "Please wait…" : submitLabels[flow]}
        </Button>
      </fieldset>
    </form>
  );
}
