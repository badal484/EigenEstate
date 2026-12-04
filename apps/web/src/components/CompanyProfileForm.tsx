import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type CompanyProfile,
  INDIAN_STATES,
  isPlausibleRera,
  isValidGstin,
  isValidPan,
  normalizeTaxId,
  ORGANIZATION_TYPES,
} from "@eigen/shared";
import { useDynamicT } from "../lib/forms.ts";
import { Alert, Button, Input, Select } from "./ui/index.ts";

export type ProfileValues = {
  name: string;
  type: CompanyProfile["type"];
  city: string;
  state: string;
  reraNumber: string;
  gstin: string;
  pan: string;
};

export const emptyProfile: ProfileValues = {
  name: "",
  type: "BROKERAGE",
  city: "",
  state: "MH",
  reraNumber: "",
  gstin: "",
  pan: "",
};

/** Company details form (wizard step 1 and the company settings page). */
export function CompanyProfileForm({
  initial,
  submitLabel,
  onSubmit,
  busy,
  error,
  disabled,
}: {
  initial: ProfileValues;
  submitLabel: string;
  onSubmit: (values: ProfileValues) => void;
  busy?: boolean;
  error?: string | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const [v, setV] = useState(initial);
  const [touched, setTouched] = useState(false);
  const set = (k: keyof ProfileValues) => (e: { target: { value: string } }) =>
    setV((old) => ({ ...old, [k]: e.target.value }));
  const errors = {
    name: v.name.trim().length < 2 ? t("company.errors.name") : undefined,
    city: !v.city.trim() ? t("company.errors.city") : undefined,
    gstin:
      v.gstin && !isValidGstin(normalizeTaxId(v.gstin)) ? t("company.errors.gstin") : undefined,
    pan: v.pan && !isValidPan(normalizeTaxId(v.pan)) ? t("company.errors.pan") : undefined,
    reraNumber:
      v.reraNumber && !isPlausibleRera(v.reraNumber.trim()) ? t("company.errors.rera") : undefined,
  };
  const valid = Object.values(errors).every((e) => !e);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (valid) onSubmit(v);
  };
  const show = (msg?: string) => (touched ? msg : undefined);
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      {error && <Alert tone="error">{error}</Alert>}
      <fieldset disabled={disabled} className="flex flex-col gap-4">
        <Input
          label={t("company.fields.name")}
          required
          value={v.name}
          onChange={set("name")}
          error={show(errors.name)}
        />
        <Select
          label={t("company.fields.type")}
          value={v.type}
          onChange={set("type")}
          options={ORGANIZATION_TYPES.map((o) => ({ value: o, label: dt(`company.types.${o}`) }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={t("company.fields.city")}
            required
            value={v.city}
            onChange={set("city")}
            error={show(errors.city)}
          />
          <Select
            label={t("company.fields.state")}
            value={v.state}
            onChange={set("state")}
            options={INDIAN_STATES.map((s) => ({ value: s.code, label: s.name }))}
          />
        </div>
        <Input
          label={t("company.fields.rera")}
          hint={t("company.optional")}
          value={v.reraNumber}
          onChange={set("reraNumber")}
          error={show(errors.reraNumber)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label={t("company.fields.gstin")}
            hint={t("company.optional")}
            value={v.gstin}
            onChange={set("gstin")}
            error={show(errors.gstin)}
            autoCapitalize="characters"
          />
          <Input
            label={t("company.fields.pan")}
            hint={t("company.optional")}
            value={v.pan}
            onChange={set("pan")}
            error={show(errors.pan)}
            autoCapitalize="characters"
          />
        </div>
      </fieldset>
      {!disabled && (
        <div>
          <Button type="submit" loading={busy}>
            {submitLabel}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Body for the API: empty optional fields become null. */
export function profileBody(v: ProfileValues) {
  return {
    name: v.name,
    type: v.type,
    city: v.city,
    state: v.state,
    reraNumber: v.reraNumber.trim() || null,
    gstin: v.gstin.trim() || null,
    pan: v.pan.trim() || null,
  };
}
