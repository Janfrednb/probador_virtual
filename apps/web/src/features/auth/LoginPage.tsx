import { useState, type FormEvent } from "react";
import { api, ApiError } from "../../lib/api.ts";
import { supabase } from "../../lib/supabase.ts";

type Mode = "login" | "setup";

const field =
  "w-full rounded-xl border border-carbon/15 bg-white px-4 py-3 outline-none focus:border-camel";

/**
 * Entrar con correo y contraseña (sin enlaces por correo). La sesión queda abierta en este
 * celular. La primera vez, o si se olvida la contraseña, se crea con el código de acceso.
 */
export function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signIn() {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error)
      throw new Error(
        /invalid login credentials/i.test(error.message)
          ? "Correo o contraseña incorrectos."
          : "No se pudo entrar. Revisa tu conexión e intenta de nuevo.",
      );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "setup")
        await api("/auth/access", {
          method: "POST",
          body: JSON.stringify({ email: email.trim(), password, code }),
        });
      await signIn();
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error ? err.message : "No se pudo entrar.",
      );
      setBusy(false);
    }
  }

  const switchTo = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  return (
    <main className="mx-auto flex min-h-full max-w-sm flex-col justify-center px-6 py-10">
      <header>
        <p className="text-xs font-semibold tracking-[0.2em] text-camel">PROBADOR</p>
        <h1 className="mt-2 text-3xl leading-tight font-semibold tracking-tight">
          {mode === "login" ? "Hola de nuevo" : "Crea tu contraseña"}
        </h1>
        <p className="mt-1.5 text-sm opacity-70">
          {mode === "login"
            ? "Tu clóset, tus pintas y consejos honestos."
            : "Para la primera vez o si se te olvidó. Necesitas el código de acceso de la casa."}
        </p>
      </header>

      <form onSubmit={onSubmit} className="mt-8 flex flex-col gap-4">
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Correo
          <input
            type="email"
            aria-label="Correo"
            required
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${field} font-normal`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {mode === "login" ? "Contraseña" : "Contraseña nueva"}
          <span className="relative">
            <input
              type={show ? "text" : "password"}
              aria-label={mode === "login" ? "Contraseña" : "Contraseña nueva"}
              aria-describedby={mode === "setup" ? "pw-hint" : undefined}
              required
              minLength={mode === "setup" ? 8 : undefined}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`${field} pr-20 font-normal`}
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              aria-label={show ? "Ocultar contraseña" : "Mostrar contraseña"}
              className="absolute inset-y-0 right-3 text-xs font-normal underline opacity-60"
            >
              {show ? "Ocultar" : "Mostrar"}
            </button>
          </span>
          {mode === "setup" && (
            <span id="pw-hint" className="text-xs font-normal opacity-60">
              Mínimo 8 caracteres.
            </span>
          )}
        </label>
        {mode === "setup" && (
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Código de acceso
            <input
              aria-label="Código de acceso"
              required
              autoComplete="off"
              autoCapitalize="none"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className={`${field} font-normal`}
            />
          </label>
        )}

        {error && (
          <p role="alert" className="text-sm text-terracota">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="mt-2 rounded-full bg-carbon px-4 py-3.5 font-medium text-hueso disabled:opacity-60"
        >
          {busy ? "Entrando…" : mode === "login" ? "Entrar" : "Guardar y entrar"}
        </button>
      </form>

      <p className="mt-6 text-center text-sm">
        {mode === "login" ? (
          <button onClick={() => switchTo("setup")} className="underline opacity-70">
            ¿Primera vez o se te olvidó la contraseña?
          </button>
        ) : (
          <button onClick={() => switchTo("login")} className="underline opacity-70">
            Ya tengo contraseña
          </button>
        )}
      </p>
      <p className="mt-2 text-center text-xs opacity-50">
        La sesión queda abierta en este celular hasta que cierres sesión.
      </p>
    </main>
  );
}
