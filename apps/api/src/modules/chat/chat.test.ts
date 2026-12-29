import { test } from "node:test";
import assert from "node:assert/strict";
import type { MatchGarment } from "../matches/candidates.ts";
import { breaksRules } from "../matches/candidates.ts";
import { limitRepeats } from "../matches/generate.ts";
import { sanitizeRecreation } from "../favorites/inspiration.ts";
import { isPrivateIp, previewImageOf, sniffImage } from "../favorites/fetchImage.ts";
import { sanitizeReply, type ChatReply } from "./chat.ts";
import { pairRules, readPrefs } from "./prefs.ts";

const g = (code: string, category: MatchGarment["category"]): MatchGarment => ({
  id: `id-${code}`,
  code,
  category,
  subcategory: null,
  primaryColor: "blanco",
  pattern: "liso",
  fabric: null,
  formality: 3,
  seasons: [],
  lastWornAt: null,
});
const closet = [
  g("C1", "TOP"),
  g("C2", "TOP"),
  g("C3", "TOP"),
  g("P1", "BOTTOM"),
  g("P2", "BOTTOM"),
  g("Z1", "SHOES"),
];
const inv = new Map(closet.map((x) => [x.code, x]));
const by = (c: string) => inv.get(c)!;

test("variedad: una prenda no pasa del máximo (zapatos no cuentan)", () => {
  const picks = [
    ["C1", "P1", "Z1"],
    ["C2", "P1", "Z1"],
    ["C3", "P1", "Z1"],
    ["C1", "P2", "Z1"],
  ].map((cs) => ({ garments: cs.map(by) }));
  const two = limitRepeats(picks, 2);
  assert.deepEqual(
    two.map((p) => p.garments.map((x) => x.code).join("+")),
    ["C1+P1+Z1", "C2+P1+Z1", "C1+P2+Z1"],
  );
  // Lo que ya está pendiente en la pila cuenta.
  const used = new Map([["id-P1", 2]]);
  assert.equal(limitRepeats(picks, 2, used).length, 1);
});

test("no combinar: la regla del chat bloquea el par por id", () => {
  const prefs = readPrefs({ avoidPairs: [{ id: "x", a: "id-C1", b: "id-P1" }] });
  const rules = pairRules(prefs);
  assert.equal(breaksRules([by("C1"), by("P1"), by("Z1")], rules), true);
  assert.equal(breaksRules([by("C1"), by("P2"), by("Z1")], rules), false);
});

test("prefs: valores raros vuelven a los de siempre", () => {
  const p = readPrefs({ maxRepeat: 99, notes: "x" });
  assert.equal(p.maxRepeat, 2);
  assert.deepEqual(p.notes, []);
});

const reply = (over: Partial<ChatReply>): ChatReply => ({
  respuesta: "Listo.",
  pintas: [],
  acciones: [],
  ...over,
});

test("chat: solo pintas completas con códigos del clóset", () => {
  const r = sanitizeReply(
    reply({
      pintas: [
        { prendas: ["C1", "P2", "Z1"], nombre: "Blanco limpio", por_que: "Sencilla" },
        { prendas: ["C1", "X9", "Z1"], nombre: "Inventada", por_que: "-" },
        { prendas: ["C1", "Z1"], nombre: "Sin abajo", por_que: "-" },
      ],
    }),
    inv,
    [],
  );
  assert.equal(r.payload.outfits.length, 1);
  assert.deepEqual(r.payload.outfits[0]!.garmentIds, ["id-C1", "id-P2", "id-Z1"]);
});

test("chat: acciones validadas", () => {
  const a = (over: Partial<ChatReply["acciones"][number]>) => ({
    tipo: "recordar" as const,
    descripcion: "x",
    nota: null,
    prendas: [],
    maximo: null,
    ...over,
  });
  const r = sanitizeReply(
    reply({
      acciones: [
        a({ tipo: "recordar", nota: "No le gustan los cuellos tortuga" }),
        a({ tipo: "recordar", nota: null }),
        a({ tipo: "no_combinar", prendas: ["c3", "P2"] }),
        a({ tipo: "no_combinar", prendas: ["C3", "C3"] }),
        a({ tipo: "variedad", maximo: 9 }),
        a({ tipo: "variedad", maximo: 1 }),
      ],
    }),
    inv,
    [],
  );
  assert.deepEqual(
    r.payload.actions.map((x) => x.type),
    ["recordar", "no_combinar", "variedad"],
  );
  assert.deepEqual(r.payload.actions[1]!.garmentIds, ["id-C3", "id-P2"]);
  assert.equal(r.payload.actions[2]!.max, 1);
});

test("recrear: pintas válidas y parecido entre 1 y 5", () => {
  const r = sanitizeRecreation(
    {
      pintas: [
        { prendas: ["C2", "P1", "Z1"], parecido: 7, por_que: "Misma silueta" },
        { prendas: ["C2"], parecido: 3, por_que: "Incompleta" },
      ],
      falta: [{ descripcion: "Blazer camel recto", categoria: "OUTERWEAR" }],
      consejo: "Mete la camisa.",
    },
    inv,
    [],
  );
  assert.equal(r.outfits.length, 1);
  assert.equal(r.outfits[0]!.similarity, 5);
  assert.equal(r.missing[0]!.category, "OUTERWEAR");
});

test("enlaces: no se piden direcciones privadas", () => {
  for (const ip of [
    "127.0.0.1",
    "10.2.3.4",
    "192.168.1.5",
    "172.20.0.1",
    "169.254.169.254",
    "::1",
    "fd00::1",
    "::ffff:10.0.0.1",
  ])
    assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ["151.101.0.84", "8.8.8.8", "2a04:4e42::84"])
    assert.equal(isPrivateIp(ip), false, ip);
});

test("enlaces: imagen de vista previa de la página y tipo real", () => {
  const html = `<head><meta name="x" content="y"><meta property="og:image" content="/img/a.jpg?w=1&amp;h=2"></head>`;
  assert.equal(
    previewImageOf(html, new URL("https://www.pinterest.com/pin/1/")),
    "https://www.pinterest.com/img/a.jpg?w=1&h=2",
  );
  assert.equal(previewImageOf("<p>nada</p>", new URL("https://a.com")), null);
  assert.equal(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImage(new TextEncoder().encode("<html>")), null);
});
