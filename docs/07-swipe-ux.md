# 7. Experiencia de swipe (Fase 3 y Fase 6, diseño preliminar)

## 7.1 Pantalla

```
┌──────────────────────────────┐
│ ‹  Probador      [Filtros ⚙] │  chips activos: Clientes · Lluvia · No uso hace rato
├──────────────────────────────┤
│  ┌────────────────────────┐  │
│  │                        │  │  tarjeta superior (interactiva)
│  │   foto / try-on        │  │  detrás: 2 tarjetas apiladas (escala 0.95 y 0.90)
│  │                        │  │
│  │  ┌──┐┌──┐┌──┐┌──┐      │  │  tira de prendas recortadas con código
│  │  │C14││P4││Z4││A5│     │  │
│  └────────────────────────┘  │
│  "Camel sobre blanco" · Clientes
│                              │
│   (✕)      (ⓘ)      (♥)     │  botones accesibles equivalentes al gesto
└──────────────────────────────┘
```

**MVP (F3):** la tarjeta muestra tu foto de cuerpo entero a la izquierda (60 %) y el collage vertical de prendas recortadas a la derecha (40 %), ordenado por capa: outerwear, top, bottom, zapatos, accesorios.
**Avanzado (F6):** la imagen de try-on ocupa la tarjeta completa; zapatos y accesorios aparecen como miniaturas en la tira inferior.

## 7.2 Gestos e interacción

| Gesto | Acción | Umbral |
|---|---|---|
| Arrastrar a la derecha | Me gusta → guarda outfit, `SwipeEvent LIKE` | desplazamiento > 35 % del ancho **o** velocidad > 600 px/s |
| Arrastrar a la izquierda | No me gusta → `SwipeEvent DISLIKE` | ídem |
| Soltar antes del umbral | Vuelve al centro (resorte) | — |
| Tap | Abre detalle (hoja inferior) | movimiento < 8 px |
| Botón deshacer (aparece 5 s en un toast) | Recupera la última tarjeta y borra su evento | — |
| Teclado (escritorio) | ← dislike, → like, espacio detalle, Z deshacer | — |

Accesibilidad: los botones ✕ / ♥ hacen lo mismo que el gesto; `aria-live` anuncia "Outfit guardado"; con `prefers-reduced-motion` la tarjeta sale con un fundido corto en lugar de vuelo y rotación.

## 7.3 Animaciones (Framer Motion)

- **Arrastre:** `drag="x"`, `x` como `useMotionValue`; `rotate = useTransform(x, [-200, 0, 200], [-12, 0, 12])`.
- **Sellos:** "ME GUSTA" (verde oliva) y "NO" (terracota) con `opacity = useTransform(x, [20, 120], [0, 1])` en su lado.
- **Salida:** `animate({ x: ±1.5 × ancho, rotate: ±20 })` con `type: "spring", stiffness: 300, damping: 30`, ~250 ms; `AnimatePresence` desmonta.
- **Promoción de la siguiente:** la tarjeta de atrás pasa de `scale 0.95, y 8` a `scale 1, y 0` en 200 ms mientras la de arriba sale.
- **Háptica:** `navigator.vibrate(10)` al cruzar el umbral (Android; iOS no lo soporta en web).
- **Detalle:** hoja inferior con `layoutId` compartido para la imagen; arrastrar hacia abajo cierra.

## 7.4 Estados de la pila

```mermaid
stateDiagram-v2
  [*] --> Cargando: abrir probador
  Cargando --> Lista: ≥ 3 outfits listos
  Cargando --> SinPrendas: inventario insuficiente
  Cargando --> Error: falla generación
  Lista --> Lista: swipe (quedan > 3)
  Lista --> Reponiendo: quedan ≤ 3 → pedir más en segundo plano
  Reponiendo --> Lista: llegan outfits
  Reponiendo --> Agotada: el generador no encuentra más combinaciones
  Lista --> Agotada: swipe de la última sin reposición
  Agotada --> Cargando: cambiar filtros
  Error --> Cargando: reintentar
```

| Estado | Qué ve el usuario |
|---|---|
| Cargando (primera vez) | 3 tarjetas *skeleton* apiladas con brillo animado; texto "Armando combinaciones con tu clóset…" |
| Sin prendas | "Necesito al menos 3 tops, 2 pantalones y 1 par de zapatos activos" + botón "Subir prendas" |
| Agotada | "Ya viste todas las combinaciones con estos filtros" + quitar un filtro / ver favoritos |
| Error | Mensaje corto + reintentar; la pila ya cargada sigue usable |
| Sin conexión | Se puede seguir con las tarjetas en caché; los swipes se guardan en IndexedDB y se envían al volver la red |

## 7.5 Carga y pregeneración

Estados por tarjeta (`TryOnImage.status`): `PENDING → PROCESSING → READY | ERROR`.

1. El servidor mantiene una **pila de 10 outfits** ya decididos (texto, sin imágenes caras).
2. **Collage (F3):** se arma en el cliente con las URLs firmadas de los recortes; las imágenes de las 3 siguientes tarjetas se precargan con `new Image().src` / `<link rel="preload">`.
3. **Try-on (F6):** solo las **posiciones 1, 2 y 3** detrás de la actual tienen trabajo `tryon.render` encolado. Cada swipe desplaza la ventana y encola uno nuevo. Nunca se renderiza más allá de la posición 3 (control de costos).
4. **Placeholder progresivo** mientras el try-on no está listo: se muestra el collage (nunca una tarjeta vacía) con una insignia "Generando prueba…"; al llegar la imagen, transición de fundido cruzado de 300 ms. Si la tarjeta llega a la cima todavía pendiente, el usuario puede votar sobre el collage.
5. **Polling** cada 2 s de los estados de la ventana (TanStack Query); se detiene al quedar todo `READY`.
6. **Tope diario alcanzado:** las tarjetas siguen en modo collage con un aviso discreto "Llegaste al límite de pruebas de hoy".
7. **Error de try-on:** se queda en collage, con opción "reintentar" en el detalle; no consume tope si el proveedor no cobró.

## 7.6 Aprendizaje

- Cada `SwipeEvent` guarda los filtros activos y el tiempo que se miró la tarjeta (`dwellMs`).
- Afinidades (calculadas en código, cada 20 swipes): por prenda, por color, por par de prendas, por protagonista. Like = +1, dislike = −1, con decaimiento en el tiempo.
- El resumen se escribe en `StyleProfile.learnedTastes` y entra en el prompt de matches ("le gustan: capas camel abiertas, tenis blancos; no le gustan: total black, dos tierras oscuras juntas").
- Un dislike a un outfit no castiga en exceso cada prenda: pesa más el par de prendas que la prenda sola.
