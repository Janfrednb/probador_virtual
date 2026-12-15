import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useGiveConsent, useMe } from "./me.ts";

/** Consentimiento inicial (1.14). El servicio es obligatorio; investigación es aparte y viene desmarcada. */
export function ConsentPage() {
  const me = useMe();
  const give = useGiveConsent();
  const navigate = useNavigate();
  const [accepted, setAccepted] = useState(false);
  const [research, setResearch] = useState(false);

  if (me.data?.consent.service) return <Navigate to="/onboarding" replace />;

  return (
    <main className="mx-auto max-w-md px-5 pt-8 pb-16">
      <h1 className="text-2xl font-semibold tracking-tight">Antes de empezar</h1>
      <p className="mt-2 text-sm opacity-70">
        Esto es lo que guarda la app y para qué. Puedes borrarlo todo cuando quieras.
      </p>

      <ul className="mt-5 space-y-3 text-sm">
        <Item title="Qué se guarda">
          Tus datos básicos (nombre, talla, ciudad, presupuesto, gustos), las fotos de tus prendas
          y, si las tomas, fotos de tu cuerpo y cara.
        </Item>
        <Item title="Para qué">
          Solo para que la app funcione para ti: tu inventario, tus outfits, tu perfil de estilo y
          sus recomendaciones.
        </Item>
        <Item title="Con quién se comparte">
          Las fotos se guardan en almacenamiento privado; nadie las ve sin tu sesión. Cuando pides
          un análisis con IA, las fotos necesarias se envían a un proveedor de IA (Anthropic) solo
          para generar esa respuesta.
        </Item>
        <Item title="Borrar todo">
          En Mis datos → Privacidad puedes borrar tu cuenta, tus fotos y tus prendas de una vez. No
          queda copia.
        </Item>
      </ul>

      <label className="mt-6 flex items-start gap-3 rounded-2xl bg-arena p-4 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
        />
        <span>
          <span className="font-medium">Acepto que mis datos y fotos se usen para el servicio</span>
          <span className="block text-xs opacity-60">Necesario para usar la app.</span>
        </span>
      </label>
      <label className="mt-2 flex items-start gap-3 rounded-2xl border border-arena p-4 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={research}
          onChange={(e) => setResearch(e.target.checked)}
        />
        <span>
          <span className="font-medium">
            Opcional: permitir usar mis datos, sin fotos, para mejorar la app
          </span>
          <span className="block text-xs opacity-60">
            Puedes cambiarlo en Mis datos cuando quieras.
          </span>
        </span>
      </label>

      <button
        disabled={!accepted || give.isPending}
        onClick={() =>
          give.mutate(research, { onSuccess: () => navigate("/onboarding", { replace: true }) })
        }
        className="mt-6 w-full rounded-full bg-carbon py-3 text-sm font-medium text-hueso disabled:opacity-40"
      >
        {give.isPending ? "Guardando…" : "Continuar"}
      </button>
      {give.isError && <p className="mt-3 text-sm text-terracota">{give.error.message}</p>}
    </main>
  );
}

function Item({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <li>
      <span className="block font-medium">{title}</span>
      <span className="opacity-70">{children}</span>
    </li>
  );
}
