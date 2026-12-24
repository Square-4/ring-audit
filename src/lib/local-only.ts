/**
 * The local page can send devnet funds and holds viewing keys, so another website open in the same
 * browser must not reach it. A wrong Host is DNS rebinding; a wrong Origin is a cross-site request.
 */
export function isLocalRequest(headers: { host?: string; origin?: string }, port: number): boolean {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!headers.host || !hosts.includes(headers.host)) return false;
  return headers.origin === undefined || hosts.some((h) => headers.origin === `http://${h}`);
}
