import { useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import {
  buildGoogleMapsUrl,
  isShortGoogleMapsUrl,
  parseGoogleMapsCoords,
  type ProjectBody,
  PROJECT_RELATIONSHIPS,
  PROJECT_STATUSES,
  type ProjectDto,
  UNIT_STATUSES,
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
import { currentLocale } from "../../i18n/index.ts";
import { useEnumOptions, useEnumT, useFmt } from "../../crm/format.ts";
import {
  Badge,
  Disclosure,
  TextArea,
  TextLink,
  UNIT_STATUS_TONE,
  useProjects,
} from "../../crm/ui.tsx";
import { api } from "../../lib/api.ts";
import { useAction } from "../../lib/forms.ts";
import { useSession } from "../../lib/session.tsx";

/** Create or edit a project. */
export function ProjectForm({
  project,
  onSaved,
}: {
  project?: ProjectDto;
  onSaved: (p: ProjectDto) => void;
}) {
  const { t } = useTranslation();
  const enumOptions = useEnumOptions();
  const locale = currentLocale();
  const [f, setF] = useState({
    name: project?.name ?? "",
    developerName: project?.developerName ?? "",
    reraNumber: project?.reraNumber ?? "",
    state: project?.state ?? "",
    city: project?.city ?? "",
    locality: project?.locality ?? "",
    address: project?.address ?? "",
    latitude: project?.latitude?.toString() ?? "",
    longitude: project?.longitude?.toString() ?? "",
    status: project?.status ?? "UNDER_CONSTRUCTION",
    possessionDate: project?.possessionDate ?? "",
    amenities: (project?.amenities ?? []).join(", "),
    description: project?.description?.[locale] ?? "",
    relationship: project?.relationship ?? "OWN",
    mandateStart: project?.mandateStart ?? "",
    mandateEnd: project?.mandateEnd ?? "",
    commissionTerms: project?.commissionTerms ?? "",
  });
  const [mapsLink, setMapsLink] = useState("");
  const [mapsError, setMapsError] = useState<string | null>(null);
  const [resolvingMaps, setResolvingMaps] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF((x) => ({ ...x, [k]: e.target.value }));
  const handleMapsLink = async (raw: string) => {
    setMapsLink(raw);
    setMapsError(null);
    const trimmed = raw.trim();
    if (!trimmed) return;
    const direct = parseGoogleMapsCoords(trimmed);
    if (direct) {
      setF((x) => ({
        ...x,
        latitude: String(direct.latitude),
        longitude: String(direct.longitude),
      }));
      return;
    }
    if (!isShortGoogleMapsUrl(trimmed)) return;
    setResolvingMaps(true);
    try {
      const resolved = await api.post<{ latitude: number; longitude: number }>(
        "/crm/maps/resolve",
        { url: trimmed },
      );
      setF((x) => ({
        ...x,
        latitude: String(resolved.latitude),
        longitude: String(resolved.longitude),
      }));
    } catch {
      setMapsError(t("crm.projects.mapsLinkInvalid"));
    } finally {
      setResolvingMaps(false);
    }
  };
  const mapsUrl =
    f.latitude.trim() && f.longitude.trim()
      ? buildGoogleMapsUrl(Number(f.latitude), Number(f.longitude))
      : null;
  const action = useAction(async () => {
    const body: ProjectBody = {
      name: f.name,
      developerName: f.developerName || null,
      reraNumber: f.reraNumber || null,
      state: f.state || null,
      city: f.city,
      locality: f.locality || null,
      address: f.address || null,
      latitude: f.latitude ? Number(f.latitude) : null,
      longitude: f.longitude ? Number(f.longitude) : null,
      status: f.status as ProjectBody["status"],
      possessionDate: (f.possessionDate || null) as ProjectBody["possessionDate"],
      amenities: f.amenities
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
      description: { ...(project?.description ?? {}), [locale]: f.description },
      relationship: f.relationship as ProjectBody["relationship"],
      mandateStart: (f.mandateStart || null) as ProjectBody["mandateStart"],
      mandateEnd: (f.mandateEnd || null) as ProjectBody["mandateEnd"],
      commissionTerms: f.commissionTerms || null,
    };
    const saved = project
      ? await api.put<ProjectDto>(`/crm/projects/${project.id}`, body)
      : await api.post<ProjectDto>("/crm/projects", body);
    onSaved(saved);
  });
  return (
    <form
      className="grid grid-cols-1 gap-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      {action.error && (
        <div className="md:col-span-2">
          <Alert tone="error">{action.error}</Alert>
        </div>
      )}
      <Input label={t("crm.projects.name")} required value={f.name} onChange={set("name")} />
      <Input
        label={t("crm.projects.developer")}
        value={f.developerName}
        onChange={set("developerName")}
      />
      <Input label={t("crm.projects.rera")} value={f.reraNumber} onChange={set("reraNumber")} />
      <Select
        label={t("crm.projects.status")}
        value={f.status}
        onChange={set("status")}
        options={enumOptions("projectStatus", PROJECT_STATUSES)}
      />
      <Input label={t("crm.projects.city")} required value={f.city} onChange={set("city")} />
      <Input label={t("crm.projects.locality")} value={f.locality} onChange={set("locality")} />
      <Input label={t("crm.projects.state")} value={f.state} onChange={set("state")} />
      <Input
        label={t("crm.projects.possession")}
        type="date"
        value={f.possessionDate}
        onChange={set("possessionDate")}
      />
      <div className="md:col-span-2">
        <Input label={t("crm.projects.address")} value={f.address} onChange={set("address")} />
      </div>
      <div className="md:col-span-2">
        <Input
          label={t("crm.projects.mapsLink")}
          hint={
            resolvingMaps
              ? "..."
              : mapsError
                ? undefined
                : t("crm.projects.mapsLinkHint")
          }
          error={mapsError ?? undefined}
          placeholder="https://maps.app.goo.gl/... or https://www.google.com/maps/..."
          value={mapsLink}
          onChange={(e) => void handleMapsLink(e.target.value)}
        />
      </div>
      <Input
        label={t("crm.projects.latitude")}
        inputMode="decimal"
        value={f.latitude}
        onChange={set("latitude")}
      />
      <Input
        label={t("crm.projects.longitude")}
        inputMode="decimal"
        value={f.longitude}
        onChange={set("longitude")}
      />
      {mapsUrl && (
        <div className="md:col-span-2 -mt-1">
          <a
            href={mapsUrl}
            target="_blank"
            rel="noreferrer"
            className="text-sm underline text-ink-muted hover:text-ink"
          >
            {t("crm.projects.openInMaps")} ↗
          </a>
        </div>
      )}
      <div className="md:col-span-2">
        <Input
          label={t("crm.projects.amenities")}
          hint={t("crm.common.commaHint")}
          value={f.amenities}
          onChange={set("amenities")}
        />
      </div>
      <div className="md:col-span-2">
        <TextArea
          label={t("crm.projects.description")}
          hint={t("crm.projects.descriptionHint")}
          value={f.description}
          onChange={set("description")}
        />
      </div>
      <Select
        label={t("crm.projects.relationship")}
        value={f.relationship}
        onChange={set("relationship")}
        options={enumOptions("relationship", PROJECT_RELATIONSHIPS)}
      />
      {f.relationship === "REPRESENTED" && (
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
          <div className="md:col-span-2">
            <TextArea
              label={t("crm.projects.commission")}
              value={f.commissionTerms}
              onChange={set("commissionTerms")}
            />
          </div>
        </>
      )}
      <div className="md:col-span-2">
        <Button type="submit" loading={action.busy}>
          {project ? t("common.save") : t("crm.projects.create")}
        </Button>
      </div>
    </form>
  );
}

export function UnitCounts({ counts }: { counts: ProjectDto["unitCounts"] }) {
  const enumT = useEnumT();
  return (
    <span className="flex flex-wrap gap-1">
      {UNIT_STATUSES.filter((s) => counts[s]).map((s) => (
        <Badge key={s} tone={UNIT_STATUS_TONE[s]}>
          {enumT("unitStatus", s)}: {counts[s]}
        </Badge>
      ))}
    </span>
  );
}

export function ProjectsPage() {
  const { t } = useTranslation();
  const enumT = useEnumT();
  const fmt = useFmt();
  const { can } = useSession();
  const navigate = useNavigate();
  const projects = useProjects();
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <PageHeader title={t("crm.projects.title")} intro={t("crm.projects.intro")} />
      {can("properties.edit") && (
        <Card>
          <Disclosure label={t("crm.projects.new")}>
            {() => <ProjectForm onSaved={(p) => void navigate(`/projects/${p.id}`)} />}
          </Disclosure>
        </Card>
      )}
      <Card>
        {projects.isPending ? (
          <Spinner />
        ) : projects.isError ? (
          <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
        ) : (
          <Table
            caption={t("crm.projects.title")}
            captionHidden
            rows={projects.data}
            rowKey={(p) => p.id}
            empty={t("crm.projects.empty")}
            columns={[
              {
                key: "name",
                header: t("crm.projects.name"),
                cell: (p) => <TextLink to={`/projects/${p.id}`}>{p.name}</TextLink>,
              },
              {
                key: "where",
                header: t("crm.projects.city"),
                cell: (p) => [p.locality, p.city].filter(Boolean).join(", "),
              },
              {
                key: "status",
                header: t("crm.projects.status"),
                cell: (p) => enumT("projectStatus", p.status),
              },
              {
                key: "possession",
                header: t("crm.projects.possession"),
                cell: (p) => fmt.date(p.possessionDate),
              },
              {
                key: "units",
                header: t("crm.projects.units"),
                cell: (p) => <UnitCounts counts={p.unitCounts} />,
              },
            ]}
          />
        )}
      </Card>
    </div>
  );
}
