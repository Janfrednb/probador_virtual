# 5. Plan de tareas por fase

Las fases 1 y 2 tienen tareas y criterios de terminado verificables. Las fases 3 a 7 son preliminares: alcance y criterios a alto nivel, para refinar al cerrar la anterior.

Las estimaciones son para una persona a medio tiempo y sirven solo como orden de magnitud.

---

## Fase 1 · Base (≈ 2-3 semanas)

| # | Tarea | Criterio de terminado |
|---|---|---|
| 1.1 | Monorepo pnpm (`apps/web`, `apps/api`, `packages/shared`), TS estricto, ESLint, Prettier, scripts `dev/build/typecheck` | `pnpm dev` levanta web y api; `pnpm typecheck` pasa sin errores |
| 1.2 | Proyecto Supabase: Postgres, Auth (email mágico + Google), buckets privados `body-photos`, `garments`, `evaluations` | Ningún bucket es público; leer un objeto sin firma devuelve 400/403 |
| 1.3 | Prisma: schema completo, primera migración, índice único parcial de `Alert`, seed | `prisma migrate deploy` en limpio funciona; seed crea tu usuario de prueba |
| 1.4 | Middleware de auth en Express (verifica JWT de Supabase, crea `User` en el primer acceso) | Petición sin token → 401; con token de otro usuario no ve datos ajenos (test) |
| 1.5 | `POST /v1/uploads` con URLs firmadas de subida y rutas `{bucket}/{userId}/{uuid}` | Subir con la URL funciona; la URL expira; no se puede firmar una ruta de otro usuario |
| 1.6 | Compresión en cliente (1024 px lado mayor, WebP/JPEG ≈ 0.8, sin EXIF) | Una foto de 4 MB del celular sube en < 400 KB; el EXIF de ubicación no está en el archivo |
| 1.7 | Onboarding: datos (estatura, tallas, presupuesto, ciudad), ocasiones de la semana, gustos y no gustos, referencias, reglas que ya usas | Se puede completar en el celular en < 5 min; se guarda en `User` y queda editable |
| 1.8 | Fotos de cuerpo y cara con guía (silueta en pantalla, consejos de luz) | 4 tipos de foto guardados; se pueden reemplazar y borrar |
| 1.9 | Perfil de estilo editable a mano (sin IA todavía): paleta, estilo objetivo, prioridades, reglas | CRUD completo; las reglas tienen tipo y texto |
| 1.10 | Alta de prendas individual y por lote (hasta 20), categoría elegida por el usuario | Subir 20 fotos en un lote crea 20 prendas; un fallo de red en una no bloquea el resto |
| 1.11 | Códigos automáticos por categoría con contador transaccional; importación con código fijo | Dos altas simultáneas nunca dan el mismo código (test de concurrencia); importar C14 deja el contador en 15 |
| 1.12 | Inventario navegable: grilla por categoría, filtros (estado, color, fit), búsqueda por código, detalle con campos opcionales (marca, talla, precio, fecha) | Encuentras cualquier prenda por código en < 3 toques; la grilla de 150 prendas carga en < 2 s en 4G |
| 1.13 | Estados de prenda (activa, para arreglar, para vender, para regalar, vendida, regalada) | Cambiar estado registra `statusChangedAt`; vendidas/regaladas salen del inventario activo pero no se borran |
| 1.14 | Borrar todo (`DELETE /v1/me/data`) y consentimiento inicial | Tras borrar: 0 filas del usuario, 0 objetos en Storage bajo su prefijo, cuenta eliminada |
| 1.15 | PWA: manifest, íconos, instalable, shell offline | Se instala en Android/iOS; abre sin red mostrando el inventario en caché |
| 1.16 | Despliegue: Vercel (web), Render (api), variables de entorno, CORS restringido | URL de producción funcionando con tu cuenta |

**Fase 1 terminada cuando:** tienes tu clóset real cargado (o al menos 30 prendas) con tus códigos, desde el celular, y puedes navegarlo y filtrarlo.

---

## Fase 2 · IA de análisis (≈ 2-3 semanas)

**Orden acordado (2026-12-25): viaje primero.** El primer valor visible de la IA es el planificador de viaje (2.15): que la app arme las pintas de una semana de trabajo y la lista para empacar. Orden: 2.1 → 2.2 → 2.3 → 2.4 → 2.5 → **2.15**, y después el resto (2.6 a 2.14).

| # | Tarea | Criterio de terminado |
|---|---|---|
| 2.1 | `AIService.runStructured()`: structured outputs + Zod, manejo de `refusal` y `max_tokens`, reintento único por esquema inválido, log en `AiCallLog` | Test con respuesta simulada inválida → 1 reintento → error controlado; cada llamada real deja una fila con tokens |
| 2.2 | `ContextBuilder`: bloques PERFIL e INVENTARIO deterministas con `cache_control` | Dos llamadas seguidas muestran `cache_read_input_tokens > 0` en la segunda |
| 2.3 | Cola de trabajos: API encola, worker procesa; panel mínimo de estado (`/v1/jobs/:id` o campos de estado en la prenda). **Cambio (2026-12-25):** cola en Postgres (tabla `Job`, `FOR UPDATE SKIP LOCKED`) con el worker dentro de la API, en vez de Redis + BullMQ: el plan free de Render no permite un proceso worker aparte y así no hay servicio nuevo | Matar el worker y reiniciarlo no pierde trabajos (`smoke:jobs`) |
| 2.4 | Job `garment.tag` con caché por `tagHash` (`TagCache`) | Subir la misma foto dos veces → 1 sola llamada a la IA; correcciones manuales no se sobreescriben |
| 2.5 | Confirmación de categoría (DRAFT → ACTIVE) cuando la IA difiere o tiene baja confianza | El código se asigna solo tras confirmar; la UI lo pide en un toque |
| 2.6 | Job `garment.removeBg` (remove.bg para empezar; rembg propio si el costo lo justifica) | PNG recortado guardado; si falla, la prenda sigue usable con la foto original. **Hecho (2026-12-26), cambiado a recorte en el celular (decisión: gratis):** RMBG-1.4 cuantizado (≈ 44 MB, una vez, en caché) con onnxruntime-web en un Web Worker; WebP con transparencia (PNG en Safari) recortado a la prenda, `POST/DELETE /v1/garments/:id/cutout`; botón en la prenda y "Quitar fondos" en lote. ≈ 8-12 s por prenda en Chrome de escritorio; falta medirlo en los celulares. Licencia del modelo: no comercial (cambiar a BiRefNet-lite, MIT, si eso cambia) |
| 2.7 | Evals del etiquetado: 20 fotos tuyas con etiquetas esperadas | Categoría correcta ≥ 95 %; color principal aceptable ≥ 85 %; fit aceptable ≥ 70 % (es el más difícil sin cuerpo). **Herramienta lista (2026-12-26):** `eval:tagging` (casos por código de prenda o foto suelta, en `apps/api/evals/local/`, fuera de git; ver `apps/api/evals/README.md`). Pendiente: correrla con las 20 fotos reales |
| 2.8 | Perfil base con IA (`/v1/profile/generate`) desde las 4 fotos + cuestionario. **Hecho (2026-12-26):** por la cola (`profile.generate`), propuesta guardada en `ProfileGeneration`; filtro de lenguaje sobre el cuerpo con un reintento; sin perfil previo se aplica completa | Genera perfil completo en < 60 s; todo editable; no hay menciones a peso ni defectos (revisión manual de 5 ejecuciones) |
| 2.9 | Pantalla de perfil generado: paleta con muestras de color, reglas, prioridades, botón "regenerar" que pregunta si ya editaste. **Hecho (2026-12-26):** panel "Perfil con IA" en Mi estilo; aceptar por bloque (`POST /v1/profile/accept`) o todo | Puedes aceptar, editar o regenerar cada bloque |
| 2.10 | Evaluación de outfit con foto: pantalla de cámara, selección opcional de ocasión y prendas, tarjetas de resultado. **Hecho (2026-12-26):** `POST /v1/evaluations` en la misma petición (≈ 12 s medidos); códigos y reglas saneados contra el inventario y el perfil | Respuesta en < 25 s (p90); códigos citados existen en tu inventario (validación del backend) |
| 2.11 | "Guardar como outfit" y "Me lo puse hoy" desde la evaluación. **Hecho (2026-12-26):** un `WearLog` por pinta y día (repetirlo no suma); el detalle de la prenda muestra cuántas veces se usó | Crea `Outfit` (origen EVALUATION) con firma; si ya existía, reutiliza; registrar uso actualiza `lastWornAt` y `wearCount` (adelanto mínimo de F4) |
| 2.12 | Evals de evaluación de outfit: 10 fotos tuyas con veredicto esperado según tu criterio | Coincide en ≥ 8 de 10; ningún resultado viola los límites de tono (lenguaje sobre el cuerpo, lujo, medicamentos). **Herramienta lista (2026-12-26):** `eval:outfits` con el perfil y clóset reales, revisión automática de tono y de códigos inventados. Pendiente: correrla con las 10 fotos reales |
| 2.13 | Control de costos: tope diario de llamadas por usuario y reporte simple de tokens por tarea. **Hecho (2026-12-25):** 60 llamadas/día por persona (día de Colombia), contadas en `AiCallLog` (sin Redis); reporte en `GET /v1/me/ai-usage` y en Mis datos | Superar el tope devuelve 429 con mensaje claro; ves el costo estimado del mes |
| 2.14 | "Mis pintas favoritas": subir por lote fotos de outfits que ya usaste y te gustan (o de inspiración); la IA reconoce las prendas del inventario que aparecen, extrae patrones de gusto (colores, siluetas, combinaciones, estilo) y los guarda como semilla de `StyleProfile.learnedTastes`, con ideas nuevas a partir de ellos | Con 10 fotos tuyas: ≥ 80 % de las prendas visibles que están en el inventario se enlazan a su código correcto (las que no están se marcan "no está en tu clóset", nunca se inventa un código); el resumen de gustos es editable y aparece en el prompt de matches de la Fase 3. **Hecho (2026-12-26):** análisis por foto en la cola (`favorite.analyze`) y resumen al terminar el lote (`favorite.summarize`) → `StyleProfile.learnedTastes`, que ya entra al bloque PERFIL del contexto; códigos saneados contra el inventario; pinta propia con ≥ 2 prendas reconocidas se guarda como favorita; el resumen editado a mano se conserva. Pendiente: medir el 80 % con 10 fotos reales |
| 2.15 | **Planificador de viaje**: el usuario indica fechas, ciudad (clima) y la ocasión de cada día (p. ej. 5 días de oficina + 1 cena); la app arma una pinta por día con prendas `ACTIVE` etiquetadas, como maleta cápsula (prendas que combinan entre sí), y genera la lista para empacar sin duplicados. Cada pinta queda como `Outfit` y el viaje se guarda (modelo `Trip` con sus días) | Un viaje de 5 días da 5 pintas distintas y la lista de empaque; ninguna pinta repite la **firma** de una pinta de los últimos 2 viajes (las prendas sueltas sí pueden repetirse); todos los códigos existen en el inventario (validación del backend); se puede cambiar una pinta sin regenerar el resto y marcar "lo empaqué" |

**Fase 2 terminada cuando:** subir una prenda la deja etiquetada y recortada sin intervención, tienes tu perfil base generado y editado, puedes tomarte una foto y recibir una evaluación útil que guardas como outfit, y tus pintas favoritas ya alimentan el resumen de gustos.

---

## Fase 3 · Matches y swipe (MVP del probador) — preliminar

- Generador híbrido (candidatos por código + reglas + selección y explicación de la IA), filtros de ocasión, clima y "no uso hace rato".
- Pila de swipe con collage (foto del usuario + prendas recortadas), like/dislike/tap a detalle. Diseño en [07-swipe-ux.md](07-swipe-ux.md).
- Aprendizaje de gustos: afinidades por prenda, color y par de prendas a partir de `SwipeEvent` (sin entrenar modelos); resumen en `StyleProfile.learnedTastes`, que ya arranca con lo aprendido de las pintas favoritas (2.14), así las primeras sugerencias no salen a ciegas.
- Plan semanal sin repetir prendas visibles en días seguidos.
- **Terminado cuando:** 20 swipes seguidos sin esperas visibles; después de 50 swipes, la tasa de like sube frente a los primeros 20.

**Hecho (2026-12-27):**
- *Generador híbrido* (`apps/api/src/modules/matches/`): `candidates.ts` combina prendas ACTIVE (arriba+abajo o vestido, zapatos, capa opcional), poda por ocasión (formalidad), clima, lluvia, "no uso hace rato" (≥ 30 días o nunca) y reglas del perfil revisables en código (un tono por familia, materiales, color cerca de la cara); puntúa armonía + afinidades y da variedad. La IA (`matches@1`) elige 10 de los 30 mejores, les pone nombre y explica; el backend valida (códigos, máx. 1 cambio, completa, sin firmas vistas). Sin IA (tope o falla) la tanda sale igual con el orden del código.
- *Pila*: `MatchCard` por filtros (`filterKey`) y `MatchDeck` con el estado; se repone sola al quedar ≤ 7. Votar responde al instante (`SwipeEvent`; ♥ = `Outfit.isFavorite`), deshacer hasta 1 h; los votos sin conexión se guardan en el equipo y se envían al volver la red.
- *Aprendizaje*: afinidades por prenda, color y par (dislike pesa sobre todo en el par; vida media 45 días) → `StyleProfile.learnedTastes.swipes` cada 20 votos, que entra al PERFIL de la IA. `GET /v1/matches/stats` da la tasa de like de los primeros 20 frente a los últimos 20 (se ve en Mi estilo).
- *Web*: `/probador` (collage foto 60 % + prendas 40 %, arrastre con Framer Motion, botones, teclado, detalle, deshacer 5 s), `/probador/likes`, `/week`.
- *Plan semanal* (`modules/week/`, `plan-week@1`): una pinta por día según la ocasión, sin repetir arriba/vestido/capa en días seguidos ni pintas iguales; cambiar un día respeta a sus vecinos; sin IA lo arma el código.
- Pruebas: `smoke:matches`, `smoke:week` (IA real, clóset inventado), `e2e:probador` (Chrome). Pendiente: medir con uso real los criterios (20 swipes sin espera, like-rate a los 50).

## Fase 4 · Uso y rotación — preliminar

- Check-in diario (con o sin foto), `lastWornAt`, `wearCount`, costo por uso.
- Cron de alertas (30 y 90 días), análisis de prenda olvidada, sección "Salir de la ropa" con texto para Marketplace.
- Estadísticas: más usadas, prendas llave (aparecen en más outfits con like), huérfanas (combinan con < 3).
- **Terminado cuando:** registrar el día toma < 10 s y las alertas llegan como notificación (web push) o al abrir la app.

**Hecho (2026-12-27):**
- *Registro del día* (`/today`, `POST /v1/wear`): con un toque la pinta del plan de hoy, una reciente o una que le gustó; o tocar las prendas (forman pinta MANUAL si están completas). Hoy, ayer o antier; foto opcional; "Quitar" deshace y recalcula `wearCount`/`lastWornAt`. Cada prenda cuenta una vez por día. En la prueba e2e toma 2-5 s.
- *Alertas* (`modules/rotation/`): 30 días (rotar) y 90 (decidir), contando desde el último uso o desde que entró al clóset; la de 90 reemplaza a la de 30; se cierran solas al usarla. Cron cada hora (revisa a quien no se revisó en 12 h) y también al abrir la app, porque Render free se duerme. Acciones: la pruebo (no avisa en 21 días), pausar 30 días, arreglar/vender/regalar (cambia el estado). Se avisan **al abrir la app** (tarjeta en Mi clóset); web push queda pendiente.
- *Prenda olvidada* (`forgotten-garment@1`): la IA mira la foto, el uso, el costo por uso y con qué combina; da causas, una acción (con pinta para probar, arreglo con costo o anuncio con precio en COP) y un siguiente paso.
- *Salir de la ropa*: prendas para vender/regalar con el anuncio para Marketplace listo para copiar.
- *Estadísticas* (`/stats`): más usadas, prendas llave (en ≥ 2 pintas con ♥ o usadas), huérfanas (combinan con < 3), nunca registradas, costo por uso.
- Pruebas: `smoke:rotation` (base real + IA con camisa dibujada), `e2e:rotation` (Chrome).

## Ajustes antes de la Fase 5 (2026-12-29)

- **Categorías propias** desde la app (Mi clóset → "+ Nueva categoría"): nombre libre + tipo base. Conservan el prefijo del código del tipo; mover una prenda a otro tipo le da código nuevo (P7 → Ch3). Borrar la categoría no borra prendas.
- **Etiquetado experto** (tag-garment@4): pistas de estructura para no confundir chaquetas con pantalones; la categoría elegida es una pista fuerte.
- **Tu asesor (chat)**: propone pintas (guardables) y cambios que se aplican con un toque: recordar algo, no combinar dos prendas, variedad (también aplicada en código).
- **Inspiración**: fotos de Pinterest/redes/propias, enlaces (solo https a direcciones públicas) o "Compartir" desde otra app; "Armar algo parecido con mi clóset".

## Fase 5 · Compras — preliminar

- Filtro antes de comprar (foto o captura).
- Lista priorizada por impacto (outfits nuevos que abre, calculado en código con el inventario), repartida mes a mes dentro de 100.000 COP, con tiendas y rangos aproximados.
- **Terminado cuando:** la lista se recalcula al agregar o vender prendas y nunca supera el presupuesto mensual configurado.

**Hecho (2026-12-30):**
- *Lista de compras* (`/shopping`, `modules/shopping/`): la IA (`shopping-gaps@1`) propone 5-8 básicos con rango de precio en COP y tiendas; el **código** calcula en cada lectura cuántas pintas completas nuevas abre cada idea con el clóset ACTIVO de hoy (o cuántas complementa, para chaquetas, accesorios y otros zapatos) y las reparte por mes desde el actual. Se reserva el precio máximo; si el rango empieza dentro del presupuesto pero termina fuera, va con tope (el mes entero, "búscalo hasta…"). Lo comprado este mes descuenta. Vender o regalar prendas cambia la lista sola.
- *¿Lo compro?* (`/shopping/check`, `buy-filter@1`): foto o captura (hasta 3) + precio/tienda opcionales. La IA identifica la prenda, si favorece, si repite algo y los usos al año; el código calcula con qué combina, pintas nuevas, costo por uso y lo que queda del mes. Reglas del código encima de la IA: combina con < 3 (o con ninguna, en clósets chicos) → no comprar; "comprar" que pasa lo que queda del mes → esperar descuento. "La compré" la anota y descuenta; "Agregar a mi lista".
- Presupuesto editable desde Compras.
- Pruebas: `smoke:shopping` (base real + IA, camiseta dibujada), `e2e:shopping` (Chrome + IA).

## Fase 6 · Virtual try-on — preliminar

- Integración con el proveedor elegido ([06](06-virtual-try-on.md)), pregeneración de las 3 siguientes tarjetas, tope diario, caché por `(outfit, foto, tipo)`.
- **Terminado cuando:** el p90 de espera visible en el swipe es < 1 s gracias a la pregeneración y el costo mensual queda dentro del tope definido.

**Hecho (2026-12-30):**
- *Proveedor* (`modules/tryon/provider.ts`): FASHN v1.6 vía fal.ai detrás de `TryOnProvider`; se activa al poner `FAL_KEY` en el servidor (`TRYON_PROVIDER=off` lo apaga). Viste en cadena: vestido, o pantalón → camisa, y la chaqueta encima (máx. 3 llamadas); zapatos y accesorios quedan en la columna de prendas.
- *Privacidad*: apagado por defecto; cada persona lo activa en Mi estilo, con la explicación de a dónde va su foto. Resultados en el bucket privado `tryon`, URLs firmadas de 10 min; borrar la foto de cuerpo borra sus imágenes.
- *Costo*: caché por (pinta, foto, "vton"); tope diario por persona (`dailyTryOnLimit`, editable) y tope mensual en USD (`TRYON_MONTHLY_USD`, 15 por defecto). Sin reintentos automáticos (cada intento cuesta); uno interrumpido no se repite solo.
- *Pregeneración*: al pedir la pila del probador se encolan las 3 siguientes; la tarjeta cambia tu foto por la pinta puesta cuando está lista ("Puesta con IA") y mientras tanto muestra el collage. "Verla puesta en mi foto" en el detalle.
- Pruebas: `smoke:tryon` (base y Storage reales, proveedor simulado), `e2e:tryon` (Chrome, proveedor de prueba local `TRYON_PROVIDER=fake`, bloqueado en producción).
- **Pendiente**: poner `FAL_KEY` en Render y hacer el benchmark de la sección 6.4 con fotos reales (calidad, latencia p90 y costo).

## Fase 7 · Pelo, barba y antes/después — preliminar

- Análisis con fotos de cara, tarjeta "para el barbero", historial de fotos con comparación.
- **Terminado cuando:** la tarjeta para el barbero se puede mostrar a pantalla completa y compartir como imagen.

**Hecho (2026-12-30):**
- *Análisis* (`modules/hair`, prompt `hair-beard@1`, solo Claude: sin costo extra): fotos de cara de frente (y de perfil, opcional) y "qué buscas"; forma de cara, textura y densidad, barba si aplica (si no hay barba, p. ej. Diana, queda en null), 2 cortes con instrucciones exactas y frase para pedirlo, peinado diario y mantenimiento. Sin medicamentos ni procedimientos.
- *Tarjeta para el barbero*: a pantalla completa con letra grande, opción 1 o 2, y "Compartir como imagen" (PNG dibujado en el celular, sin tus fotos; si el navegador no comparte, se descarga).
- *Historial y antes/después*: cada análisis es una Evaluation `HAIR_BEARD` con sus fotos; el siguiente recibe la foto anterior, la IA compara y la app las muestra lado a lado. Se puede borrar un análisis con sus fotos.
- Pruebas: `smoke:hair` (IA real, caras dibujadas) y `e2e:hair` (Chrome).

**Fase 6 dormida (2026-12-30):** la Fase 6 requiere pagar fal.ai aparte (Claude no genera imágenes); con 3-4 pintas al día serían ≈ US$13-47 al mes por persona. Se decidió dejarla dormida: sin `FAL_KEY` no se muestra ni cuesta nada; el probador sigue con el collage.
