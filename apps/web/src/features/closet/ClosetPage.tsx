import { useState } from "react";
import { canRemoveBg } from "../cutout/removeBg.ts";
import { Link, useNavigate } from "react-router";
import {
  CATEGORY_LABELS,
  CATEGORY_PREFIX,
  GARMENT_CATEGORIES,
  normalizeCode,
  searchByCode,
} from "@pv/shared";
import { useMe } from "../me/me.ts";
import { useBodyPhotos } from "../photos/bodyPhotos.ts";
import { searchByName, useGarments, useTagPending } from "./garments.ts";
import { GarmentThumb } from "./GarmentThumb.tsx";
import { useAlerts, useToday } from "../rotation/rotation.ts";
import { useCategories } from "./categories.ts";

export function ClosetPage() {
  const me = useMe();
  const bodyPhotos = useBodyPhotos();
  const photosDone = bodyPhotos.data?.length ?? 4;
  const garments = useGarments();
  const today = useToday();
  const cats = useCategories();
  const alerts = useAlerts();
  const wornToday = today.data?.logs.some((l) => l.daysAgo === 0) ?? false;
  const forgotten = alerts.data?.length ?? 0;
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const hits = q.trim()
    ? (() => {
        const byCode = searchByCode(garments.data ?? [], q);
        const seen = new Set(byCode.map((g) => g.id));
        return [...byCode, ...searchByName(garments.data ?? [], q).filter((g) => !seen.has(g.id))];
      })()
    : null;

  const countBy = (cat: string) => garments.data?.filter((g) => g.category === cat).length ?? 0;
  const total = garments.data?.length ?? 0;
  const noCutout =
    garments.data?.filter((g) => g.code && g.status === "ACTIVE" && g.cutoutStatus === "PENDING")
      .length ?? 0;
  // Nuevas (DRAFT) en cola o en proceso: la IA las está revisando.
  const tagging =
    garments.data?.filter(
      (g) => g.tagStatus === "PROCESSING" || (g.status === "DRAFT" && g.tagStatus === "PENDING"),
    ).length ?? 0;
  const untagged =
    garments.data?.filter(
      (g) => (g.status !== "DRAFT" && g.tagStatus === "PENDING") || g.tagStatus === "ERROR",
    ).length ?? 0;
  const tagPending = useTagPending();
  const toReview =
    garments.data?.filter((g) => g.status === "DRAFT" && g.tagStatus === "READY").length ?? 0;

  const firstName = me.data?.displayName?.split(" ")[0];
  const dateRaw = new Date().toLocaleDateString("es-CO", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const dateLabel = dateRaw.charAt(0).toUpperCase() + dateRaw.slice(1);
  const covers = (garments.data ?? [])
    .filter((g) => g.status === "ACTIVE" && (g.cutoutUrl ?? g.thumbUrl))
    .slice(0, 3);

  const pending: Pending[] = [];
  if (toReview > 0)
    pending.push({
      to: "/closet/review",
      title: `${toReview} ${toReview === 1 ? "prenda por confirmar" : "prendas por confirmar"}`,
      hint: "Un toque y reciben su código",
      tone: "camel",
    });
  if (tagging > 0)
    pending.push({
      title: `Etiquetando ${tagging} ${tagging === 1 ? "prenda" : "prendas"}…`,
      hint: "La IA llena tipo, color, tela y formalidad",
      tone: "oliva",
    });
  else if (untagged > 0)
    pending.push({
      title: `${untagged} ${untagged === 1 ? "prenda sin etiquetar" : "prendas sin etiquetar"}`,
      hint: "Las necesita para armar tus pintas",
      tone: "oliva",
      action: {
        label: tagPending.isPending ? "…" : "Etiquetar",
        disabled: tagPending.isPending,
        onClick: () => tagPending.mutate(),
      },
    });
  if (forgotten > 0)
    pending.push({
      to: "/rotation",
      title:
        forgotten === 1 ? "1 prenda sin usar hace rato" : `${forgotten} prendas sin usar hace rato`,
      hint: "Pruébalas, arréglalas o sácalas",
      tone: "terracota",
    });
  if (photosDone < 4)
    pending.push({
      to: "/me/photos",
      title: "Tus fotos de cuerpo y cara",
      hint: `${photosDone} de 4 · las necesita tu perfil de estilo`,
      tone: "camel",
    });
  if (canRemoveBg && noCutout > 0)
    pending.push({
      to: "/closet/cutouts",
      title: `Quitar el fondo a ${noCutout} prenda${noCutout === 1 ? "" : "s"}`,
      hint: "Se hace en tu celular, gratis",
      tone: "carbon",
    });

  return (
    <main className="mx-auto max-w-md px-5 pt-7 pb-28">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs opacity-55">
            {dateLabel}
            {me.data?.city ? ` · ${me.data.city}` : ""}
          </p>
          <h1 className="mt-0.5 text-[1.7rem] leading-tight font-semibold tracking-tight">
            {firstName ? `Hola, ${firstName}` : "Hola"}
          </h1>
          {me.isError && <p className="text-xs text-terracota">Sin conexión con la API</p>}
        </div>
        <Link
          to="/me"
          aria-label="Mis datos"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-arena text-sm font-semibold"
        >
          {firstName?.[0]?.toUpperCase() ?? <Icon name="user" />}
        </Link>
      </header>

      {garments.isSuccess && total === 0 ? (
        <Welcome photosDone={photosDone} />
      ) : (
        <>
          {/* Acción principal */}
          <Link
            to="/probador"
            className="mt-6 flex items-center gap-4 overflow-hidden rounded-3xl bg-carbon p-5 text-hueso active:scale-[0.99]"
          >
            <span className="min-w-0 flex-1">
              <span className="text-[11px] font-semibold tracking-[0.15em] text-camel">
                PROBADOR
              </span>
              <span className="mt-1 block text-xl leading-snug font-semibold">
                ¿Qué me pongo hoy?
              </span>
              <span className="mt-1 block text-xs opacity-70">
                Desliza pintas armadas con tu clóset
              </span>
              <span className="mt-3 inline-block rounded-full bg-hueso px-4 py-1.5 text-xs font-semibold text-carbon">
                Ver pintas
              </span>
            </span>
            {covers.length > 0 && (
              <span aria-hidden className="relative h-28 w-24 shrink-0">
                {covers.map((g, i) => (
                  <img
                    key={g.id}
                    crossOrigin="anonymous"
                    src={(g.cutoutUrl ?? g.thumbUrl)!}
                    alt=""
                    className="absolute h-20 w-16 rounded-xl bg-hueso object-contain p-1 shadow-md"
                    style={{
                      left: `${i * 16}px`,
                      top: `${i * 12}px`,
                      transform: `rotate(${(i - 1) * 6}deg)`,
                    }}
                  />
                ))}
              </span>
            )}
          </Link>

          <Link to="/today" className="mt-2 flex items-center gap-3 rounded-2xl bg-arena px-4 py-3">
            <span
              className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${wornToday ? "bg-oliva text-hueso" : "bg-hueso"}`}
            >
              <Icon name={wornToday ? "check" : "hanger"} />
            </span>
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-medium">
                {wornToday ? "Hoy ya quedó registrado" : "Registra lo que te pusiste"}
              </span>
              <span className="block text-xs opacity-60">
                {wornToday ? "Toca para cambiarlo" : "Así la app sabe qué rotar"}
              </span>
            </span>
            <Icon name="chevron" className="opacity-40" />
          </Link>

          {pending.length > 0 && (
            <section className="mt-7">
              <h2 className="text-sm font-semibold">Pendientes</h2>
              <ul className="mt-2 divide-y divide-carbon/8 overflow-hidden rounded-2xl bg-arena">
                {pending.map((p) => (
                  <li key={p.title}>
                    <PendingRow p={p} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-7">
            <h2 className="text-sm font-semibold">Herramientas</h2>
            <ul className="mt-2 grid grid-cols-3 gap-2">
              {TOOLS.map((t) => (
                <li key={t.to}>
                  <Link
                    to={t.to}
                    className="flex h-full flex-col items-center justify-center gap-1.5 rounded-2xl bg-arena px-1 py-3.5 text-center active:scale-[0.97]"
                  >
                    <span className="grid h-9 w-9 place-items-center rounded-full bg-hueso">
                      <Icon name={t.icon} />
                    </span>
                    <span className="text-xs leading-tight font-medium">{t.label}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      <section className={`mt-7 ${garments.isSuccess && total === 0 ? "hidden" : ""}`}>
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold">
            Mi clóset
            {garments.data && (
              <span className="ml-1.5 font-normal opacity-50">
                {total} {total === 1 ? "prenda" : "prendas"}
              </span>
            )}
          </h2>
          <Link to="/closet/archived" className="text-xs underline opacity-55">
            Vendidas y regaladas
          </Link>
        </div>
        <form
          className="mt-2"
          onSubmit={(e) => {
            e.preventDefault();
            const exact = hits?.find((g) => g.code === normalizeCode(q));
            if (exact) navigate(`/closet/g/${exact.id}`);
          }}
        >
          <input
            type="search"
            inputMode="text"
            autoCapitalize="none"
            autoComplete="off"
            placeholder="Buscar por código o nombre: C14, boda…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full rounded-full bg-arena px-4 py-2.5 text-sm placeholder:opacity-50 focus:ring-2 focus:ring-camel focus:outline-none"
          />
        </form>

        {hits ? (
          hits.length === 0 ? (
            <p className="mt-6 text-sm opacity-60">
              Ninguna prenda con el código o nombre “{q.trim()}”.
            </p>
          ) : (
            <ul className="mt-5 grid grid-cols-3 gap-2">
              {hits.slice(0, 30).map((g) => (
                <li key={g.id}>
                  <GarmentThumb g={g} />
                </li>
              ))}
            </ul>
          )
        ) : (
          <ul className="mt-3 grid grid-cols-3 gap-2">
            {GARMENT_CATEGORIES.map((cat) => {
              const n = countBy(cat);
              const first = garments.data?.find(
                (g) => g.category === cat && (g.thumbUrl ?? g.photoUrl),
              );
              const cover = first?.thumbUrl ?? first?.photoUrl;
              return (
                <li key={cat}>
                  <CategoryTile
                    to={`/closet/c/${cat}`}
                    cover={cover}
                    prefix={CATEGORY_PREFIX[cat]}
                    label={CATEGORY_LABELS[cat]}
                    count={garments.isPending ? "…" : String(n)}
                  />
                </li>
              );
            })}
            {cats.data?.map((c) => {
              const first = garments.data?.find(
                (g) => g.customCategoryId === c.id && (g.thumbUrl ?? g.photoUrl),
              );
              const cover = first?.thumbUrl ?? first?.photoUrl;
              const n = garments.data
                ? garments.data.filter((g) => g.customCategoryId === c.id).length
                : c.count;
              return (
                <li key={c.id}>
                  <CategoryTile
                    to={`/closet/k/${c.id}`}
                    cover={cover}
                    prefix={CATEGORY_PREFIX[c.base]}
                    label={c.name}
                    count={String(n)}
                  />
                </li>
              );
            })}
            <li>
              <Link
                to="/closet/categories"
                className="flex aspect-square items-center justify-center rounded-2xl border-2 border-dashed border-carbon/15 p-2 text-center text-xs font-medium opacity-70"
              >
                + Nueva categoría
              </Link>
            </li>
          </ul>
        )}
      </section>

      <Link
        to="/closet/add"
        className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto block max-w-md rounded-full bg-carbon py-3.5 text-center text-sm font-medium text-hueso shadow-lg"
      >
        + Agregar prendas
      </Link>
    </main>
  );
}

// ─────────── Piezas de la pantalla principal ───────────

const TOOLS: { to: string; label: string; icon: IconName }[] = [
  { to: "/week", label: "Mi semana", icon: "calendar" },
  { to: "/trips", label: "Viajes", icon: "suitcase" },
  { to: "/evaluate", label: "¿Cómo me queda?", icon: "camera" },
  { to: "/chat", label: "Tu asesor", icon: "chat" },
  { to: "/favorites", label: "Inspiración", icon: "sparkle" },
  { to: "/shopping", label: "Compras", icon: "bag" },
  { to: "/hair", label: "Pelo y barba", icon: "scissors" },
  { to: "/stats", label: "Estadísticas", icon: "chart" },
  { to: "/rotation?tab=out", label: "Salir de la ropa", icon: "out" },
];

interface Pending {
  to?: string;
  title: string;
  hint: string;
  tone: "camel" | "oliva" | "terracota" | "carbon";
  action?: { label: string; disabled: boolean; onClick: () => void };
}

const DOT = {
  camel: "bg-camel",
  oliva: "bg-oliva",
  terracota: "bg-terracota",
  carbon: "bg-carbon/50",
} as const;

function PendingRow({ p }: { p: Pending }) {
  const body = (
    <>
      <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-full ${DOT[p.tone]}`} />
      <span className="min-w-0 flex-1 text-sm">
        <span className="block font-medium">{p.title}</span>
        <span className="block text-xs opacity-60">{p.hint}</span>
      </span>
    </>
  );
  if (p.to)
    return (
      <Link to={p.to} className="flex items-center gap-3 px-4 py-3">
        {body}
        <Icon name="chevron" className="opacity-40" />
      </Link>
    );
  return (
    <div className="flex items-center gap-3 px-4 py-3">
      {body}
      {p.action && (
        <button
          onClick={p.action.onClick}
          disabled={p.action.disabled}
          className="shrink-0 rounded-full bg-carbon px-3.5 py-1.5 text-xs font-medium text-hueso disabled:opacity-50"
        >
          {p.action.label}
        </button>
      )}
    </div>
  );
}

function CategoryTile(props: {
  to: string;
  cover: string | null | undefined;
  prefix: string;
  label: string;
  count: string;
}) {
  return (
    <Link to={props.to} className="block active:scale-[0.97]">
      <span className="relative block aspect-square overflow-hidden rounded-2xl bg-arena">
        {props.cover ? (
          <img
            crossOrigin="anonymous"
            src={props.cover}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="grid h-full place-items-center text-lg font-semibold text-camel/60">
            {props.prefix}
          </span>
        )}
        <span className="absolute top-1.5 right-1.5 rounded-full bg-hueso/90 px-1.5 text-[10px] font-semibold">
          {props.count}
        </span>
      </span>
      <span className="mt-1 block truncate text-xs font-medium">{props.label}</span>
    </Link>
  );
}

/** Clóset vacío: 3 pasos claros en vez de una pantalla llena de opciones. */
function Welcome({ photosDone }: { photosDone: number }) {
  const steps = [
    {
      n: 1,
      title: "Sube tus prendas",
      hint: "Fotos desde la galería, varias a la vez",
      to: "/closet/add",
    },
    {
      n: 2,
      title: "Tómate las fotos de cuerpo y cara",
      hint: photosDone >= 4 ? "Listas ✓" : `${photosDone} de 4`,
      to: "/me/photos",
    },
    {
      n: 3,
      title: "Prueba pintas en el probador",
      hint: "La app aprende tu gusto",
      to: "/probador",
    },
  ];
  return (
    <section className="mt-6 rounded-3xl bg-carbon p-5 text-hueso">
      <p className="text-[11px] font-semibold tracking-[0.15em] text-camel">EMPIEZA AQUÍ</p>
      <h2 className="mt-1 text-xl font-semibold">Arma tu clóset en 3 pasos</h2>
      <ol className="mt-4 space-y-2">
        {steps.map((s) => (
          <li key={s.n}>
            <Link to={s.to} className="flex items-center gap-3 rounded-2xl bg-hueso/10 px-3 py-2.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-camel text-xs font-semibold text-carbon">
                {s.n}
              </span>
              <span className="min-w-0 flex-1 text-sm">
                <span className="block font-medium">{s.title}</span>
                <span className="block text-xs opacity-70">{s.hint}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

type IconName =
  | "calendar"
  | "suitcase"
  | "camera"
  | "chat"
  | "sparkle"
  | "bag"
  | "scissors"
  | "chart"
  | "out"
  | "chevron"
  | "check"
  | "hanger"
  | "user";

const ICON_PATHS: Record<IconName, string[]> = {
  calendar: ["M4 6h16v14H4z", "M8 3v5", "M16 3v5", "M4 10h16"],
  suitcase: ["M4 8h16v12H4z", "M9 8V5h6v3", "M4 13h16"],
  camera: ["M3 8h4l2-3h6l2 3h4v12H3z", "M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z"],
  chat: ["M4 5h16v11H9l-5 4z"],
  sparkle: ["M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z"],
  bag: ["M5 8h14l-1 13H6z", "M9 8V6a3 3 0 0 1 6 0v2"],
  scissors: [
    "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
    "M8.5 7.5L20 19",
    "M8.5 16.5L20 5",
  ],
  chart: ["M4 20V11", "M10 20V5", "M16 20v-6", "M3 20h18"],
  out: ["M14 4h6v6", "M20 4l-9 9", "M18 14v6H4V6h6"],
  chevron: ["M9 6l6 6-6 6"],
  check: ["M5 12l5 5 9-10"],
  hanger: ["M12 7a2 2 0 1 1 2-2", "M12 7v2L3 16h18l-9-7"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4 21a8 8 0 0 1 16 0"],
};

function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={`shrink-0 ${className}`}
    >
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
