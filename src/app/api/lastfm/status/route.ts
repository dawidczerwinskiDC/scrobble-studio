import { NextResponse } from "next/server";
import { getLastFmProxyStatus } from "@/lib/lastfm-proxy-auth";

export async function GET(req: Request): Promise<NextResponse> {
  const status = getLastFmProxyStatus(req.headers.get("host"));
  return NextResponse.json(status, {
    headers: { "Cache-Control": "no-store" },
  });
}
