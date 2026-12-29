import { Router } from "express";
import type { StorageClient } from "../../lib/storage.ts";
import { badRequest } from "../../lib/errors.ts";
import { prisma } from "../../lib/prisma.ts";
import { currentUser } from "../../middleware/loadUser.ts";
import { aiDeps } from "../ai/client.ts";
import {
  applyAction,
  clearChat,
  clearPendingCards,
  listMessages,
  saveChatOutfit,
  sendMessage,
} from "./chat.ts";
import { patchPrefs } from "./prefs.ts";

const index = (raw: string) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 10) throw badRequest("Índice inválido");
  return n;
};

/** Chat con el asesor. Se monta en /v1/chat. */
export function createChatRouter(storage: StorageClient) {
  const router = Router();

  /** GET /v1/chat → { messages, prefs } */
  router.get("/", async (req, res) => {
    res.json(await listMessages(prisma, storage, currentUser(req).id));
  });

  /** POST /v1/chat { text, outfitId? } → { messages, prefs } con la respuesta */
  router.post("/", async (req, res) => {
    res.json(await sendMessage({ db: prisma, storage, ai: aiDeps }, currentUser(req).id, req.body));
  });

  /** DELETE /v1/chat → borra la conversación */
  router.delete("/", async (req, res) => {
    await clearChat(prisma, currentUser(req).id);
    res.status(204).end();
  });

  /** PATCH /v1/chat/prefs { removeNote? | removePair? | maxRepeat? } → rearma el probador */
  router.patch("/prefs", async (req, res) => {
    const userId = currentUser(req).id;
    await patchPrefs(prisma, userId, req.body);
    await clearPendingCards(prisma, userId);
    res.json(await listMessages(prisma, storage, userId));
  });

  /** POST /v1/chat/:id/actions/:index → aplica una acción propuesta */
  router.post("/:id/actions/:index", async (req, res) => {
    res.json(
      await applyAction(prisma, currentUser(req).id, req.params.id, index(req.params.index)),
    );
  });

  /** POST /v1/chat/:id/outfits/:index/save → guarda la pinta sugerida */
  router.post("/:id/outfits/:index/save", async (req, res) => {
    res.json(
      await saveChatOutfit(prisma, currentUser(req).id, req.params.id, index(req.params.index)),
    );
  });

  return router;
}
