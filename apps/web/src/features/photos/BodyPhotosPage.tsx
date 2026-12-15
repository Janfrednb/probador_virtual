import { useState } from "react";
import { Link } from "react-router";
import { BODY_PHOTO_TYPES, type BodyPhotoType } from "@pv/shared";
import { CameraCapture } from "./CameraCapture.tsx";
import {
  PHOTO_GUIDE,
  useBodyPhotos,
  useDeleteBodyPhoto,
  useSaveBodyPhoto,
  type BodyPhoto,
} from "./bodyPhotos.ts";
import { Silhouette } from "./Silhouette.tsx";

/** Mis fotos (1.8): las 4 fotos de cuerpo y cara, cada una se toma, reemplaza o borra. */
export function BodyPhotosPage() {
  const photos = useBodyPhotos();
  const [capturing, setCapturing] = useState<BodyPhotoType>();
  const save = useSaveBodyPhoto();
  const byType = new Map(photos.data?.map((p) => [p.type, p]));
  const done = byType.size;

  return (
    <main className="mx-auto max-w-md px-5 pt-6 pb-16">
      <Link to="/me" className="text-sm opacity-60">
        ← Mis datos
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">Mis fotos</h1>
      <p className="mt-1 text-sm opacity-60">
        Con estas fotos se arma tu perfil de estilo (proporciones, colores que te favorecen) y, más
        adelante, el probador. Son privadas: solo tú las ves.
      </p>
      {photos.data && (
        <p className="mt-3 text-sm">
          <span className="font-semibold">{done} de 4</span>{" "}
          {done === 4 ? "· ¡completas!" : "listas"}
        </p>
      )}

      {save.isError && (
        <p className="mt-3 rounded-xl bg-terracota/10 p-3 text-sm text-terracota">
          No se pudo guardar la foto: {save.error.message}
        </p>
      )}

      {photos.isPending ? (
        <p className="mt-6 text-sm opacity-60">Cargando…</p>
      ) : photos.isError ? (
        <p className="mt-6 text-sm text-terracota">No se pudieron cargar tus fotos.</p>
      ) : (
        <ul className="mt-4 grid grid-cols-2 gap-3">
          {BODY_PHOTO_TYPES.map((t) => (
            <PhotoCard
              key={t}
              type={t}
              photo={byType.get(t)}
              saving={save.isPending && save.variables?.type === t}
              onTake={() => setCapturing(t)}
            />
          ))}
        </ul>
      )}

      {capturing && (
        <CameraCapture
          type={capturing}
          onCancel={() => setCapturing(undefined)}
          onCapture={(file) => {
            save.mutate({ type: capturing, file });
            setCapturing(undefined);
          }}
        />
      )}
    </main>
  );
}

function PhotoCard(props: {
  type: BodyPhotoType;
  photo?: BodyPhoto;
  saving: boolean;
  onTake: () => void;
}) {
  const guide = PHOTO_GUIDE[props.type];
  const del = useDeleteBodyPhoto();
  const [confirming, setConfirming] = useState(false);
  const { photo } = props;

  return (
    <li className="overflow-hidden rounded-2xl bg-arena">
      <button
        onClick={props.onTake}
        disabled={props.saving}
        className="relative block aspect-[3/4] w-full bg-carbon/80"
      >
        {photo?.url ? (
          <img src={photo.url} alt={guide.title} className="h-full w-full object-cover" />
        ) : (
          <Silhouette type={props.type} className="h-full w-full p-3" />
        )}
        {props.saving && (
          <span className="absolute inset-0 grid place-items-center bg-black/50 text-sm text-white">
            Guardando…
          </span>
        )}
        {!photo && !props.saving && (
          <span className="absolute inset-x-0 bottom-2 text-center text-xs font-medium text-white">
            Tomar foto
          </span>
        )}
      </button>
      <div className="px-3 py-2">
        <p className="text-sm font-medium">{guide.title}</p>
        <p className="text-[11px] leading-tight opacity-60">{guide.short}</p>
        {photo && !confirming && (
          <div className="mt-2 flex justify-between text-xs">
            <button onClick={props.onTake} disabled={props.saving} className="underline">
              Reemplazar
            </button>
            <button onClick={() => setConfirming(true)} className="text-terracota underline">
              Borrar
            </button>
          </div>
        )}
        {photo && confirming && (
          <div className="mt-2 flex items-center justify-between text-xs">
            <span>¿Borrar?</span>
            <span className="flex gap-3">
              <button onClick={() => setConfirming(false)} className="underline">
                No
              </button>
              <button
                onClick={() => del.mutate(photo.id, { onSettled: () => setConfirming(false) })}
                disabled={del.isPending}
                className="font-semibold text-terracota underline"
              >
                {del.isPending ? "…" : "Sí, borrar"}
              </button>
            </span>
          </div>
        )}
      </div>
    </li>
  );
}
