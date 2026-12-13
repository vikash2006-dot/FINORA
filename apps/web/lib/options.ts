import type { ConsentType } from "@finora/shared-types";
export const ages = ["18–24", "25–34", "35–44", "45–54", "55+"];
export const occupations = [
  "Student",
  "Salaried professional",
  "Freelancer",
  "Self-employed",
  "Other",
  "Prefer not to say",
];
export const experiences = [
  "Beginner",
  "Intermediate",
  "Advanced",
  "Prefer not to say",
];
export const currencies = ["INR", "USD", "EUR", "GBP"];
export const objectives = [
  "Understand my spending",
  "Save more money",
  "Build an emergency fund",
  "Create a monthly budget",
  "Manage existing debt",
  "Learn about investing",
  "Plan future purchases",
  "Improve financial habits",
];
export const financeFields = {
  estimatedMonthlyIncome: "Estimated monthly income",
  estimatedMonthlyExpenses: "Estimated monthly expenses",
  estimatedSavings: "Estimated savings",
  estimatedOutstandingDebt: "Estimated outstanding debt",
} as const;
export const consentCopy: Record<ConsentType, [string, string]> = {
  ai_processing: [
    "AI processing",
    "Allow approved future AI features to use financial details you choose to share.",
  ],
  analytics: [
    "Product analytics",
    "Allow optional usage measurement to help improve FINORA.",
  ],
  email_notifications: [
    "Email notifications",
    "Allow optional updates about your FINORA workspace.",
  ],
  personalised_insights: [
    "Personalised insights",
    "Allow future insights tailored to the information you provide.",
  ],
};
