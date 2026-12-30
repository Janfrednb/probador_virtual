import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { ApiError } from "../../lib/api.ts";
import { CameraCapture } from "../photos/CameraCapture.tsx";
import { useAnalyzeHair, useHairChecks } from "./hair.ts";

type Slot = "FACE_FRONT" | "FACE_PROFILE";

/** Fase 7 · Pelo y barba: fotos de cara (frente y perfil), qué buscas y el historial. */
export function HairPage() {
  const navigate = useNavigate();
  const analyze = useAnalyzeHair();
  const history = useHairChecks();
  const [camera, setCamera] = useState<Slot | null>(null);
  const [front, setFront] = useState<File | null>(null);
  const [profile, setProfile] = useState<File | null>(null);
  const [goal, setGoal] = useState("");

  if (camera)
    return (
      <CameraCapture
        type={camera}
        onCapture={(f) => {
          if (camera === "FACE_FRONT") setFront(f);
          else setProfile(f);
          setCamera(null);
        }}
        onCancel={() => setCamera(null)}
      />
    );

  const error =
    analyze.error instanceof ApiError
      ? analyze.error.message
      : analyze.error
        ? "No se pudo analizar. Intenta de nuevo."
        : null;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-32">
      <Link to="/closet" className="text-sm opacity-60">
        ← Mi clóset
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Pelo y barba</h1>
      <p className="mt-1 text-sm opacity-60">
        Con una foto de tu cara de frente (y otra de perfil, si quieres), la IA te propone 2 cortes
        con instrucciones exactas para el barbero, barba si aplica y cómo peinarte cada día.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <PhotoSlot
          label="De frente"
          file={front}
          disabled={analyze.isPending}
          onCamera={() => setCamera("FACE_FRONT")}
          onPick={setFront}
        />
        <PhotoSlot
          label="De perfil (opcional)"
          file={profile}
          disabled={analyze.isPending}
          onCamera={() => setCamera("FACE_PROFILE")}
          onPick={setProfile}
        />
      </div>

      <label className="mt-5 block text-sm font-medium">
        ¿Qué buscas? <span className="font-normal opacity-60">(opcional)</span>
        <input
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          maxLength={300}
          placeholder="Algo fácil de peinar, dejarme crecer el pelo…"
          className="mt-1.5 w-full rounded-xl bg-arena px-4 py-2.5 font-normal focus:ring-2 focus:ring-camel focus:outline-none"
        />
      </label>

      {error && (
        <p role="alert" className="mt-4 text-sm text-terracota">
          {error}
        </p>
      )}

      {(history.data ?? []).length > 0 && (
        <>
          <h2 className="mt-8 text-sm font-medium">Tu historial</h2>
          <p className="text-xs opacity-60">
            Cada análisis nuevo se compara con el anterior (antes y después).
          </p>
          <ul className="mt-2 space-y-2">
            {history.data!.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/hair/${c.id}`}
                  className="flex items-center gap-3 rounded-xl bg-arena p-2"
                >
                  <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-hueso">
                    {c.frontUrl && (
                      <img
                        crossOrigin="anonymous"
                        src={c.frontUrl}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    )}
                  </div>
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="block truncate">{c.cut}</span>
                    <span className="block text-xs opacity-50">
                      {new Date(c.createdAt).toLocaleDateString("es-CO", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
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
          disabled={!front || analyze.isPending}
          onClick={() =>
            front &&
            analyze.mutate(
              { front, profile, goal },
              { onSuccess: (c) => navigate(`/hair/${c.id}`) },
            )
          }
          className="w-full rounded-full bg-carbon py-3.5 font-medium text-hueso shadow-lg disabled:opacity-40"
        >
          {analyze.isPending ? (
            <span className="animate-pulse">Mirando tu pelo… unos 30 s</span>
          ) : (
            "Analizar"
          )}
        </button>
      </div>
    </main>
  );
}

function PhotoSlot(props: {
  label: string;
  file: File | null;
  disabled: boolean;
  onCamera: () => void;
  onPick: (f: File | null) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const preview = useMemo(
    () => (props.file ? URL.createObjectURL(props.file) : null),
    [props.file],
  );
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium">{props.label}</p>
      {preview ? (
        <div className="relative aspect-[3/4] overflow-hidden rounded-2xl bg-arena">
          <img src={preview} alt={props.label} className="h-full w-full object-cover" />
          {!props.disabled && (
            <button
              onClick={() => props.onPick(null)}
              className="absolute top-1.5 right-1.5 rounded-full bg-carbon/70 px-2.5 py-0.5 text-xs text-hueso"
            >
              Cambiar
            </button>
          )}
        </div>
      ) : (
        <div className="grid aspect-[3/4] grid-rows-2 gap-1.5">
          <button onClick={props.onCamera} className="rounded-2xl bg-carbon text-sm text-hueso">
            Tomar foto
          </button>
          <button onClick={() => ref.current?.click()} className="rounded-2xl bg-arena text-sm">
            Galería
          </button>
          <input
            ref={ref}
            type="file"
            accept="image/*"
            aria-label={`${props.label}: elegir de la galería`}
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) props.onPick(f);
              e.target.value = "";
            }}
          />
        </div>
      )}
    </div>
  );
}
