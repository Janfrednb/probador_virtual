import { useCallback, useEffect, useRef, useState } from "react";
import type { BodyPhotoType } from "@pv/shared";
import { PHOTO_GUIDE } from "./bodyPhotos.ts";
import { Silhouette } from "./Silhouette.tsx";

type Facing = "user" | "environment";
const TIMERS = [0, 3, 10] as const;

/**
 * Cámara a pantalla completa con la silueta encima, consejos de luz y temporizador.
 * Si el navegador no da acceso a la cámara, ofrece elegir una foto de la galería.
 * Devuelve la foto con onCapture; la compresión y la subida las hace quien la llama.
 */
export function CameraCapture(props: {
  type: BodyPhotoType;
  onCapture: (file: File) => void;
  onCancel: () => void;
}) {
  const guide = PHOTO_GUIDE[props.type];
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<Facing>("user");
  const [error, setError] = useState<string>();
  /** Cámara (frontal o trasera) que ya está mostrando imagen. */
  const [readyFor, setReadyFor] = useState<Facing>();
  const unsupported = !navigator.mediaDevices?.getUserMedia;
  const [timer, setTimer] = useState<number>(guide.timerSec);
  const [countdown, setCountdown] = useState<number>();
  const [showTips, setShowTips] = useState(true);
  const [shot, setShot] = useState<{ file: File; url: string }>();

  // Abre la cámara (y la cierra al salir o al cambiar de cámara).
  useEffect(() => {
    if (shot) return;
    let stream: MediaStream | undefined;
    let cancelled = false;
    if (unsupported) return;
    navigator.mediaDevices
      .getUserMedia({
        video: { facingMode: facing, width: { ideal: 1440 }, height: { ideal: 1920 } },
        audio: false,
      })
      .then((s) => {
        if (cancelled) return s.getTracks().forEach((t) => t.stop());
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          void v.play().then(() => setReadyFor(facing));
        }
        setError(undefined);
      })
      .catch((e: unknown) => {
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError"
            ? "No diste permiso para usar la cámara. Puedes activarlo en el navegador o elegir una foto."
            : "No se pudo abrir la cámara.",
        );
      });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, shot, unsupported]);
  const ready = readyFor === facing;
  const shownError = unsupported ? "Este navegador no permite usar la cámara aquí." : error;

  useEffect(() => () => shot && URL.revokeObjectURL(shot.url), [shot]);

  const snap = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    // La vista previa de la cámara frontal va en espejo (es lo natural), pero la foto se guarda
    // sin espejo: el análisis de pelo y barba (F7) necesita el lado real (raya, remolinos).
    c.getContext("2d")!.drawImage(v, 0, 0);
    c.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `${props.type.toLowerCase()}.jpg`, { type: "image/jpeg" });
        setShot({ file, url: URL.createObjectURL(file) });
      },
      "image/jpeg",
      0.92,
    );
  }, [props.type]);

  // Cuenta regresiva del temporizador: al llegar a 1, el siguiente segundo toma la foto.
  useEffect(() => {
    if (countdown === undefined) return;
    const t = setTimeout(() => {
      if (countdown <= 1) {
        setCountdown(undefined);
        snap();
      } else setCountdown(countdown - 1);
    }, 1000);
    return () => clearTimeout(t);
  }, [countdown, snap]);

  const shoot = () => (timer > 0 ? setCountdown(timer) : snap());

  if (shot) {
    return (
      <Screen>
        <img src={shot.url} alt="" className="absolute inset-0 h-full w-full object-contain" />
        <Bar>
          <button
            onClick={() => setShot(undefined)}
            className="flex-1 rounded-full bg-white/15 py-3.5 text-sm text-white"
          >
            Repetir
          </button>
          <button
            onClick={() => props.onCapture(shot.file)}
            className="flex-1 rounded-full bg-hueso py-3.5 text-sm font-medium text-carbon"
          >
            Usar esta
          </button>
        </Bar>
      </Screen>
    );
  }

  return (
    <Screen>
      <video
        ref={videoRef}
        playsInline
        muted
        className={`absolute inset-0 h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`}
      />
      <Silhouette
        type={props.type}
        className="pointer-events-none absolute inset-x-0 top-[8%] bottom-[18%] m-auto h-[74%] w-full"
      />

      <div className="absolute inset-x-0 top-0 flex items-start justify-between p-4 pt-[calc(1rem+env(safe-area-inset-top))]">
        <button
          onClick={props.onCancel}
          className="rounded-full bg-black/45 px-3 py-1.5 text-sm text-white"
        >
          ✕ Cerrar
        </button>
        <div className="text-right text-white drop-shadow">
          <p className="text-sm font-semibold">{guide.title}</p>
          <button onClick={() => setShowTips((v) => !v)} className="text-xs underline opacity-80">
            {showTips ? "Ocultar consejos" : "Ver consejos"}
          </button>
        </div>
      </div>

      {showTips && (
        <ul className="absolute inset-x-4 top-[calc(4.5rem+env(safe-area-inset-top))] space-y-1 rounded-2xl bg-black/55 p-3 text-xs text-white">
          {guide.tips.map((t) => (
            <li key={t}>• {t}</li>
          ))}
        </ul>
      )}

      {countdown !== undefined && (
        <div className="absolute inset-0 grid place-items-center">
          <span className="text-8xl font-semibold text-white drop-shadow-lg">{countdown}</span>
        </div>
      )}

      {shownError && (
        <div className="absolute inset-x-6 top-1/3 rounded-2xl bg-hueso p-4 text-center text-sm text-carbon">
          <p>{shownError}</p>
          <button
            onClick={() => fileRef.current?.click()}
            className="mt-3 rounded-full bg-carbon px-4 py-2 text-hueso"
          >
            Elegir una foto
          </button>
        </div>
      )}

      <Bar>
        <div className="flex w-20 flex-col gap-1">
          {TIMERS.map((t) => (
            <button
              key={t}
              onClick={() => setTimer(t)}
              disabled={countdown !== undefined}
              className={`rounded-full py-0.5 text-xs ${timer === t ? "bg-white text-carbon" : "text-white/80"}`}
            >
              {t === 0 ? "Sin temporizador" : `${t} s`}
            </button>
          ))}
        </div>
        <button
          onClick={countdown !== undefined ? () => setCountdown(undefined) : shoot}
          disabled={!ready}
          aria-label={countdown !== undefined ? "Cancelar" : "Tomar foto"}
          className="mx-auto grid h-18 w-18 place-items-center rounded-full border-4 border-white disabled:opacity-40"
        >
          <span
            className={`block rounded-full ${countdown !== undefined ? "h-6 w-6 rounded-sm bg-terracota" : "h-14 w-14 bg-white"}`}
          />
        </button>
        <div className="flex w-20 flex-col items-end gap-2">
          <button
            onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
            className="text-xs text-white underline"
            disabled={countdown !== undefined}
          >
            Girar cámara
          </button>
          <button onClick={() => fileRef.current?.click()} className="text-xs text-white underline">
            Galería
          </button>
        </div>
      </Bar>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) setShot({ file: f, url: URL.createObjectURL(f) });
          e.target.value = "";
        }}
      />
    </Screen>
  );
}

function Screen({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 z-50 overflow-hidden bg-black">{children}</div>;
}

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/70 to-transparent p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      {children}
    </div>
  );
}
