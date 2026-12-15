import { useState, type FormEvent } from "react";
import { supabase } from "../../lib/supabase.ts";

export function LoginPage() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setState("sending");
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) {
      setError(error.message);
      setState("error");
    } else {
      setState("sent");
    }
  }

  return (
    <main className="mx-auto flex h-full max-w-sm flex-col justify-center gap-6 px-6">
      <header>
        <h1 className="text-3xl font-semibold tracking-tight">Probador</h1>
        <p className="mt-1 text-sm opacity-70">Tu clóset, tus outfits y consejos honestos.</p>
      </header>

      {state === "sent" ? (
        <p className="rounded-2xl bg-arena p-4 text-sm">
          Te enviamos un enlace a <strong>{email}</strong>. Ábrelo desde este dispositivo.
        </p>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          <label className="text-sm font-medium" htmlFor="email">
            Correo
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="rounded-xl border border-carbon/15 bg-white px-4 py-3 outline-none focus:border-camel"
          />
          <button
            type="submit"
            disabled={state === "sending"}
            className="rounded-xl bg-carbon px-4 py-3 font-medium text-hueso disabled:opacity-60"
          >
            {state === "sending" ? "Enviando…" : "Entrar con enlace"}
          </button>
          {error && <p className="text-sm text-terracota">{error}</p>}
        </form>
      )}
    </main>
  );
}
