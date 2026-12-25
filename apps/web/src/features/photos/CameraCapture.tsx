import { useCallback, useEffect, useRef, useState } from "react";
import type { BodyPhotoType } from "@pv/shared";
import { PHOTO_GUIDE, type PhotoGuide } from "./bodyPhotos.ts";
import { Silhouette } from "./Silhouette.tsx";

type Facing = "user" | "environment";
const TIMERS = [0, 3, 10] as const;
const FACING_KEY = "pv.camera.facing";
/** Zoom digital (recortando la imagen) cuando la cámara no ofrece zoom propio. */
const DIGITAL_MAX = 3;
const PRESETS = [1, 2, 3, 5];

interface ZoomRange {
  min: number;
  max: number;
  /** true: lo hace la cámara (sin perder calidad); false: zoom digital. */
  hardware: boolean;
}
type ZoomCaps = MediaTrackCapabilities & { zoom?: { min: number; max: number } };

const clamp = (z: number, r: ZoomRange) => Math.min(r.max, Math.max(r.min, z));
const fmt = (z: number) => `${Number(z.toFixed(1))}×`;

function savedFacing(): Facing {
  try {
    return localStorage.getItem(FACING_KEY) === "environment" ? "environment" : "user";
  } catch {
    return "user";
  }
}

/**
 * Cámara a pantalla completa con la silueta encima, consejos de luz y temporizador.
 * Si el navegador no da acceso a la cámara, ofrece elegir una foto de la galería.
 * Devuelve la foto con onCapture; la compresión y la subida las hace quien la llama.
 */
export function CameraCapture(props: {
  type: BodyPhotoType;
  /** Consejos propios (p. ej. foto de una pinta); por defecto, los del tipo de foto. */
  guide?: PhotoGuide;
  onCapture: (file: File) => void;
  onCancel: () => void;
}) {
  const guide = props.guide ?? PHOTO_GUIDE[props.type];
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [facing, setFacing] = useState<Facing>(savedFacing);
  const trackRef = useRef<MediaStreamTrack>(undefined);
  const [range, setRange] = useState<ZoomRange>({ min: 1, max: DIGITAL_MAX, hardware: false });
  const [zoom, setZoom] = useState(1);
  const pinch = useRef<{ dist: number; zoom: number }>(undefined);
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
        const track = s.getVideoTracks()[0];
        trackRef.current = track;
        const caps = track?.getCapabilities?.() as ZoomCaps | undefined;
        const r: ZoomRange = caps?.zoom
          ? { min: caps.zoom.min, max: Math.min(caps.zoom.max, 10), hardware: true }
          : { min: 1, max: DIGITAL_MAX, hardware: false };
        setRange(r);
        setZoom(clamp(1, r));
        if (r.hardware)
          void track!
            .applyConstraints({ advanced: [{ zoom: clamp(1, r) } as MediaTrackConstraintSet] })
            .catch(() => undefined);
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
      trackRef.current = undefined;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [facing, shot, unsupported]);
  const ready = readyFor === facing;
  const shownError = unsupported ? "Este navegador no permite usar la cámara aquí." : error;

  useEffect(() => () => shot && URL.revokeObjectURL(shot.url), [shot]);

  useEffect(() => {
    try {
      localStorage.setItem(FACING_KEY, facing);
    } catch {
      // sin almacenamiento: no pasa nada, la próxima vez abre la frontal
    }
  }, [facing]);

  const applyZoom = useCallback(
    (z: number) => {
      const next = clamp(z, range);
      setZoom(next);
      if (range.hardware)
        void trackRef.current
          ?.applyConstraints({ advanced: [{ zoom: next } as MediaTrackConstraintSet] })
          .catch(() => undefined);
    },
    [range],
  );

  // Pellizcar para hacer zoom, como en la cámara del teléfono.
  const dist = (t: React.TouchList) =>
    Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) pinch.current = { dist: dist(e.touches), zoom };
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinch.current)
      applyZoom((pinch.current.zoom * dist(e.touches)) / pinch.current.dist);
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) pinch.current = undefined;
  };

  const snap = useCallback(() => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    // Con zoom digital se guarda el recorte central; con zoom de la cámara, el cuadro entero.
    const z = range.hardware ? 1 : zoom;
    const w = Math.round(v.videoWidth / z);
    const h = Math.round(v.videoHeight / z);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    // La vista previa de la cámara frontal va en espejo (es lo natural), pero la foto se guarda
    // sin espejo: el análisis de pelo y barba (F7) necesita el lado real (raya, remolinos).
    c.getContext("2d")!.drawImage(
      v,
      (v.videoWidth - w) / 2,
      (v.videoHeight - h) / 2,
      w,
      h,
      0,
      0,
      w,
      h,
    );
    c.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `${props.type.toLowerCase()}.jpg`, { type: "image/jpeg" });
        setShot({ file, url: URL.createObjectURL(file) });
      },
      "image/jpeg",
      0.92,
    );
  }, [props.type, range.hardware, zoom]);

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

  const presets = [
    ...(range.min < 1 ? [range.min] : []),
    ...PRESETS.filter((p) => p >= range.min && p <= range.max),
  ];
  // El botón activo es el mayor preajuste que no pasa del zoom actual, y muestra el valor exacto.
  const active = presets.filter((p) => p <= zoom + 0.05).at(-1) ?? presets[0];
  const digitalScale = range.hardware ? 1 : zoom;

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
    <Screen onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}>
      <video
        ref={videoRef}
        playsInline
        muted
        style={{
          transform: `scale(${facing === "user" ? -digitalScale : digitalScale}, ${digitalScale})`,
        }}
        className="absolute inset-0 h-full w-full object-cover"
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

      {ready && presets.length > 1 && countdown === undefined && (
        <div className="absolute inset-x-0 bottom-[calc(8.5rem+env(safe-area-inset-bottom))] flex justify-center">
          <div className="flex gap-1 rounded-full bg-black/45 p-1">
            {presets.map((p) => (
              <button
                key={p}
                onClick={() => applyZoom(p)}
                aria-label={`Zoom ${fmt(p)}`}
                className={`grid h-9 min-w-9 place-items-center rounded-full px-1.5 text-xs font-semibold ${
                  p === active ? "bg-white/90 text-carbon" : "text-white"
                }`}
              >
                {p === active ? fmt(zoom) : fmt(p).replace("×", "")}
              </button>
            ))}
          </div>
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

function Screen({
  children,
  ...touch
}: { children: React.ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  // touch-none: el pellizco hace zoom en la cámara, no en la página.
  return (
    <div {...touch} className="fixed inset-0 z-50 touch-none overflow-hidden bg-black select-none">
      {children}
    </div>
  );
}

function Bar({ children }: { children: React.ReactNode }) {
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/70 to-transparent p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
      {children}
    </div>
  );
}
