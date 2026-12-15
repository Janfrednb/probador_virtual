import { useState } from "react";
import { DELETE_CONFIRM_WORD } from "@pv/shared";
import { supabase } from "../../lib/supabase.ts";
import { clearUserData } from "../../lib/offline.ts";
import { useDeleteAll, useGiveConsent, type Me } from "./me.ts";

/** Privacidad (1.14): opción de investigación y borrar todo. */
export function PrivacySection({ me }: { me: Me }) {
  const consent = useGiveConsent();
  const del = useDeleteAll();
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");

  const deleteAll = () =>
    del.mutate(undefined, {
      onSuccess: async () => {
        await clearUserData();
        // La cuenta ya no existe en el servidor: solo cerrar localmente.
        await supabase.auth.signOut({ scope: "local" });
      },
    });

  return (
    <section className="mt-10">
      <h2 className="text-xs font-semibold tracking-wide uppercase opacity-60">Privacidad</h2>
      <label className="mt-2 flex items-start gap-3 rounded-2xl bg-white/50 p-4 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4"
          checked={me.consent.research}
          disabled={consent.isPending}
          onChange={(e) => consent.mutate(e.target.checked)}
        />
        <span>
          Permitir usar mis datos, sin fotos, para mejorar la app
          {me.consent.serviceAt && (
            <span className="block text-xs opacity-60">
              Aceptaste el uso para el servicio el{" "}
              {new Date(me.consent.serviceAt).toLocaleDateString("es-CO", { dateStyle: "medium" })}.
            </span>
          )}
        </span>
      </label>

      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="mt-4 w-full rounded-full border border-terracota py-3 text-sm text-terracota"
        >
          Borrar todo
        </button>
      ) : (
        <div className="mt-4 rounded-2xl border border-terracota p-4 text-sm">
          <p className="font-medium">
            Se borrará tu cuenta, todas tus fotos, prendas, perfil y datos.
          </p>
          <p className="mt-1 opacity-70">No se puede deshacer y no queda copia.</p>
          <label className="mt-3 block">
            <span className="text-xs opacity-60">Escribe {DELETE_CONFIRM_WORD} para confirmar</span>
            <input
              value={word}
              onChange={(e) => setWord(e.target.value)}
              autoCapitalize="characters"
              autoComplete="off"
              className="mt-1 w-full rounded-xl border border-arena bg-white px-3 py-2"
            />
          </label>
          <div className="mt-3 flex gap-3">
            <button
              onClick={() => {
                setOpen(false);
                setWord("");
              }}
              disabled={del.isPending}
              className="flex-1 rounded-full bg-arena py-2.5"
            >
              Cancelar
            </button>
            <button
              onClick={deleteAll}
              disabled={word.trim().toUpperCase() !== DELETE_CONFIRM_WORD || del.isPending}
              className="flex-1 rounded-full bg-terracota py-2.5 font-medium text-hueso disabled:opacity-40"
            >
              {del.isPending ? "Borrando…" : "Borrar todo"}
            </button>
          </div>
          {del.isError && (
            <p className="mt-2 text-terracota">
              No se pudo terminar: {del.error.message}. Puedes reintentar.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
