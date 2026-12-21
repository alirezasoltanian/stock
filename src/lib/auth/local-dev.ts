export function localDevCredentials(headers: Headers, env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV !== "development" || env.STOCK_LOOPBACK_DEV !== "true") return null;
  if (!/^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(headers.get("host") ?? "")) return null;
  const fetchSite = headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "none" && fetchSite !== "same-origin") return null;

  const username = env.STOCK_DEV_USERNAME;
  const password = env.STOCK_DEV_PASSWORD;
  return username && password ? { username, password } : null;
}
