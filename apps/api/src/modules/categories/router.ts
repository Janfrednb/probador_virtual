import { Router } from "express";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { createCategory, deleteCategory, listCategories, updateCategory } from "./categories.ts";

/** Categorías propias. Se monta en /v1/categories. */
export function createCategoriesRouter() {
  const router = Router();

  /** GET /v1/categories → { categories: [{ id, name, base, count }] } */
  router.get("/", async (req, res) => {
    res.json({ categories: await listCategories(prisma, currentUser(req).id) });
  });

  /** POST /v1/categories { name, base } */
  router.post("/", async (req, res) => {
    res.status(201).json(await createCategory(prisma, currentUser(req).id, req.body));
  });

  /** PATCH /v1/categories/:id { name?, base? } */
  router.patch("/:id", async (req, res) => {
    res.json(await updateCategory(prisma, currentUser(req).id, req.params.id, req.body));
  });

  /** DELETE /v1/categories/:id → sus prendas quedan en el tipo base */
  router.delete("/:id", async (req, res) => {
    await deleteCategory(prisma, currentUser(req).id, req.params.id);
    res.status(204).end();
  });

  return router;
}
