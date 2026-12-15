function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Falta la variable ${name} en apps/web/.env`);
  return value;
}

export const env = {
  apiUrl: import.meta.env.VITE_API_URL ?? "http://localhost:4000",
  supabaseUrl: required("VITE_SUPABASE_URL", import.meta.env.VITE_SUPABASE_URL),
  supabaseAnonKey: required("VITE_SUPABASE_ANON_KEY", import.meta.env.VITE_SUPABASE_ANON_KEY),
};
