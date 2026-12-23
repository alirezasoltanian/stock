import { NextResponse } from "next/server";

import { db } from "@/db";
import { liveSources } from "@/lib/market/sources";
import { handleMcpJsonRpcPayload } from "@/lib/mcp-server/protocol";
import { authenticateMcpBearerToken } from "@/lib/mcp-server/tokens";

export const maxDuration = 120;

const COMMON_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(request: Request) {
  const client = await authenticateMcpBearerToken(db, request.headers.get("authorization"));
  if (!client) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32001,
          message: "Unauthorized: valid Bearer MCP access token required.",
        },
      },
      {
        status: 401,
        headers: {
          ...COMMON_HEADERS,
          "WWW-Authenticate": 'Bearer realm="stock-mcp"',
        },
      },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON body." },
      },
      { status: 400, headers: COMMON_HEADERS },
    );
  }

  const response = await handleMcpJsonRpcPayload(payload, {
    ctx: client.ctx,
    sources: liveSources,
    scope: client.scope,
    includeConnectors: client.includeConnectors,
    abortSignal: request.signal,
  });

  if (response === null) {
    return new NextResponse(null, { status: 202, headers: COMMON_HEADERS });
  }

  return NextResponse.json(response, { status: 200, headers: COMMON_HEADERS });
}

export async function GET() {
  return new NextResponse(null, {
    status: 405,
    headers: {
      ...COMMON_HEADERS,
      Allow: "POST, DELETE, OPTIONS",
    },
  });
}

export async function DELETE() {
  return new NextResponse(null, { status: 204, headers: COMMON_HEADERS });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...COMMON_HEADERS,
      Allow: "POST, DELETE, OPTIONS",
    },
  });
}
