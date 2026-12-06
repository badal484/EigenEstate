import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { ContactSummaryDto, Paged } from "@eigen/shared";
import { Button, Input } from "../components/ui/index.ts";
import { api } from "../lib/api.ts";

/** Find a contact by name or phone and pick one (keyboard friendly: a list of buttons). */
export function ContactPicker({
  value,
  onChange,
  label,
}: {
  value: { id: string; name: string } | null;
  onChange: (c: { id: string; name: string } | null) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [search, setSearch] = useState("");
  const results = useQuery({
    queryKey: ["crm", "contacts", "picker", search],
    queryFn: () =>
      api.get<Paged<ContactSummaryDto>>(`/crm/contacts?limit=8&q=${encodeURIComponent(search)}`),
    enabled: search.length >= 2,
  });
  if (value) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium">{label ?? t("crm.picker.contact")}</span>
        <span className="flex items-center gap-2 text-sm">
          <strong>{value.name}</strong>
          <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
            {t("crm.picker.change")}
          </Button>
        </span>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-2">
        <Input
          label={label ?? t("crm.picker.contact")}
          placeholder={t("crm.contacts.searchHint")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              setSearch(q.trim());
            }
          }}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          // A search needs at least 2 characters; until then the button cannot do anything.
          disabled={q.trim().length < 2}
          onClick={() => setSearch(q.trim())}
        >
          {t("crm.common.searchButton")}
        </Button>
      </div>
      {results.data && (
        <ul className="flex flex-col gap-1" aria-label={t("crm.picker.results")}>
          {results.data.items.length === 0 && (
            <li className="text-sm text-ink-muted">{t("crm.picker.none")}</li>
          )}
          {results.data.items.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onChange({ id: c.id, name: c.name })}
                className="w-full rounded-md px-2 py-1 text-left text-sm hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-focus-ring "
              >
                {c.name} · {c.primaryPhone ?? "—"}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
