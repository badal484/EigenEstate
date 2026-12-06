import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  canAssignRole,
  canManageMember,
  formatDateTime,
  type MembershipRole,
  ROLES_BY_LEVEL,
} from "@eigen/shared";
import { GoogleButton, googleStartUrl } from "../components/auth/GoogleSignIn.tsx";
import { InviteForm } from "../components/InviteForm.tsx";
import {
  Alert,
  Button,
  Card,
  ConfirmButton,
  ErrorState,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
  useToast,
} from "../components/ui/index.ts";
import { currentLocale } from "../i18n/index.ts";
import { api } from "../lib/api.ts";
import { useAction, useDynamicT, useErrorText } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";

interface Member {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  role: MembershipRole;
  status: "ACTIVE" | "DEACTIVATED";
  twoStepEnabled: boolean;
  joinedAt: string;
  isYou: boolean;
}
interface Invitation {
  id: string;
  email: string;
  role: MembershipRole;
  invitedBy: string | null;
  expiresAt: string;
  lastSentAt: string | null;
}

function MemberActions({ m }: { m: Member }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const { session } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const myRole = session!.activeOrganization!.role as MembershipRole;
  if (m.isYou || !canManageMember(myRole, m.role)) return null;
  const run = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast.show(done, "success");
      await client.invalidateQueries({ queryKey: ["members"] });
    } catch (e) {
      toast.show(errorText(e), "error");
    }
  };
  const base = `/team/members/${m.membershipId}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor={`role-${m.membershipId}`}>
        {t("team.members.changeRole", { name: m.name })}
      </label>
      <select
        id={`role-${m.membershipId}`}
        value={m.role}
        onChange={(e) =>
          void run(() => api.patch(base, { role: e.target.value }), t("team.members.roleChanged"))
        }
        className="h-8 rounded-md border border-border-control bg-surface-100 px-2 text-sm "
      >
        {ROLES_BY_LEVEL.filter((r) => canAssignRole(myRole, r)).map((r) => (
          <option key={r} value={r}>
            {dt(`roles.${r}`)}
          </option>
        ))}
      </select>
      {m.status === "ACTIVE" ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            void run(() => api.post(`${base}/deactivate`), t("team.members.deactivated"))
          }
        >
          {t("team.members.deactivate")}
        </Button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            void run(() => api.post(`${base}/reactivate`), t("team.members.reactivated"))
          }
        >
          {t("team.members.reactivate")}
        </Button>
      )}
      <ConfirmButton
        size="sm"
        variant="ghost"
        question={t("team.members.removeConfirm", { name: m.name })}
        onConfirm={() => run(() => api.delete(base), t("team.members.removed"))}
      >
        {t("team.members.remove")}
      </ConfirmButton>
    </div>
  );
}

function TransferOwnership({ members }: { members: Member[] }) {
  const { t } = useTranslation();
  const { session, refresh } = useSession();
  const client = useQueryClient();
  const candidates = members.filter((m) => !m.isYou && m.status === "ACTIVE");
  const [to, setTo] = useState("");
  const [code, setCode] = useState("");
  const [done, setDone] = useState(false);
  const action = useAction(async () => {
    await api.post("/team/ownership-transfer", {
      toMembershipId: to || candidates[0]?.membershipId,
      ...(session?.user.twoStepEnabled ? { code } : {}),
    });
    setDone(true);
    await client.invalidateQueries({ queryKey: ["members"] });
    await refresh();
  });
  if (!candidates.length)
    return <p className="text-sm text-ink-muted">{t("team.transfer.noCandidates")}</p>;
  if (done) return <Alert tone="success">{t("team.transfer.done")}</Alert>;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <p className="text-sm text-ink-muted ">{t("team.transfer.intro")}</p>
      {action.errorCode === "RECENT_SIGN_IN_REQUIRED" ? (
        <Alert tone="warning" className="flex flex-col gap-2">
          <p>{t("team.transfer.signInAgain")}</p>
          <div>
            <GoogleButton
              url={googleStartUrl({ intent: "login", next: "/team" })}
              label={t("auth.google.continue")}
            />
          </div>
        </Alert>
      ) : (
        action.error && <Alert tone="error">{action.error}</Alert>
      )}
      <Select
        label={t("team.transfer.to")}
        value={to || candidates[0]!.membershipId}
        onChange={(e) => setTo(e.target.value)}
        options={candidates.map((m) => ({
          value: m.membershipId,
          label: `${m.name} (${m.email})`,
        }))}
      />
      {session?.user.twoStepEnabled && (
        <Input
          label={t("team.transfer.code")}
          autoComplete="one-time-code"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      )}
      <div>
        <Button type="submit" variant="danger" loading={action.busy}>
          {t("team.transfer.submit")}
        </Button>
      </div>
    </form>
  );
}

export function TeamPage() {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const { can } = useSession();
  const client = useQueryClient();
  const toast = useToast();
  const errorText = useErrorText();
  const locale = currentLocale();
  const members = useQuery({
    queryKey: ["members"],
    queryFn: () => api.get<Member[]>("/team/members"),
  });
  const invites = useQuery({
    queryKey: ["invitations"],
    queryFn: () => api.get<Invitation[]>("/team/invitations"),
  });
  const inviteAction = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast.show(msg, "success");
      await client.invalidateQueries({ queryKey: ["invitations"] });
    } catch (e) {
      toast.show(errorText(e), "error");
    }
  };
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t("team.title")} intro={t("team.intro")} />
      {can("team.invite") && (
        <Card title={t("team.invite.title")}>
          <InviteForm
            onInvited={(email) => toast.show(t("team.invite.sent", { email }), "success")}
          />
        </Card>
      )}
      <Card title={t("team.members.title")}>
        {members.isPending ? (
          <Spinner />
        ) : members.isError ? (
          <ErrorState error={members.error} onRetry={() => void members.refetch()} />
        ) : (
          <Table
            caption={t("team.members.title")}
            captionHidden
            rows={members.data}
            rowKey={(m) => m.membershipId}
            columns={[
              {
                key: "name",
                header: t("team.members.name"),
                cell: (m) => (
                  <div>
                    <p className="font-medium">
                      {m.name}{" "}
                      {m.isYou && (
                        <span className="text-xs text-ink-muted">({t("team.members.you")})</span>
                      )}
                    </p>
                    <p className="text-xs text-ink-muted">{m.email}</p>
                  </div>
                ),
              },
              { key: "role", header: t("team.members.role"), cell: (m) => dt(`roles.${m.role}`) },
              {
                key: "status",
                header: t("team.members.status"),
                cell: (m) =>
                  m.status === "ACTIVE" ? t("team.members.active") : t("team.members.inactive"),
              },
              {
                key: "twoStep",
                header: t("team.members.twoStep"),
                cell: (m) => (m.twoStepEnabled ? t("common.yes") : t("common.no")),
              },
              ...(can("team.manage")
                ? [
                    {
                      key: "actions",
                      header: t("team.members.actions"),
                      cell: (m: Member) => <MemberActions m={m} />,
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
      <Card title={t("team.pending.title")}>
        {invites.isPending ? (
          <Spinner />
        ) : invites.isError ? (
          <ErrorState error={invites.error} onRetry={() => void invites.refetch()} />
        ) : (
          <Table
            caption={t("team.pending.title")}
            captionHidden
            rows={invites.data}
            rowKey={(i) => i.id}
            empty={t("team.pending.empty")}
            columns={[
              { key: "email", header: t("team.invite.email"), cell: (i) => i.email },
              { key: "role", header: t("team.invite.role"), cell: (i) => dt(`roles.${i.role}`) },
              {
                key: "expires",
                header: t("team.pending.expires"),
                cell: (i) =>
                  new Date(i.expiresAt) < new Date()
                    ? t("team.pending.expired")
                    : formatDateTime(i.expiresAt, { locale }),
              },
              ...(can("team.invite")
                ? [
                    {
                      key: "actions",
                      header: t("team.members.actions"),
                      cell: (i: Invitation) => (
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              void inviteAction(
                                () => api.post(`/team/invitations/${i.id}/resend`),
                                t("team.pending.resent"),
                              )
                            }
                          >
                            {t("team.pending.resend")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void inviteAction(
                                () => api.delete(`/team/invitations/${i.id}`),
                                t("team.pending.revoked"),
                              )
                            }
                          >
                            {t("team.pending.revoke")}
                          </Button>
                        </div>
                      ),
                    },
                  ]
                : []),
            ]}
          />
        )}
      </Card>
      {can("ownership.transfer") && members.data && (
        <Card title={t("team.transfer.title")}>
          <TransferOwnership members={members.data} />
        </Card>
      )}
    </div>
  );
}
