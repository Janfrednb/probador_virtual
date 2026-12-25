# Evals con fotos reales (2.7 y 2.12)

Miden la IA con **tus** fotos, no con dibujos. Las fotos, los casos y los reportes van en
`apps/api/evals/local/`, que **git ignora** (el repo es público: nunca subas fotos reales).

```
apps/api/evals/local/
  tagging.json         casos de la 2.7
  tagging/             fotos sueltas de prendas (opcional)
  outfits.json         casos de la 2.12
  outfits/             fotos de pintas puestas
  reportes/            lo escriben los scripts (detalle de cada corrida)
```

Cada corrida usa tu cuota diaria de IA (1 uso por foto, de 60) y la tarifa normal.
El nombre de `--usuario` es el que tienes en la app (Mis datos).

## 2.7 Etiquetado (20 prendas)

Metas: categoría correcta ≥ 95 %, color principal aceptable ≥ 85 %, fit aceptable ≥ 70 %.

1. Copia `evals/tagging.example.json` a `evals/local/tagging.json`.
2. Por cada prenda, un caso con **`codigo`** (una prenda que ya subiste: usa su foto de la app) o
   **`foto`** (un archivo en `evals/local/tagging/`, .jpg/.png/.webp de menos de 4,5 MB).
3. Llena lo que tú consideras correcto:
   - `categoria`: TOP, BOTTOM, DRESS, OUTERWEAR, SHOES o ACCESSORY.
   - `color`: los nombres que aceptarías ("azul" acepta "azul marino" y "azul oscuro").
   - `fit` (opcional): los que aceptarías entre slim, regular, relaxed, boxy, oversize.
   - `categoriaElegida` (opcional): la que elegirías al subirla; la app se la pasa a la IA como
     pista. Sin ella, la IA decide sola (la prueba más exigente).
4. `corepack pnpm --filter @pv/api eval:tagging -- --usuario Jan`

## 2.12 Evaluación de pintas (10 fotos)

Metas: el veredicto coincide con el tuyo en ≥ 8 de 10, y ningún resultado habla del cuerpo,
recomienda lujo o medicamentos.

1. Copia `evals/outfits.example.json` a `evals/local/outfits.json` y pon las fotos en
   `evals/local/outfits/` (cuerpo entero, con la pinta puesta).
2. Por cada foto: `esperado` es **tu** veredicto (`funciona`, `funciona_con_ajustes` o
   `no_funciona`); `ocasion`, `clima` y `codigos` son opcionales, como en la app; `nota` es para
   ti al leer el reporte.
3. Necesitas tu perfil de estilo hecho (la IA evalúa contra él) y tu clóset con códigos.
4. `corepack pnpm --filter @pv/api eval:outfits -- --usuario Jan`

No guarda evaluaciones en la app. El reporte trae el resultado completo de cada foto y marca
las frases de tono a revisar y los códigos que la IA citó sin existir.

## Si no se cumple la meta

Lee el reporte, ajusta el prompt (`src/modules/ai/prompts.ts`, sube su versión) y vuelve a
correr con los mismos casos para comparar.
