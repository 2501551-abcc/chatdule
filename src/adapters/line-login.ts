// LIFF の ID トークンを LINE に確かめてもらい、本人の userId を返す（仕様書 4-3・6章）。担当：D
// トークンはログに出さないこと。

export async function verifyIdToken(
  idToken: string,
  channelId: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const res = await fetchFn("https://api.line.me/oauth2/v2.1/verify", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken, client_id: channelId }).toString(),
  });
  if (!res.ok) return null;
  const body: unknown = await res.json();
  if (typeof body === "object" && body !== null && "sub" in body && typeof body.sub === "string")
    return body.sub;
  return null;
}
