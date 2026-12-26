import type { ReactNode } from "react";
import { Link } from "react-router";
import { cop, useClosetStats, type StatGarment } from "./rotation.ts";

/** Estadísticas del clóset (Fase 4). */
export function StatsPage() {
  const stats = useClosetStats();
  const s = stats.data;
  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Cómo usas tu clóset</h1>
      {stats.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : stats.isError || !s ? (
        <p className="mt-6 text-sm text-terracota">{stats.error?.message}</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Tile value={`${s.usedLast30} de ${s.total}`} label="prendas usadas en 30 días" />
            <Tile value={String(s.checkInsLast30)} label="registros en 30 días" />
          </div>
          {s.checkInsLast30 === 0 && (
            <p className="mt-3 text-sm opacity-70">
              Para que esto diga algo,{" "}
              <Link to="/today" className="underline">
                registra lo que te pones
              </Link>{" "}
              cada día (toma unos segundos).
            </p>
          )}
          <Section
            title="Las que más usas"
            empty="Aún no hay usos registrados."
            items={s.mostUsed}
            note={(g) => `${g.wearCount} ${g.wearCount === 1 ? "vez" : "veces"}`}
          />
          <Section
            title="Prendas llave"
            hint="Salen en más pintas que te gustaron o que usaste: son la base de tu clóset."
            empty="Aparecen cuando des ♥ en el probador o registres pintas."
            items={s.keys}
            note={(g) => `${(g as StatGarment & { outfits: number }).outfits} pintas`}
          />
          <Section
            title="Huérfanas"
            hint="Combinan con menos de 3 prendas de tu clóset. Una compra o un cambio de reglas puede rescatarlas."
            empty="Ninguna: todas combinan con al menos 3."
            items={s.orphans}
            note={(g) => {
              const n = (g as StatGarment & { partners: number }).partners;
              return n === 0 ? "con ninguna" : `con ${n}`;
            }}
          />
          <Section
            title="Nunca registradas"
            empty="Todas se han usado al menos una vez."
            items={s.neverUsed}
            note={(g) => `${g.idleDays} días`}
          />
          <Section
            title="Costo por uso"
            hint="Precio de compra dividido entre las veces que la usaste. Pon el precio en la ficha de la prenda."
            empty="Pon el precio en la ficha de tus prendas para verlo."
            items={s.costPerUse}
            note={(g) => cop.format(g.costPerUse!)}
          />
        </>
      )}
    </main>
  );
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <div className="rounded-2xl bg-arena p-3">
      <p className="text-xl font-semibold">{value}</p>
      <p className="text-xs opacity-70">{label}</p>
    </div>
  );
}

function Section({
  title,
  hint,
  empty,
  items,
  note,
}: {
  title: string;
  hint?: string;
  empty: string;
  items: StatGarment[];
  note: (g: StatGarment) => ReactNode;
}) {
  return (
    <section className="mt-6">
      <h2 className="text-sm font-medium">{title}</h2>
      {hint && <p className="text-xs opacity-60">{hint}</p>}
      {items.length === 0 ? (
        <p className="mt-2 text-xs opacity-60">{empty}</p>
      ) : (
        <ul className="mt-2 flex gap-2 overflow-x-auto pb-1">
          {items.map((g) => {
            const src = g.cutoutUrl ?? g.thumbUrl;
            return (
              <li key={g.id} className="w-20 shrink-0">
                <Link to={`/closet/g/${g.id}`} className="block">
                  <span className="relative block aspect-[3/4] overflow-hidden rounded-xl bg-arena">
                    {src && (
                      <img
                        crossOrigin="anonymous"
                        src={src}
                        alt=""
                        loading="lazy"
                        className={`h-full w-full ${g.cutoutUrl ? "object-contain p-1" : "object-cover"}`}
                      />
                    )}
                    <span className="absolute bottom-1 left-1 rounded-full bg-hueso/85 px-1.5 text-[10px] font-semibold">
                      {g.code}
                    </span>
                  </span>
                  <span className="mt-1 block text-center text-[11px] opacity-80">{note(g)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
