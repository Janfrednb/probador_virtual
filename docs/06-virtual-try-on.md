# 6. Comparativa de virtual try-on

> **Estado de los datos (diciembre de 2026):** precios y licencias sacados de páginas de los proveedores y de agregadores. Varias cifras vienen de terceros o se contradicen entre fuentes; están marcadas. **No encontré cifras oficiales de latencia** para ninguna opción: hay que medirlas con el benchmark de la sección 6.4 antes de decidir.

## 6.1 Limitación común que define el diseño

Los modelos de try-on visten **una prenda por llamada** (o, en algunos, top + bottom). Un outfit `Ch3 + C14 + P4 + Z4 + A5` requiere:

- encadenar llamadas (primero P4, sobre ese resultado C14, luego Ch3): **2-3 llamadas por outfit**, más costo, más latencia y más degradación acumulada;
- **zapatos y accesorios casi nunca están soportados**: se muestran como recortes superpuestos (collage) junto a la imagen generada.

Por eso el costo real por tarjeta del swipe es **~2-3 × el precio por imagen**.

## 6.2 Opciones

| Opción | Calidad (cualitativa) | Precio aprox. por imagen | Latencia | Licencia / uso comercial | Notas |
|---|---|---|---|---|---|
| **FASHN, API directa** | Alta; diseñado para moda, conserva bien estampados y logos | Por créditos; un tercero estima ~0,075 USD por crédito y 2 créditos/imagen en Try-On Max a 1K (≈ 0,15 USD), hasta ≈ 0,375 USD a 4K *(estimación de un competidor)*. Solo cobra resultados exitosos | Sin cifra oficial; medir | Comercial vía API (términos del servicio) | Varios modelos (v1.6 rápido, Max de más calidad). Fallos no consumen créditos |
| **FASHN vía fal.ai** (v1.5 / v1.6) | Alta (mismo modelo) | 0,075 USD por generación (v1.6). Para v1.5 hay fuentes con 0,075 y otras con 0,039 *(contradictorio)* | Sin cifra oficial | Comercial vía fal. Un tercero afirma que v1.5 tiene pesos Apache-2.0 *(por verificar)*: abriría la puerta a alojarlo uno mismo | Un solo proveedor (fal) para varios modelos; facilita cambiar de modelo |
| **Kling Kolors Virtual Try-On v1.5** (fal.ai) | Buena; más orientado a retrato y e-commerce asiático | 0,07 USD por generación | Sin cifra oficial | fal lo describe como apto para uso comercial | Alternativa de respaldo |
| **Google Virtual Try-On** (fal.ai) | Buena (por evaluar) | 0,075 USD por imagen | Sin cifra oficial | Términos de Google/fal (por revisar) | Alternativa de respaldo |
| **Bria FIBO-Edit try-on** (fal.ai) | Por evaluar | ≈ 0,04 USD por imagen *(dato de agregador)* | Sin cifra oficial | Bria entrena con datos licenciados; revisar términos | Opción barata a probar |
| **IDM-VTON** (Replicate y otros) | Buena en investigación | Por segundo de GPU | Más lento (difusión, minutos en arranque en frío) | **No comercial** (CC BY-NC-SA 4.0 en el repositorio; la página de Replicate dice "Non-Commercial use only") | **Descartado para producción.** Solo sirve como referencia de calidad |
| **Alojamiento propio** (CatVTON, Leffa u otros en GPU) | Variable | Costo fijo de GPU (siempre encendida o con arranques en frío) | Arranque en frío alto | Revisar licencia de cada modelo; muchas son no comerciales | No vale la pena para un solo usuario |

## 6.3 Recomendación

1. **Empezar con FASHN vía fal.ai (v1.6)** para el MVP de la Fase 6: precio por imagen conocido, solo pagas resultados, un único cliente HTTP (fal) que también da acceso a Kolors, Google y Bria si FASHN no convence. Si la calidad de v1.6 no alcanza, probar Try-On Max en la API directa de FASHN.
2. **Mantener el collage (Fase 3) como respaldo permanente**: si el try-on falla, tarda o se llega al tope diario, la tarjeta muestra el collage sin bloquear el swipe.
3. **Abstraer el proveedor** detrás de una interfaz `TryOnProvider { render(bodyPhoto, garments[]) }` para cambiar sin tocar el resto.
4. **No usar IDM-VTON** salvo para comparar calidad en pruebas internas.

### Presupuesto estimado

Con tope diario de 15 tarjetas try-on y 2 llamadas por tarjeta a 0,075 USD:
`15 × 2 × 0,075 × 30 ≈ 67 USD/mes` en el peor caso (uso diario al tope). Con uso realista (3-4 sesiones por semana de 10 tarjetas) queda en **≈ 15-25 USD/mes**. Si ese costo no se justifica para un solo usuario, el tope se baja a 5 por día o el try-on se limita a outfits con like (renderizar solo los que te gustaron, en lugar de toda la pila).

## 6.4 Benchmark antes de decidir (tarea al iniciar la Fase 6)

- 10 outfits reales tuyos × 2 fotos de cuerpo × 3 proveedores (FASHN v1.6, FASHN Max, Kolors).
- Medir: latencia p50/p90 (incluyendo cola), tasa de error, costo real facturado, y calidad en una escala 1-5 en 4 criterios: fidelidad de la prenda (color, textura, logo), fit realista (boxy se ve boxy), conservación de tu cara y cuerpo, artefactos.
- Decidir por calidad ≥ 4 en fidelidad y fit; entre los que pasen, el menor costo por tarjeta.

## Fuentes

- [FASHN: pricing update for developer API](https://fashn.ai/blog/pricing-update-for-developer-api)
- [FASHN: API On-Demand Pricing](https://help.fashn.ai/plans-and-pricing/api-pricing)
- [FASHN docs: Try-On Max](https://docs.fashn.ai/api-reference/tryon-max) · [Try-On v1.6](https://docs.fashn.ai/api-reference/tryon-v1-6)
- [fal.ai: FASHN Try-On v1.6](https://fal.ai/models/fal-ai/fashn/tryon/v1.6/llms.txt) · [v1.5](https://fal.ai/models/fal-ai/fashn/tryon/v1.5)
- [fal.ai: Kling Kolors Virtual TryOn v1.5](https://fal.ai/models/fal-ai/kling/v1-5/kolors-virtual-try-on/llms.txt)
- [fal.ai: Google Virtual Try On](https://fal.ai/models/google/virtual-try-on/llms.txt) · [Bria FIBO-Edit try-on](https://fal.ai/models/bria/fibo-edit-1.5/virtual-try-on/llms.txt)
- [fal.ai: 10 Best Virtual Try-On APIs in 2026](https://fal.ai/learn/tools/best-virtual-try-on-apis-2026)
- [Fitroom: FASHN.ai alternatives (estimaciones de precio de un competidor)](https://fitroom.app/blog/?p=1240)
- [IDM-VTON en GitHub (licencia)](https://github.com/yisol/IDM-VTON) · [IDM-VTON en Replicate](https://replicate.com/cuuupid/idm-vton/readme) · [Discusión de licencia comercial](https://huggingface.co/yisol/IDM-VTON/discussions/26)
