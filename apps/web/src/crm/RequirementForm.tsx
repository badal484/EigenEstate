import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  FINANCING,
  POSSESSION_TIMELINES,
  READINESS,
  type Requirement,
  SUPPORTED_LOCALES,
  UNIT_TYPES,
} from "@eigen/shared";
import { Checkbox, Input, Select } from "../components/ui/index.ts";
import {
  paiseToRupees,
  rupeesToPaise,
  sqftToHundredthsOrNull,
  useEnumOptions,
  useEnumT,
  useFmt,
} from "./format.ts";

/** Text state for the requirement inputs (amounts in rupees, areas in sq ft). */
export interface RequirementDraft {
  budgetMin: string;
  budgetMax: string;
  rentMin: string;
  rentMax: string;
  unitTypes: string[];
  localities: string;
  cities: string;
  areaMin: string;
  areaMax: string;
  possession: string;
  readiness: string;
  financing: string;
  language: string;
}

const list = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export function draftFromRequirement(r: Requirement = {}): RequirementDraft {
  return {
    budgetMin: paiseToRupees(r.budgetMinMinor),
    budgetMax: paiseToRupees(r.budgetMaxMinor),
    rentMin: paiseToRupees(r.rentMinMinor),
    rentMax: paiseToRupees(r.rentMaxMinor),
    unitTypes: [...(r.unitTypes ?? [])],
    localities: (r.localities ?? []).join(", "),
    cities: (r.cities ?? []).join(", "),
    areaMin: r.areaMinHundredths ? String(r.areaMinHundredths / 100) : "",
    areaMax: r.areaMaxHundredths ? String(r.areaMaxHundredths / 100) : "",
    possession: r.possession ?? "",
    readiness: r.readiness ?? "",
    financing: r.financing ?? "",
    language: r.language ?? "",
  };
}

/** Empty inputs become null, so a person can clear a value on purpose. */
export function requirementFromDraft(d: RequirementDraft): Requirement {
  return {
    budgetMinMinor: rupeesToPaise(d.budgetMin),
    budgetMaxMinor: rupeesToPaise(d.budgetMax),
    rentMinMinor: rupeesToPaise(d.rentMin),
    rentMaxMinor: rupeesToPaise(d.rentMax),
    unitTypes: d.unitTypes.length ? (d.unitTypes as Requirement["unitTypes"]) : null,
    localities: list(d.localities).length ? list(d.localities) : null,
    cities: list(d.cities).length ? list(d.cities) : null,
    areaMinHundredths: sqftToHundredthsOrNull(d.areaMin),
    areaMaxHundredths: sqftToHundredthsOrNull(d.areaMax),
    possession: (d.possession || null) as Requirement["possession"],
    readiness: (d.readiness || null) as Requirement["readiness"],
    financing: (d.financing || null) as Requirement["financing"],
    language: (d.language || null) as Requirement["language"],
  };
}

export function useRequirementDraft(initial?: Requirement) {
  return useState<RequirementDraft>(() => draftFromRequirement(initial));
}

export function RequirementFields({
  draft,
  onChange,
  rent,
}: {
  draft: RequirementDraft;
  onChange: (d: RequirementDraft) => void;
  /** Show rent fields instead of budget fields. */
  rent?: boolean;
}) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const enumT = useEnumT();
  const set = (k: keyof RequirementDraft) => (e: { target: { value: string } }) =>
    onChange({ ...draft, [k]: e.target.value });
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {rent ? (
        <>
          <Input
            label={t("crm.req.rentMin")}
            inputMode="decimal"
            value={draft.rentMin}
            onChange={set("rentMin")}
          />
          <Input
            label={t("crm.req.rentMax")}
            inputMode="decimal"
            value={draft.rentMax}
            onChange={set("rentMax")}
          />
        </>
      ) : (
        <>
          <Input
            label={t("crm.req.budgetMin")}
            hint={t("crm.common.rupeesHint")}
            inputMode="decimal"
            value={draft.budgetMin}
            onChange={set("budgetMin")}
          />
          <Input
            label={t("crm.req.budgetMax")}
            hint={t("crm.common.rupeesHint")}
            inputMode="decimal"
            value={draft.budgetMax}
            onChange={set("budgetMax")}
          />
        </>
      )}
      <Input
        label={t("crm.req.localities")}
        hint={t("crm.common.commaHint")}
        value={draft.localities}
        onChange={set("localities")}
      />
      <Input
        label={t("crm.req.cities")}
        hint={t("crm.common.commaHint")}
        value={draft.cities}
        onChange={set("cities")}
      />
      <Input
        label={t("crm.req.areaMin")}
        inputMode="decimal"
        value={draft.areaMin}
        onChange={set("areaMin")}
      />
      <Input
        label={t("crm.req.areaMax")}
        inputMode="decimal"
        value={draft.areaMax}
        onChange={set("areaMax")}
      />
      <Select
        label={t("crm.req.possession")}
        value={draft.possession}
        onChange={set("possession")}
        options={enumOptions("possession", POSSESSION_TIMELINES, t("crm.common.notSet"))}
      />
      <Select
        label={t("crm.req.readiness")}
        value={draft.readiness}
        onChange={set("readiness")}
        options={enumOptions("readiness", READINESS, t("crm.common.notSet"))}
      />
      <Select
        label={t("crm.req.financing")}
        value={draft.financing}
        onChange={set("financing")}
        options={enumOptions("financing", FINANCING, t("crm.common.notSet"))}
      />
      <Select
        label={t("crm.req.language")}
        value={draft.language}
        onChange={set("language")}
        options={[
          { value: "", label: t("crm.common.notSet") },
          ...SUPPORTED_LOCALES.map((l) => ({ value: l.code, label: l.nativeName })),
        ]}
      />
      <fieldset className="md:col-span-2">
        <legend className="mb-2 text-sm font-medium">{t("crm.req.unitTypes")}</legend>
        <div className="flex flex-wrap gap-4">
          {UNIT_TYPES.map((u) => (
            <Checkbox
              key={u}
              label={enumT("unitType", u)}
              checked={draft.unitTypes.includes(u)}
              onChange={(e) =>
                onChange({
                  ...draft,
                  unitTypes: e.target.checked
                    ? [...draft.unitTypes, u]
                    : draft.unitTypes.filter((x) => x !== u),
                })
              }
            />
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/** Read-only summary of a requirement. */
export function useRequirementText() {
  const { t } = useTranslation();
  const fmt = useFmt();
  const enumT = useEnumT();
  return (field: string, value: unknown): string => {
    if (value === null || value === undefined || (Array.isArray(value) && value.length === 0))
      return t("crm.common.notSet");
    if (field.endsWith("Minor")) return fmt.words(String(value));
    if (field.endsWith("Hundredths")) return fmt.area(Number(value));
    if (field === "unitTypes")
      return (value as string[]).map((u) => enumT("unitType", u)).join(", ");
    if (field === "possession") return enumT("possession", String(value));
    if (field === "financing") return enumT("financing", String(value));
    if (field === "readiness") return enumT("readiness", String(value));
    if (field === "purpose") return enumT("enquiryPurpose", String(value));
    if (field === "language")
      return SUPPORTED_LOCALES.find((l) => l.code === value)?.nativeName ?? String(value);
    if (Array.isArray(value)) return value.join(", ");
    return String(value);
  };
}
