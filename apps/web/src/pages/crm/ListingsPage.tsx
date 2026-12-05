import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  FURNISHINGS,
  LISTING_KINDS,
  LISTING_STATUSES,
  type ListingDto,
  MANDATE_TYPES,
  type Paged,
  UNIT_TYPES,
} from "@eigen/shared";
import {
  Alert,
  Button,
  Card,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
} from "../../components/ui/index.ts";
import { ContactPicker } from "../../crm/ContactPicker.tsx";
import {
  paiseToRupees,
  rupeesToPaise,
  sqftToHundredthsOrNull,
  useEnumOptions,
  useEnumT,
  useFmt,
} from "../../crm/format.ts";
import { Badge, Disclosure, Facts, TextLink, useMemberOptions } from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";
import { MediaTab } from "./ProjectDetailPage.tsx";

function ListingForm({ listing, onDone }: { listing?: ListingDto; onDone: () => void }) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const agents = useMemberOptions("");
  const [owner, setOwner] = useState<{ id: string; name: string } | null>(
    listing?.ownerContactId
      ? { id: listing.ownerContactId, name: t("crm.listings.ownerSet") }
      : null,
  );
  const [f, setF] = useState({
    kind: listing?.kind ?? "RESALE",
    title: listing?.title ?? "",
    address: listing?.address ?? "",
    locality: listing?.locality ?? "",
    city: listing?.city ?? "",
    unitType: listing?.unitType ?? "BHK2",
    area: listing?.carpetAreaHundredths ? String(listing.carpetAreaHundredths / 100) : "",
    asking: paiseToRupees(listing?.askingPriceMinor),
    rent: paiseToRupees(listing?.monthlyRentMinor),
    deposit: paiseToRupees(listing?.depositMinor),
    availableFrom: listing?.availableFrom ?? "",
    furnishing: listing?.furnishing ?? "",
    status: listing?.status ?? "ACTIVE",
    mandateType: listing?.mandateType ?? "NONE",
    mandateStart: listing?.mandateStart ?? "",
    mandateEnd: listing?.mandateEnd ?? "",
    agentUserId: listing?.agentUserId ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const action = useAction(async () => {
    const body = {
      kind: f.kind,
      title: f.title,
      ownerContactId: owner?.id ?? null,
      agentUserId: f.agentUserId || null,
      address: f.address || null,
      locality: f.locality || null,
      city: f.city,
      unitType: f.unitType,
      carpetAreaHundredths: sqftToHundredthsOrNull(f.area),
      askingPriceMinor: f.kind === "RESALE" ? rupeesToPaise(f.asking) : null,
      monthlyRentMinor: f.kind === "RENT" ? rupeesToPaise(f.rent) : null,
      depositMinor: f.kind === "RENT" ? rupeesToPaise(f.deposit) : null,
      availableFrom: f.availableFrom || null,
      furnishing: f.furnishing || null,
      status: f.status,
      mandateType: f.mandateType,
      mandateStart: f.mandateType !== "NONE" ? f.mandateStart || null : null,
      mandateEnd: f.mandateType !== "NONE" ? f.mandateEnd || null : null,
    };
    if (listing) await api.put(`/crm/listings/${listing.id}`, body);
    else await api.post("/crm/listings", body);
    onDone();
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-3">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      <Select
        label={t("crm.listings.kind")}
        value={f.kind}
        onChange={set("kind")}
        options={enumOptions("listingKind", LISTING_KINDS)}
      />
      <div className="md:col-span-2">
        <Input
          label={t("crm.listings.listingTitle")}
          required
          value={f.title}
          onChange={set("title")}
        />
      </div>
      <Input label={t("crm.projects.locality")} value={f.locality} onChange={set("locality")} />
      <Input label={t("crm.projects.city")} required value={f.city} onChange={set("city")} />
      <Input label={t("crm.projects.address")} value={f.address} onChange={set("address")} />
      <Select
        label={t("crm.units.type")}
        value={f.unitType}
        onChange={set("unitType")}
        options={enumOptions("unitType", UNIT_TYPES)}
      />
      <Input
        label={t("crm.units.carpetSqft")}
        inputMode="decimal"
        value={f.area}
        onChange={set("area")}
      />
      <Select
        label={t("crm.listings.furnishing")}
        value={f.furnishing}
        onChange={set("furnishing")}
        options={enumOptions("furnishing", FURNISHINGS, t("crm.common.notSet"))}
      />
      {f.kind === "RESALE" ? (
        <Input
          label={t("crm.listings.asking")}
          hint={t("crm.common.rupeesHint")}
          inputMode="decimal"
          value={f.asking}
          onChange={set("asking")}
        />
      ) : (
        <>
          <Input
            label={t("crm.listings.rent")}
            hint={t("crm.common.rupeesHint")}
            inputMode="decimal"
            value={f.rent}
            onChange={set("rent")}
          />
          <Input
            label={t("crm.listings.deposit")}
            hint={t("crm.common.rupeesHint")}
            inputMode="decimal"
            value={f.deposit}
            onChange={set("deposit")}
          />
        </>
      )}
      <Input
        label={t("crm.listings.availableFrom")}
        type="date"
        value={f.availableFrom}
        onChange={set("availableFrom")}
      />
      <Select
        label={t("crm.listings.status")}
        value={f.status}
        onChange={set("status")}
        options={enumOptions("listingStatus", LISTING_STATUSES)}
      />
      <Select
        label={t("crm.listings.agent")}
        value={f.agentUserId}
        onChange={set("agentUserId")}
        options={agents}
      />
      <Select
        label={t("crm.listings.mandate")}
        value={f.mandateType}
        onChange={set("mandateType")}
        options={enumOptions("mandate", MANDATE_TYPES)}
      />
      {f.mandateType !== "NONE" && (
        <>
          <Input
            label={t("crm.projects.mandateStart")}
            type="date"
            value={f.mandateStart}
            onChange={set("mandateStart")}
          />
          <Input
            label={t("crm.projects.mandateEnd")}
            type="date"
            value={f.mandateEnd}
            onChange={set("mandateEnd")}
          />
        </>
      )}
      <div className="md:col-span-3">
        <ContactPicker value={owner} onChange={setOwner} label={t("crm.listings.ownerContact")} />
      </div>
      <div className="md:col-span-3">
        <Button type="submit" loading={action.busy}>
          {listing ? t("common.save") : t("crm.listings.create")}
        </Button>
      </div>
    </form>
  );
}

export function ListingsPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const enumOptions = useEnumOptions();
  const fmt = useFmt();
  const { can } = useSession();
  const [params, setParams] = useSearchParams();
  const openId = params.get("open");
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const qs = new URLSearchParams({ limit: "200" });
  if (kind) qs.set("kind", kind);
  if (status) qs.set("status", status);
  const listings = useQuery({
    queryKey: ["crm", "listings", qs.toString()],
    queryFn: () => api.get<Paged<ListingDto>>(`/crm/listings?${qs}`),
  });
  const open = useQuery({
    queryKey: ["crm", "listing", openId],
    queryFn: () => api.get<ListingDto>(`/crm/listings/${openId}`),
    enabled: !!openId,
  });
  const price = (l: ListingDto) =>
    l.kind === "RENT"
      ? t("crm.listings.perMonth", { amount: fmt.money(l.monthlyRentMinor) })
      : fmt.words(l.askingPriceMinor);
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("crm.listings.title")} intro={t("crm.listings.intro")} />
      {openId && open.data && (
        <Card
          title={open.data.title}
          actions={
            <Button size="sm" variant="ghost" onClick={() => setParams({})}>
              {t("crm.common.close")}
            </Button>
          }
        >
          <Facts
            items={[
              [t("crm.listings.kind"), enumT("listingKind", open.data.kind)],
              [t("crm.listings.status"), enumT("listingStatus", open.data.status)],
              [t("crm.listings.price"), price(open.data)],
              [t("crm.units.area"), fmt.area(open.data.carpetAreaHundredths)],
              [
                t("crm.projects.city"),
                [open.data.locality, open.data.city].filter(Boolean).join(", "),
              ],
              [t("crm.listings.availableFrom"), fmt.date(open.data.availableFrom)],
              [t("crm.listings.mandate"), enumT("mandate", open.data.mandateType)],
              [
                t("crm.listings.ownerContact"),
                open.data.ownerContactId ? (
                  <TextLink key="o" to={`/contacts/${open.data.ownerContactId}`}>
                    {t("crm.listings.openOwner")}
                  </TextLink>
                ) : (
                  "—"
                ),
              ],
            ]}
          />
          <div className="mt-4 flex flex-col gap-4">
            {can("properties.edit") && (
              <Disclosure label={t("crm.listings.edit")}>
                {(close) => (
                  <ListingForm
                    listing={open.data}
                    onDone={() => {
                      close();
                      void open.refetch();
                      void listings.refetch();
                    }}
                  />
                )}
              </Disclosure>
            )}
            <h3 className="font-medium">{t("crm.media.title")}</h3>
            <MediaTab entity="listings" id={open.data.id} canEdit={can("properties.edit")} />
          </div>
        </Card>
      )}
      {can("properties.edit") && (
        <Card>
          <Disclosure label={t("crm.listings.new")}>
            {(close) => (
              <ListingForm
                onDone={() => {
                  close();
                  void listings.refetch();
                }}
              />
            )}
          </Disclosure>
        </Card>
      )}
      <Card>
        <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-4">
          <Select
            label={t("crm.listings.kind")}
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={enumOptions("listingKind", LISTING_KINDS, t("crm.common.all"))}
          />
          <Select
            label={t("crm.listings.status")}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={enumOptions("listingStatus", LISTING_STATUSES, t("crm.common.all"))}
          />
        </div>
        {listings.isPending ? (
          <Spinner />
        ) : listings.isError ? (
          <ErrorState error={listings.error} onRetry={() => void listings.refetch()} />
        ) : (
          <Table
            caption={t("crm.listings.title")}
            captionHidden
            rows={listings.data.items}
            rowKey={(l) => l.id}
            empty={t("crm.listings.empty")}
            columns={[
              {
                key: "title",
                header: t("crm.listings.listingTitle"),
                cell: (l) => (
                  <button
                    type="button"
                    className="text-left font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-100"
                    onClick={() => setParams({ open: l.id })}
                  >
                    {l.title}
                  </button>
                ),
              },
              {
                key: "kind",
                header: t("crm.listings.kind"),
                cell: (l) => enumT("listingKind", l.kind),
              },
              {
                key: "type",
                header: t("crm.units.type"),
                cell: (l) => enumT("unitType", l.unitType),
              },
              {
                key: "where",
                header: t("crm.projects.city"),
                cell: (l) => [l.locality, l.city].filter(Boolean).join(", "),
              },
              { key: "price", header: t("crm.listings.price"), cell: price },
              {
                key: "status",
                header: t("crm.listings.status"),
                cell: (l) => <Badge>{enumT("listingStatus", l.status)}</Badge>,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
