import type { PrismaClient, User } from "@prisma/client";
import { STORAGE_BUCKETS } from "@pv/shared";
import type { AuthAdmin } from "../../lib/authAdmin.ts";
import type { StorageClient } from "../../lib/storage.ts";

/**
 * Borrar todo (1.14). Orden pensado para poder reintentar si algo falla a mitad:
 *   1. Archivos en Storage (todos los buckets, por el prefijo del usuario) y comprobación de que no queda nada.
 *   2. Filas: borrar el User arrastra todo lo demás (onDelete: Cascade). AiCallLog queda sin userId
 *      (SetNull): solo tokens y tiempos, sin datos personales.
 *   3. Cuenta de Supabase Auth.
 * Si falla el paso 3, la cuenta sigue viva: al reintentar con la misma sesión se recrea un User vacío
 * y se vuelve a borrar. Una vez borrada la cuenta, loadUser ya no recrea el User (ver createLoadUser).
 * El evento se registra sin datos personales (ni id, ni correo).
 */
export async function deleteAllUserData(
  db: PrismaClient,
  storage: StorageClient,
  authAdmin: AuthAdmin,
  user: Pick<User, "id" | "authId">,
): Promise<{ objects: number }> {
  const counts = await Promise.all(
    STORAGE_BUCKETS.map(async (bucket) => {
      const paths = await storage.listUserObjects(bucket, user.id);
      for (let i = 0; i < paths.length; i += 500)
        await storage.deleteObjects(paths.slice(i, i + 500));
      const left = await storage.listUserObjects(bucket, user.id);
      if (left.length) throw new Error(`Quedaron ${left.length} archivos en ${bucket}`);
      return paths.length;
    }),
  );
  const objects = counts.reduce((a, n) => a + n, 0);

  await db.user.deleteMany({ where: { id: user.id } });
  await authAdmin.deleteUser(user.authId);

  console.info(JSON.stringify({ event: "account_deleted", at: new Date().toISOString(), objects }));
  return { objects };
}
