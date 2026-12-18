// POST /quote {"side":"buy"|"sell","size":"<base units>","taker":"0x…"}. A key in x-api-key selects a price tier.
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { ASK, BID } from "./chain.mjs";
import { Refusal } from "./maker.mjs";

const digest = (s) => createHash("sha256").update(s).digest();
export const toJson = (v) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));

export function createApi({ maker, keys = {}, perMinute = 120, log = () => {} }) {
  const known = Object.entries(keys).map(([key, tier]) => ({ hash: digest(key), tier })), hits = new Map();
  setInterval(() => hits.clear(), 60_000).unref();
  return createServer(async (req, res) => {
    const reply = (code, body) => res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" }).end(toJson(body));
    try {
      if (req.url !== "/quote") return reply(404, { error: "not found" });
      if (req.method !== "POST") return reply(405, { error: "use POST" });
      const ip = req.socket.remoteAddress, n = (hits.get(ip) ?? 0) + 1; hits.set(ip, n);
      if (n > perMinute) return reply(429, { error: "too many quotes, wait a minute" });
      let tier = "retail"; const key = req.headers["x-api-key"];
      if (key !== undefined) { const h = digest(String(key)); tier = known.find((k) => timingSafeEqual(k.hash, h))?.tier; if (!tier) return reply(401, { error: "unknown api key" }); }
      let raw = ""; for await (const c of req) if (raw.length <= 1024) raw += c;
      if (raw.length > 1024) return reply(413, { error: "body too large" });
      let body; try { body = JSON.parse(raw); } catch { return reply(400, { error: "body is not JSON" }); }
      if (!["buy", "sell"].includes(body?.side) || typeof body.size !== "string" || !/^[1-9]\d{0,28}$/.test(body.size)) return reply(400, { error: 'send {"side":"buy"|"sell","size":"<base units>","taker":"<address>"}' });
      reply(200, await maker.quote({ side: body.side === "buy" ? ASK : BID, size: BigInt(body.size), taker: body.taker, tier }));
    } catch (e) {
      if (e instanceof Refusal) return reply(e.code, { error: e.message });
      log(`quote failed: ${e.shortMessage ?? e.message}`); if (!res.headersSent) reply(500, { error: "quote failed" });
    }
  });
}
