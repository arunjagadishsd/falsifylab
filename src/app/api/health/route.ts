import { isGeminiConfigured } from "@/lib/gemini/client";
import { noStoreHeaders } from "@/lib/gemini/config";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return Response.json(
    { configured: isGeminiConfigured() },
    { status: 200, headers: noStoreHeaders() },
  );
}
