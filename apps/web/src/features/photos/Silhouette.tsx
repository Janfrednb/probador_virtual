import type { BodyPhotoType } from "@pv/shared";

/**
 * Silueta guía sobre la cámara. El grupo lleva la opacidad (no cada figura) para que
 * las partes que se superponen no se vean más oscuras. viewBox 100×160 (vertical).
 */
export function Silhouette({ type, className = "" }: { type: BodyPhotoType; className?: string }) {
  return (
    <svg
      viewBox="0 0 100 160"
      preserveAspectRatio="xMidYMid meet"
      className={className}
      aria-hidden
    >
      <g fill="white" opacity="0.28">
        {SHAPES[type]}
      </g>
      <g stroke="white" strokeWidth="0.5" strokeDasharray="2 2" opacity="0.8" fill="none">
        {GUIDES[type]}
      </g>
    </svg>
  );
}

const SHAPES: Record<BodyPhotoType, React.ReactNode> = {
  BODY_FRONT: (
    <>
      <ellipse cx="50" cy="17" rx="7.5" ry="9.5" />
      <rect x="46" y="24" width="8" height="6" rx="2" />
      <path d="M33 31 Q50 27 67 31 L65 74 Q50 77 35 74 Z" />
      <path d="M33 32 Q28 34 27 42 L24 78 Q24 81 27 81 L30 80 L33 46 Z" />
      <path d="M67 32 Q72 34 73 42 L76 78 Q76 81 73 81 L70 80 L67 46 Z" />
      <path d="M35 72 L49 72 L47.5 148 Q47 152 43 152 L40 152 Q37 152 37 148 Z" />
      <path d="M51 72 L65 72 L63 148 Q63 152 60 152 L57 152 Q53 152 52.5 148 Z" />
    </>
  ),
  BODY_SIDE: (
    <>
      <ellipse cx="51" cy="17" rx="7" ry="9.5" />
      <path d="M48 25 L55 25 L56 31 L47 31 Z" />
      <path d="M43 31 Q51 28 59 32 Q62 50 59 74 L44 74 Q41 52 43 31 Z" />
      <path d="M48 33 Q54 33 54 40 L55 78 Q55 81 52 81 L50 81 Q48 80 48 77 Z" />
      <path d="M44 72 L59 72 Q60 110 57 148 Q57 152 59 153 L63 154 L63 156 L47 156 Q45 154 46 148 Q43 110 44 72 Z" />
    </>
  ),
  FACE_FRONT: (
    <>
      <ellipse cx="50" cy="62" rx="24" ry="31" />
      <rect x="42" y="88" width="16" height="16" rx="4" />
      <path d="M6 160 Q8 112 42 102 L58 102 Q92 112 94 160 Z" />
    </>
  ),
  FACE_PROFILE: (
    <>
      <path d="M38 34 Q60 26 72 44 Q76 54 74 60 L80 70 Q81 73 77 74 L75 80 Q76 86 72 89 L66 91 Q60 96 56 96 L54 104 L36 104 Q30 84 28 70 Q26 44 38 34 Z" />
      <path d="M6 160 Q10 112 36 102 L56 102 Q84 112 90 160 Z" />
    </>
  ),
};

/** Líneas de referencia: dónde va la cabeza y los pies, o la línea de los ojos. */
const GUIDES: Record<BodyPhotoType, React.ReactNode> = {
  BODY_FRONT: (
    <>
      <line x1="20" y1="6" x2="80" y2="6" />
      <line x1="20" y1="154" x2="80" y2="154" />
    </>
  ),
  BODY_SIDE: (
    <>
      <line x1="20" y1="6" x2="80" y2="6" />
      <line x1="20" y1="156" x2="80" y2="156" />
    </>
  ),
  FACE_FRONT: <line x1="22" y1="56" x2="78" y2="56" />,
  FACE_PROFILE: <line x1="26" y1="56" x2="82" y2="56" />,
};
