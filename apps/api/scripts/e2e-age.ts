/**
 * Ayuda de la prueba e2e:rotation: "envejece" prendas de un usuario de prueba para que salgan
 * alertas. Solo toca usuarios de prueba recién creados (nombre "Prueba", de la última hora).
 *   tsx --env-file-if-exists=.env scripts/e2e-age.ts <userId> C3=120 P2=45
 */
import { PrismaClient } from "@prisma/client";

const [userId, ...pairs] = process.argv.slice(2);
const db = new PrismaClient();
try {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const fresh = Date.now() - user.createdAt.getTime() < 3_600_000;
  if (!fresh || user.displayName !== "Prueba") throw new Error("solo usuarios de prueba");
  for (const p of pairs) {
    const [code, days] = p.split("=");
    const when = new Date(Date.now() - Number(days) * 86_400_000);
    await db.garment.updateMany({
      where: { userId, code },
      data: { createdAt: when, statusChangedAt: when },
    });
  }
  await db.user.update({ where: { id: userId }, data: { alertsCheckedAt: null } });
} finally {
  await db.$disconnect();
}
