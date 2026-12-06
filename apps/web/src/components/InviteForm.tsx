import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { canAssignRole, type MembershipRole, ROLES_BY_LEVEL } from "@eigen/shared";
import { api } from "../lib/api.ts";
import { useAction, useDynamicT } from "../lib/forms.ts";
import { useSession } from "../lib/session.tsx";
import { Alert, Button, Input, Select } from "./ui/index.ts";

/** Invite by email with a role at or below your own. */
export function InviteForm({ onInvited }: { onInvited?: (email: string) => void }) {
  const { t } = useTranslation();
  const dt = useDynamicT();
  const { session } = useSession();
  const client = useQueryClient();
  const myRole = (session?.activeOrganization?.role ?? "VIEWER") as MembershipRole;
  const roles = ROLES_BY_LEVEL.filter((r) => canAssignRole(myRole, r));
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<MembershipRole>(
    roles.includes("AGENT") ? "AGENT" : roles[roles.length - 1]!,
  );
  const action = useAction(async () => {
    await api.post("/team/invitations", { email, role });
    onInvited?.(email);
    setEmail("");
    await client.invalidateQueries({ queryKey: ["invitations"] });
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void action.run();
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3" aria-label={t("team.invite.title")}>
      {action.error && <Alert tone="error">{action.error}</Alert>}
      <div className="grid min-w-0 items-end gap-3 lg:grid-cols-[minmax(0,1fr)_12rem_auto]">
        <Input
          label={t("team.invite.email")}
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Select
          label={t("team.invite.role")}
          value={role}
          onChange={(e) => setRole(e.target.value as MembershipRole)}
          options={roles.map((r) => ({ value: r, label: dt(`roles.${r}`) }))}
        />
        <Button type="submit" loading={action.busy}>
          {t("team.invite.submit")}
        </Button>
      </div>
    </form>
  );
}
