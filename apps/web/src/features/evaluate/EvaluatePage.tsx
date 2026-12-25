import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { OCCASIONS, OCCASION_LABELS, normalizeCode, type Occasion } from "@pv/shared";
import { ApiError } from "../../lib/api.ts";
import { CameraCapture } from "../photos/CameraCapture.tsx";
import type { PhotoGuide } from "../photos/bodyPhotos.ts";
import { VERDICT_STYLE, VERDICT_TEXT, useEvaluate, useEvaluations } from "./evaluations.ts";

const OUTFIT_GUIDE: PhotoGuide = {
  title: "Tu pinta",
  short: "De pies a cabeza, con la ropa que vas a evaluar",
  timerSec: 10,
  tips: [
    "Apoya el celular a la altura del pecho, a 2-3 m, o pídele a alguien que la tome",
    "Que se vea todo: de la cabeza a los zapatos",
    "Luz de día; frente a un espejo también sirve",
    "Postura natural, brazos sueltos",
  ],
};

/** Evaluar una pinta con foto (2.10): foto, ocasión y prendas opcionales. */
export function EvaluatePage() {
  const navigate = useNavigate();
  const evaluate = useEvaluate();
  const history = useEvaluations();
  const [camera, setCamera] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [occasion, setOccasion] = useState<Occasion | null>(null);
  const [codesText, setCodesText] = useState("");
  const galleryRef = useRef<HTMLInputElement>(null);
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const codes = codesText
    .split(/[\s,;+]+/)
    .map((c) => normalizeCode(c))
    .filter((c): c is string => !!c);

  if (camera)
    return (
      <CameraCapture
        type="BODY_FRONT"
        guide={OUTFIT_GUIDE}
        onCapture={(f) => {
          setFile(f);
          setCamera(false);
        }}
        onCancel={() => setCamera(false)}
      />
    );

  const error =
    evaluate.error instanceof ApiError
      ? evaluate.error.message
      : evaluate.error
        ? "No se pudo evaluar. Intenta de nuevo."
        : null;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">¿Cómo me queda?</h1>
      <p className="mt-1 text-sm opacity-60">
        Tómate una foto de cuerpo entero con la pinta puesta. La IA te dice si funciona y qué
        ajustar, con las prendas de tu clóset.
      </p>

      {preview ? (
        <div className="relative mt-5 overflow-hidden rounded-2xl bg-arena">
          <img src={preview} alt="Tu pinta" className="max-h-[60vh] w-full object-contain" />
          {!evaluate.isPending && (
            <button
              onClick={() => setFile(null)}
              className="absolute top-2 right-2 rounded-full bg-carbon/70 px-3 py-1 text-xs text-hueso"
            >
              Cambiar foto
            </button>
          )}
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-2 gap-2">
          <button
            onClick={() => setCamera(true)}
            className="rounded-2xl bg-carbon py-6 text-sm font-medium text-hueso"
          >
            Tomar foto
          </button>
          <button
            onClick={() => galleryRef.current?.click()}
            className="rounded-2xl bg-arena py-6 text-sm font-medium"
          >
            Elegir de la galería
          </button>
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) setFile(f);
              e.target.value = "";
            }}
          />
        </div>
      )}

      <p className="mt-5 text-sm font-medium">
        Ocasión <span className="font-normal opacity-60">(opcional)</span>
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {OCCASIONS.map((o) => (
          <button
            key={o}
            onClick={() => setOccasion(occasion === o ? null : o)}
            className={`rounded-full px-3.5 py-2 text-sm ${occasion === o ? "bg-carbon text-hueso" : "bg-arena"}`}
          >
            {OCCASION_LABELS[o]}
          </button>
        ))}
      </div>

      <label className="mt-5 block text-sm font-medium">
        Prendas que llevas <span className="font-normal opacity-60">(opcional)</span>
        <input
          value={codesText}
          onChange={(e) => setCodesText(e.target.value)}
          autoCapitalize="characters"
          placeholder="C14 P4 Z2"
          className="mt-1.5 w-full rounded-xl bg-arena px-4 py-2.5 font-normal focus:ring-2 focus:ring-camel focus:outline-none"
        />
        <span className="mt-1 block text-xs font-normal opacity-60">
          Ayuda a que reconozca tus prendas; si no, las busca sola en tu clóset.
        </span>
      </label>

      {error && <p className="mt-4 text-sm text-terracota">{error}</p>}

      {(history.data ?? []).length > 0 && (
        <>
          <h2 className="mt-8 text-sm font-medium">Evaluaciones anteriores</h2>
          <ul className="mt-2 space-y-2">
            {history.data!.map((e) => (
              <li key={e.id}>
                <Link
                  to={`/evaluate/${e.id}`}
                  className="flex items-center gap-3 rounded-xl bg-arena p-2"
                >
                  <div className="h-16 w-12 shrink-0 overflow-hidden rounded-lg bg-hueso">
                    {e.photoUrl && (
                      <img
                        crossOrigin="anonymous"
                        src={e.photoUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <span className="min-w-0 flex-1 text-sm">
                    {e.verdict && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] ${VERDICT_STYLE[e.verdict]}`}
                      >
                        {VERDICT_TEXT[e.verdict]}
                      </span>
                    )}
                    <span className="mt-1 block truncate">{e.titular}</span>
                    <span className="block text-xs opacity-50">
                      {new Date(e.createdAt).toLocaleDateString("es-CO", {
                        day: "numeric",
                        month: "short",
                      })}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="fixed inset-x-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] mx-auto max-w-md">
        <button
          disabled={!file || evaluate.isPending}
          onClick={() =>
            file &&
            evaluate.mutate(
              { file, occasion, codes },
              { onSuccess: (e) => navigate(`/evaluate/${e.id}`) },
            )
          }
          className="w-full rounded-full bg-carbon py-3.5 font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {evaluate.isPending ? (
            <span className="animate-pulse">Mirando tu pinta… unos 20 s</span>
          ) : (
            "Evaluar mi pinta"
          )}
        </button>
      </div>
    </main>
  );
}
