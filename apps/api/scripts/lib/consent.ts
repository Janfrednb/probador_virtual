/** Las pruebas de humo usan usuarios temporales: aceptan el consentimiento como lo haría la app. */
export async function giveConsent(api: string, jwt: string): Promise<void> {
  const res = await fetch(`${api}/v1/me/consent`, {
    method: "POST",
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: JSON.stringify({ service: true }),
  });
  if (!res.ok) throw new Error(`consentimiento: HTTP ${res.status} ${await res.text()}`);
}
