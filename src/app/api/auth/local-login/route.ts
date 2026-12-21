import { auth } from "@/lib/auth";
import { localDevCredentials } from "@/lib/auth/local-dev";

export async function GET(request: Request) {
  const credentials = localDevCredentials(request.headers);
  if (!credentials) return new Response(null, { status: 404 });

  const session = await auth.api.getSession({ headers: request.headers });
  if (session) return new Response(null, { status: 303, headers: { location: "/dashboard" } });

  const response = await auth.api.signInUsername({ body: credentials, headers: request.headers, asResponse: true });
  const headers = new Headers({
    location: response.ok ? "/dashboard" : "/?localLoginFailed=1",
    "cache-control": "no-store",
  });
  for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}
