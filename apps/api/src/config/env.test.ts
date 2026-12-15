import { test } from "node:test";
import assert from "node:assert/strict";
import { loadEnv } from "./env.ts";

const base = {
  DATABASE_URL: "postgresql://u:p@h:5432/db",
  SUPABASE_URL: "https://abc.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "x",
};

test("desarrollo: WEB_ORIGIN por defecto es localhost", () => {
  assert.equal(loadEnv({ ...base }).WEB_ORIGIN, "http://localhost:5173");
});

test("producción: WEB_ORIGIN es obligatorio", () => {
  assert.throws(() => loadEnv({ ...base, NODE_ENV: "production" }), /WEB_ORIGIN/);
});

test("producción: solo https y sin / final ni ruta", () => {
  for (const bad of [
    "http://app.vercel.app",
    "https://app.vercel.app/",
    "https://app.vercel.app/x",
    "*",
  ]) {
    assert.throws(
      () => loadEnv({ ...base, NODE_ENV: "production", WEB_ORIGIN: bad }),
      /WEB_ORIGIN/,
      bad,
    );
  }
  const env = loadEnv({
    ...base,
    NODE_ENV: "production",
    WEB_ORIGIN: "https://probador.vercel.app,https://otro.com",
  });
  assert.equal(env.WEB_ORIGIN, "https://probador.vercel.app,https://otro.com");
});
