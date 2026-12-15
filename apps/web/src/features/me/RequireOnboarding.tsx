import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { useMe } from "./me.ts";

const Loading = () => (
  <div className="grid h-full place-items-center text-sm opacity-60">Cargando…</div>
);

/** Primero el consentimiento (1.14); sin él no se guarda nada. Sin conexión deja pasar (la pantalla muestra el error). */
export function RequireConsent({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.data && !me.data.consent.service) return <Navigate to="/consent" replace />;
  return children;
}

/** Luego el onboarding: lleva a él mientras no esté completo. */
export function RequireOnboarding({ children }: { children: ReactNode }) {
  const me = useMe();
  if (me.isPending) return <Loading />;
  if (me.data && !me.data.consent.service) return <Navigate to="/consent" replace />;
  if (me.data && !me.data.onboardedAt) return <Navigate to="/onboarding" replace />;
  return children;
}
