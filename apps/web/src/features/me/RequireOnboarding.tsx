import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { useMe } from "./me.ts";

/** Lleva al onboarding mientras no esté completo. Sin conexión deja pasar (el clóset muestra el error). */
export function RequireOnboarding({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isPending) return <div className="grid h-full place-items-center text-sm opacity-60">Cargando…</div>;
  if (me.data && !me.data.onboardedAt) return <Navigate to="/onboarding" replace />;
  return children;
}
