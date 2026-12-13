export type Theme = "light" | "dark" | "system";
export type ConsentType =
  | "ai_processing"
  | "analytics"
  | "email_notifications"
  | "personalised_insights";
export interface Profile {
  fullName: string;
  ageRange: string | null;
  occupation: string | null;
  preferredCurrency: string;
  timezone: string;
  financialExperience: string | null;
  onboardingCompletedAt: string | null;
}
export interface FinancialProfile {
  estimatedMonthlyIncome: string | null;
  estimatedMonthlyExpenses: string | null;
  estimatedSavings: string | null;
  estimatedOutstandingDebt: string | null;
  currency: string;
  source: "onboarding_estimate";
}
export interface OnboardingState {
  profile: Profile;
  financial: FinancialProfile | null;
  objectives: string[];
  preferences: { theme: Theme; language: string };
  consents: Record<ConsentType, boolean>;
  currentStep: number;
  completed: boolean;
}
