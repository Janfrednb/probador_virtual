import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { CONTRAST_LABELS, SUBTONE_LABELS } from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import {
  ALL_BLOCKS,
  useAcceptBlocks,
  useGenerateProfile,
  useProfileDraft,
  type ProfileBlock,
  type ProfileProposal,
  type StyleProfile,
} from "./style.ts";

const PHOTO_LABELS: Record<string, string> = {
  BODY_FRONT: "Cuerpo de frente",
  BODY_SIDE: "Cuerpo de lado",
  FACE_FRONT: "Cara de frente",
  FACE_PROFILE: "Cara de perfil",
};

const FACE_LABELS: Record<string, string> = {
  ovalada: "Ovalada",
  redonda: "Redonda",
  cuadrada: "Cuadrada",
  rectangular: "Rectangular",
  diamante: "Diamante",
  corazon: "Corazón",
  triangular: "Triangular",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** ¿Ese bloque de la propuesta ya está tal cual en el perfil? */
function inProfile(block: ProfileBlock, p: ProfileProposal, s: StyleProfile | null): boolean {
  if (!s) return false;
  switch (block) {
    case "colores":
      return (
        same(
          p.palette.map((c) => c.hex),
          s.palette.map((c) => c.hex),
        ) &&
        same(
          p.avoid.map((c) => c.hex),
          s.avoid.map((c) => c.hex),
        ) &&
        p.subtone === s.subtone &&
        p.contrast === s.contrast
      );
    case "estilo":
      return p.targetStyle === s.targetStyle;
    case "prioridades":
      return same(p.priorities, s.priorities);
    case "reglas":
      return same(
        p.rules.map((r) => r.texto),
        s.rules.map((r) => r.texto),
      );
    case "proporciones":
      return same(p.proportions.observaciones, s.proportions?.observaciones ?? []);
    case "cara":
      return p.faceShape === s.faceShape;
  }
}

/**
 * Perfil con IA (2.8/2.9): generar a partir de las fotos y aceptar la propuesta por bloques.
 * Nunca pisa lo editado a mano: cada bloque se acepta con un toque.
 */
export function AiProfilePanel({ profile }: { profile: StyleProfile | null }) {
  const draft = useProfileDraft();
  const generate = useGenerateProfile();
  const accept = useAcceptBlocks();
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(true);
  const d = draft.data;
  const busy = d?.status === "PENDING" || d?.status === "PROCESSING" || generate.isPending;
  const p = d?.status === "READY" ? d.proposal : null;
  const pending = p ? ALL_BLOCKS.filter((b) => !inProfile(b, p, profile)) : [];

  const start = () => {
    setConfirm(false);
    generate.mutate();
  };
  const genError =
    generate.error instanceof ApiError
      ? generate.error.message
      : generate.error
        ? "No se pudo pedir el perfil."
        : null;

  return (
    <section className="mt-5 rounded-2xl bg-carbon p-4 text-hueso">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-medium">Perfil con IA</p>
          <p className="mt-0.5 text-xs opacity-70">
            Mira tus fotos y tu cuestionario y propone paleta, estilo, prioridades y reglas. Tú
            decides qué aceptar.
          </p>
        </div>
      </div>

      {busy ? (
        <p className="mt-3 animate-pulse text-sm">Mirando tus fotos… tarda menos de un minuto.</p>
      ) : confirm ? (
        <div className="mt-3 text-sm">
          <p>
            Ya editaste tu perfil. La nueva propuesta llega aparte y no cambia nada hasta que
            aceptes un bloque. ¿Generar?
          </p>
          <div className="mt-2 flex gap-2">
            <button
              onClick={start}
              className="rounded-full bg-hueso px-4 py-2 font-medium text-carbon"
            >
              Sí, generar
            </button>
            <button onClick={() => setConfirm(false)} className="px-3 py-2 underline opacity-70">
              No
            </button>
          </div>
        </div>
      ) : (
        <button
          onClick={() => (profile?.editedByUser ? setConfirm(true) : start())}
          className="mt-3 rounded-full bg-hueso px-4 py-2 text-sm font-medium text-carbon"
        >
          {d ? "Regenerar con IA" : "Generar con IA"}
        </button>
      )}
      {genError && (
        <p className="mt-2 text-sm text-camel">
          {genError}{" "}
          {generate.error instanceof ApiError && generate.error.code === "photos_missing" && (
            <Link to="/me/photos" className="underline">
              Ir a mis fotos
            </Link>
          )}
        </p>
      )}
      {d?.status === "ERROR" && !busy && <p className="mt-2 text-sm text-camel">{d.error}</p>}

      {p && !busy && (
        <div className="mt-4 rounded-xl bg-hueso p-3 text-carbon">
          <button
            onClick={() => setOpen(!open)}
            className="flex w-full items-baseline justify-between text-left"
          >
            <span className="text-sm font-medium">
              {pending.length === 0
                ? "Tu perfil tiene todo lo de la última propuesta ✓"
                : `Propuesta de la IA: ${pending.length} ${pending.length === 1 ? "bloque" : "bloques"} por revisar`}
            </span>
            <span className="text-xs opacity-60">{open ? "Ocultar" : "Ver"}</span>
          </button>

          {open && (
            <>
              {p.photoQuality.some((q) => !q.ok) && (
                <ul className="mt-3 space-y-1 rounded-lg bg-terracota/10 p-2 text-xs">
                  {p.photoQuality
                    .filter((q) => !q.ok)
                    .map((q) => (
                      <li key={q.tipo}>
                        <strong>{PHOTO_LABELS[q.tipo] ?? q.tipo}:</strong> {q.problema}
                      </li>
                    ))}
                  <li>
                    <Link to="/me/photos" className="underline">
                      Repetir fotos
                    </Link>{" "}
                    y regenerar mejora el resultado.
                  </li>
                </ul>
              )}

              {pending.length > 1 && (
                <button
                  disabled={accept.isPending}
                  onClick={() => accept.mutate(pending)}
                  className="mt-3 w-full rounded-full bg-carbon py-2.5 text-sm font-medium text-hueso disabled:opacity-50"
                >
                  Aceptar todo
                </button>
              )}

              <Block
                title="Colores"
                block="colores"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <p className="text-xs opacity-70">
                  Subtono {SUBTONE_LABELS[p.subtone!]?.toLowerCase() ?? "—"} · contraste{" "}
                  {CONTRAST_LABELS[p.contrast!]?.toLowerCase() ?? "—"} · confianza{" "}
                  {Math.round(p.colorConfidence * 100)} %
                </p>
                <Swatches items={p.palette} />
                {p.avoid.length > 0 && (
                  <>
                    <p className="mt-2 text-xs font-medium">Evitar cerca de la cara</p>
                    <Swatches items={p.avoid} crossed />
                  </>
                )}
                {p.lightNote && <p className="mt-2 text-xs opacity-60">{p.lightNote}</p>}
              </Block>

              <Block
                title="Estilo objetivo"
                block="estilo"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <p className="text-sm">{p.targetStyle}</p>
              </Block>

              <Block
                title="Prioridades"
                block="prioridades"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <ol className="list-decimal space-y-1 pl-5 text-sm">
                  {p.priorities.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ol>
              </Block>

              <Block
                title="Reglas"
                block="reglas"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {p.rules.map((r) => (
                    <li key={r.id}>{r.texto}</li>
                  ))}
                </ul>
              </Block>

              <Block
                title="Proporciones"
                block="proporciones"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <ul className="space-y-1.5 text-sm">
                  {p.proportions.observaciones.map((o) => (
                    <li key={o} className="opacity-80">
                      {o}
                    </li>
                  ))}
                  {p.proportions.recomendaciones.map((r) => (
                    <li key={r.aspecto + r.recomendacion}>
                      <strong className="capitalize">{r.aspecto}:</strong> {r.recomendacion}{" "}
                      <span className="opacity-60">({r.por_que})</span>
                    </li>
                  ))}
                </ul>
              </Block>

              <Block
                title="Cara"
                block="cara"
                p={p}
                profile={profile}
                onAccept={(b) => accept.mutate([b])}
                busy={accept.isPending}
              >
                <p className="text-sm">
                  {FACE_LABELS[p.faceShape] ?? p.faceShape}{" "}
                  <span className="text-xs opacity-60">
                    (confianza {Math.round(p.faceConfidence * 100)} %)
                  </span>
                </p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  {p.faceImplications.map((x) => (
                    <li key={x}>{x}</li>
                  ))}
                </ul>
              </Block>

              {p.nextStep && (
                <p className="mt-4 text-sm">
                  <strong>Siguiente paso:</strong> {p.nextStep}
                </p>
              )}
              {accept.isError && (
                <p className="mt-2 text-sm text-terracota">No se pudo aceptar. Intenta de nuevo.</p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Block(props: {
  title: string;
  block: ProfileBlock;
  p: ProfileProposal;
  profile: StyleProfile | null;
  onAccept: (b: ProfileBlock) => void;
  busy: boolean;
  children: ReactNode;
}) {
  const done = inProfile(props.block, props.p, props.profile);
  return (
    <div className="mt-3 border-t border-arena pt-3">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{props.title}</p>
        {done ? (
          <span className="text-xs opacity-60">En tu perfil ✓</span>
        ) : (
          <button
            disabled={props.busy}
            onClick={() => props.onAccept(props.block)}
            className="rounded-full bg-arena px-3 py-1 text-xs font-medium disabled:opacity-50"
          >
            Aceptar
          </button>
        )}
      </div>
      {props.children}
    </div>
  );
}

function Swatches({
  items,
  crossed,
}: {
  items: { nombre: string; hex: string }[];
  crossed?: boolean;
}) {
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {items.map((c) => (
        <li key={c.hex + c.nombre} className="flex w-14 flex-col items-center text-center">
          <span
            className={`relative h-9 w-9 rounded-full border border-black/10 ${crossed ? "overflow-hidden" : ""}`}
            style={{ background: c.hex }}
          >
            {crossed && (
              <span className="absolute top-1/2 left-0 h-0.5 w-full -rotate-45 bg-terracota" />
            )}
          </span>
          <span className="mt-1 text-[10px] leading-tight">{c.nombre}</span>
        </li>
      ))}
    </ul>
  );
}
