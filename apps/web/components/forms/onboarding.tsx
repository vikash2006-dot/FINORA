"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { OnboardingState } from "@finora/shared-types";
import { saveAccount } from "@/lib/account-actions";
import {
  consentCopy,
  experiences,
  financeFields,
  objectives,
} from "@/lib/options";
import { ProfileFields, SelectField } from "./profile-fields";
import { Button } from "../ui/button";
import { signOut } from "@/lib/auth-actions";

const titles = [
  "Welcome to FINORA",
  "Make it yours",
  "Your financial overview",
  "What matters to you?",
  "Your financial experience",
  "Your privacy choices",
  "Your workspace is ready",
];
const descriptions = [
  "Set up a workspace for your money. You can pause and resume from your last saved step.",
  "Set the basics for your profile. FINORA is for adults aged 18 and above.",
  "Provide estimates in your preferred currency if you know them. Leave any amount blank to skip it.",
  "Choose the objectives you want to focus on. You can select more than one.",
  "Tell us how familiar you are with personal finance.",
  "Each option is voluntary. You can use the core workspace with every option disabled.",
  "You can update your profile and privacy choices anytime in Settings.",
];
export function Onboarding({ initial }: { initial: OnboardingState }) {
  const [state, setState] = useState(initial);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const router = useRouter();
  const step = state.currentStep;

  function save(update: Parameters<typeof saveAccount>[0], payload: unknown) {
    setError("");
    start(async () => {
      const result = await saveAccount(update, payload);
      if (result.error) setError(result.error);
      else if (result.state?.completed) {
        router.replace("/dashboard");
        router.refresh();
      } else if (result.state) setState(result.state);
    });
  }
  function advance(form: FormData) {
    const currentStep = Math.min(7, step + 1);
    if (step === 2 || step === 5)
      save("onboardingProfile", { ...Object.fromEntries(form), currentStep });
    else if (step === 3)
      save("onboardingFinancial", {
        ...Object.fromEntries(
          Object.keys(financeFields).map((key) => [
            key,
            String(form.get(key) ?? "").trim() || null,
          ]),
        ),
        currentStep,
      });
    else if (step === 4)
      save("onboardingObjectives", {
        objectives: form.getAll("objective"),
        currentStep,
      });
    else if (step === 6)
      save("onboardingPreferences", {
        consents: Object.fromEntries(
          Object.keys(consentCopy)
            .filter((key) => !key.startsWith("companion_"))
            .map((key) => [key, form.has(key)]),
        ),
        currentStep,
      });
    else if (step === 7) save("onboardingComplete", {});
    else save("onboardingPreferences", { currentStep });
  }
  return (
    <section className="panel wizard">
      <div className="section-top">
        <span className="eyebrow">STEP {step} OF 7</span>
        <form action={signOut}>
          <Button type="submit" variant="quiet">
            Sign out
          </Button>
        </form>
      </div>
      <ol className="wizard-stepper" aria-label="Onboarding steps">
        {titles.map((title, index) => (
          <li
            key={title}
            aria-current={step === index + 1 ? "step" : undefined}
            data-complete={step > index + 1}
          >
            <span className="sr-only">{title}</span>
          </li>
        ))}
      </ol>
      <progress
        className="sr-only"
        value={step}
        max={7}
        aria-label="Onboarding progress"
      />
      <h1>
        {titles[step - 1]}
        {step === 7 ? `, ${state.profile.fullName.split(" ")[0]}` : ""}
      </h1>
      <p className="muted">{descriptions[step - 1]}</p>
      {step === 7 && (
        <p className="notice">
          Your overview is ready. Start by adding an account, or explore the
          sample dashboard from there.
        </p>
      )}
      <form
        method="post"
        key={step}
        onSubmit={(event) => {
          event.preventDefault();
          advance(new FormData(event.currentTarget));
        }}
      >
        <fieldset disabled={pending}>
          {step === 2 && <ProfileFields profile={state.profile} />}
          {step === 3 && (
            <div className="form-grid">
              {Object.entries(financeFields).map(([key, label]) => (
                <label className="field" key={key}>
                  {label} ({state.profile.preferredCurrency})
                  <input
                    name={key}
                    inputMode="decimal"
                    pattern="[0-9]{1,14}(\.[0-9]{1,2})?"
                    defaultValue={
                      state.financial?.[key as keyof typeof financeFields] ?? ""
                    }
                  />
                </label>
              ))}
            </div>
          )}
          {step === 4 && (
            <div className="choices">
              {objectives.map((value) => (
                <label className="choice" key={value}>
                  <input
                    name="objective"
                    type="checkbox"
                    value={value}
                    defaultChecked={state.objectives.includes(value)}
                  />
                  {value}
                </label>
              ))}
            </div>
          )}
          {step === 5 && (
            <SelectField
              name="financialExperience"
              label="Experience level"
              values={experiences}
              value={state.profile.financialExperience}
            />
          )}
          {step === 6 && (
            <div className="choices">
              {Object.entries(consentCopy)
                .filter(([key]) => !key.startsWith("companion_"))
                .map(([key, [label, detail]]) => (
                  <label className="choice" key={key}>
                    <input
                      name={key}
                      type="checkbox"
                      defaultChecked={
                        state.consents[key as keyof typeof state.consents]
                      }
                    />
                    <span>
                      <strong>{label}</strong>
                      <small>{detail}</small>
                    </span>
                  </label>
                ))}
            </div>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="wizard-actions">
            {step > 1 && (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  save("onboardingPreferences", { currentStep: step - 1 })
                }
              >
                Back
              </Button>
            )}
            <Button type="submit">
              {pending ? "Saving…" : step === 7 ? "Open dashboard" : "Continue"}
            </Button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
