import type { Profile } from "@finora/shared-types";
import { ages, currencies, experiences, occupations } from "@/lib/options";

export function SelectField({
  name,
  label,
  values,
  value,
}: {
  name: string;
  label: string;
  values: string[];
  value?: string | null;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select name={name} defaultValue={value ?? ""} required>
        <option value="" disabled>
          Choose an option
        </option>
        {values.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
    </label>
  );
}

export function ProfileFields({
  profile,
  withExperience,
}: {
  profile: Profile;
  withExperience?: boolean;
}) {
  return (
    <div className="form-grid">
      <label className="field">
        <span>Display name</span>
        <input
          name="fullName"
          autoComplete="name"
          defaultValue={profile.fullName}
          required
          minLength={2}
          maxLength={80}
        />
      </label>
      <SelectField
        name="ageRange"
        label="Age range (18+)"
        values={ages}
        value={profile.ageRange}
      />
      <SelectField
        name="occupation"
        label="Occupation"
        values={occupations}
        value={profile.occupation}
      />
      <SelectField
        name="preferredCurrency"
        label="Preferred currency"
        values={currencies}
        value={profile.preferredCurrency}
      />
      <label className="field">
        <span>Timezone</span>
        <input
          name="timezone"
          defaultValue={profile.timezone}
          required
          maxLength={100}
          list="timezones"
        />
        <datalist id="timezones">
          {[
            "Asia/Kolkata",
            "UTC",
            "Europe/London",
            "America/New_York",
            "Asia/Singapore",
          ].map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
      </label>
      {withExperience && (
        <SelectField
          name="financialExperience"
          label="Financial experience"
          values={experiences}
          value={profile.financialExperience}
        />
      )}
    </div>
  );
}
