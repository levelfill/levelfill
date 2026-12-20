// Client for the free, read-only Levelfill API. Real Robinhood Chain trades on Arcus; nothing here signs or sends a transaction.
export const API = "https://levelfill.xyz";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

async function call(path, body, { api = API, signal } = {}) {
  const res = await fetch(new URL(path, api), {
    method: body ? "POST" : "GET",
    headers: body ? { "content-type": "application/json" } : {},
    body: body && JSON.stringify(body),
    signal: signal ?? AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Levelfill API answered ${res.status}`), { status: res.status });
  return data;
}

/** Every stock token traded for USDG on Arcus in the last day: last prices, volume, same-minute gaps. Refreshed every 30 s. */
export const market = (opts) => call("/api/market", undefined, opts);

/** Same-minute price gaps for the whole window the server has read, in basis points, plus the widest one of the last day. */
export const gaps = (opts) => call("/api/gaps", undefined, opts);

/**
 * Is a price you were offered in line with what other people just paid for the same token, the same way?
 * @param {{ token: string, side: "buy" | "sell", price: number }} q price in USD per token
 */
export function checkPrice({ token, side, price }, opts) {
  if (!ADDRESS.test(token ?? "")) throw new TypeError("token must be a 0x address");
  if (side !== "buy" && side !== "sell") throw new TypeError('side must be "buy" or "sell"');
  if (!(typeof price === "number" && price > 0)) throw new TypeError("price must be a number above zero");
  return call("/api/price", { token, side, price }, opts);
}

/**
 * A wallet's Arcus trades, each set against the best price anyone got for the same token, the same way, in the same minute.
 * The server reads the address and drops it; it is not stored or logged.
 * @param {string} address
 * @param {{ since?: number, all?: boolean }} [o] since: unix seconds; all: every trade instead of the ones that paid more
 */
export function walletTrades(address, { since, all } = {}, opts) {
  if (!ADDRESS.test(address ?? "")) throw new TypeError("address must be a 0x address");
  return call("/api/wallet", { address, ...(since !== undefined && { since }), ...(all && { all: true }) }, opts);
}
