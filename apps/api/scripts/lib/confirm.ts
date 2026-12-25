/**
 * Desde la 2.5 las prendas nacen DRAFT sin código y la IA las activa. Los smokes levantan la API
 * sin worker, así que confirman a mano la categoría elegida: mismo efecto, códigos en orden.
 */
type Call = (
  method: string,
  path: string,
  body?: unknown,
) => Promise<{ status: number; json: Record<string, unknown> }>;

export async function confirmCreated(
  call: Call,
  results: unknown,
): Promise<{ id: string; ok: boolean; code: string | null }[]> {
  const items = (results as { ok: boolean; garment?: { id: string; category: string } }[]).flatMap(
    (r) => (r.ok && r.garment ? [{ id: r.garment.id, category: r.garment.category }] : []),
  );
  if (items.length === 0) return [];
  const res = await call("POST", "/v1/garments/confirm", { items });
  return res.json.results as { id: string; ok: boolean; code: string | null }[];
}
