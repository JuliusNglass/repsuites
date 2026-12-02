// Server to server: the Nigeria Fix-it Pack page now lives on
// https://sparkops.uk/nigeria. It takes the payment there and uses this
// endpoint to have the pack written here (reports, Google lookups, AI).
// Needs the x-accelur8-key header (FIXIT_NG_SECRET, shared with SparkOps).
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const S_RE = /^(cs_(live|test)_[A-Za-z0-9]{10,200}|ps_[A-Za-z0-9]{16,64})$/;
const opt = (n: number) => z.string().trim().max(n).optional();

const Body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("order"),
    s: z.string().regex(S_RE),
    tier: z.enum(["diy", "dfy"]),
    amount_kobo: z.number().int().positive(),
    email: z.string().email().max(160).nullable(),
    phone: z.string().max(30).nullable(),
    name: z.string().max(120).nullable(),
    business: z.string().max(120).nullable(),
    provider: z.enum(["stripe", "paystack"]),
  }),
  z.object({
    action: z.literal("progress"),
    s: z.string().regex(S_RE),
    go: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("details"),
    s: z.string().regex(S_RE),
    areas: opt(300),
    services: opt(500),
    different: opt(500),
    placeId: z
      .string()
      .regex(/^[A-Za-z0-9_-]{10,300}$/)
      .optional(),
    keyword: opt(60),
  }),
  z.object({
    action: z.literal("suggest"),
    q: z.string().trim().min(3).max(120),
    session: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  }),
  z.object({
    action: z.literal("place"),
    placeId: z.string().regex(/^[A-Za-z0-9_-]{10,300}$/),
    session: z.string().regex(/^[A-Za-z0-9-]{8,64}$/),
  }),
  z.object({ action: z.literal("pack"), key: z.string().regex(/^[a-f0-9]{36}$/) }),
  z.object({
    action: z.literal("cta"),
    variant: z.enum(["a", "b"]),
    kind: z.enum(["view", "click", "start"]),
    price: z.number().int().min(0).max(100),
  }),
]);

function sameKey(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function run(b: z.infer<typeof Body>): Promise<unknown> {
  switch (b.action) {
    case "order": {
      const { recordFixitOrder } = await import("../lib/fixit-pack.server");
      await recordFixitOrder({
        id: b.s,
        metadata: { business: b.business ?? "", offer: `ng_${b.tier}`, token: "" },
        customer_details: { email: b.email, phone: b.phone, name: b.name },
        ng: { tier: b.tier, amount: b.amount_kobo, provider: b.provider },
      });
      return { ok: true };
    }
    case "progress": {
      const { fixitProgressCore } = await import("../lib/fixit.functions");
      return fixitProgressCore(b.s, b.go);
    }
    case "details": {
      const { fixitDetailsCore } = await import("../lib/fixit.functions");
      const { action: _a, ...d } = b;
      return fixitDetailsCore(d);
    }
    case "suggest": {
      const { placesSuggest } = await import("../lib/places.functions");
      return placesSuggest({ q: b.q, session: b.session }, true);
    }
    case "place": {
      const { placesDetails } = await import("../lib/places.functions");
      return placesDetails({ placeId: b.placeId, session: b.session }, true);
    }
    case "pack": {
      const { orderByKey, isNg } = await import("../lib/fixit-pack.server");
      const o = await orderByKey(b.key);
      return o && isNg(o) && o.status === "ready" && o.pack
        ? { business: o.business, pack: o.pack }
        : null;
    }
    case "cta": {
      const { serviceWrite, hasServiceRole } = await import("../lib/supabase-service.server");
      if (!hasServiceRole()) return { ok: false };
      const { action: _a, ...row } = b;
      await serviceWrite("ng_cta_events", "", {
        method: "POST",
        body: row,
        headers: { Prefer: "return=minimal" },
      }).catch(() => null);
      return { ok: true };
    }
  }
}

export const Route = createFileRoute("/api/internal/fixit-ng")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const json = (status: number, body: unknown) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
          });
        const secret = (process.env["FIXIT_NG_SECRET"] ?? "").trim();
        if (!secret || !sameKey(request.headers.get("x-accelur8-key") ?? "", secret))
          return json(401, { ok: false });
        const parsed = Body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return json(400, { ok: false, error: "bad request" });
        try {
          return json(200, { ok: true, result: await run(parsed.data) });
        } catch {
          return json(500, { ok: false });
        }
      },
    },
  },
});
