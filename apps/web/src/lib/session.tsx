import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import type { Permission, SessionResponse } from "@eigen/shared";
import { currentLocale, i18n } from "../i18n/index.ts";
import { api, ApiError, setSessionEndedHandler } from "./api.ts";

export const SESSION_KEY = ["session"] as const;

interface SessionState {
  session: SessionResponse | null;
  loading: boolean;
  /** Reload after sign-in, sign-out or company changes. */
  refresh(): Promise<void>;
  can(permission: Permission): boolean;
}

const SessionContext = createContext<SessionState | null>(null);

async function fetchSession(): Promise<SessionResponse | null> {
  try {
    return await api.get<SessionResponse>("/auth/session");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: SESSION_KEY, queryFn: fetchSession, staleTime: 60_000 });
  const session = query.data ?? null;

  useEffect(() => {
    setSessionEndedHandler(() => void client.invalidateQueries({ queryKey: SESSION_KEY }));
    return () => setSessionEndedHandler(undefined);
  }, [client]);

  // The person's own language setting wins over the browser's.
  const userLocale = session?.user.locale;
  useEffect(() => {
    if (userLocale && userLocale !== currentLocale()) void i18n.changeLanguage(userLocale);
  }, [userLocale]);

  const value: SessionState = {
    session,
    loading: query.isPending,
    refresh: async () => {
      // Everything cached belonged to the previous person or company.
      client.removeQueries({ predicate: (q) => q.queryKey[0] !== SESSION_KEY[0] });
      await client.invalidateQueries({ queryKey: SESSION_KEY });
      await client.refetchQueries({ queryKey: SESSION_KEY });
    },
    can: (permission) => !!session?.activeOrganization?.permissions.includes(permission),
  };
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/** Session if inside the provider (the language switcher also appears on public pages in tests). */
export function useOptionalSession(): SessionState | null {
  return useContext(SessionContext);
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
