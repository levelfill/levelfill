// A test wallet for test/buy.js: an EIP-1193 provider that signs with its own key and sends raw transactions
// through the page's /rpc, the same path a real wallet takes. Built by `npm run signer` for test/buy.js, never served by the site.
import { createWalletClient, custom, defineChain, hexToNumber } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

window.testWallet = ({ chainId, mode = "ok", rpcUrl = "/rpc" } = {}) => {
  const account = privateKeyToAccount(generatePrivateKey()), rpc = async (method, params = []) => {
    const r = await (await fetch(rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json();
    if (r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code }); return r.result;
  };
  let current = "0x1"; const calls = [];
  const chain = defineChain({ id: chainId, name: "test", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
  const client = createWalletClient({ account, chain, transport: custom({ request: ({ method, params }) => rpc(method, params) }) });
  const provider = {
    calls,
    async request({ method, params = [] }) {
      calls.push(method);
      const no = () => { throw Object.assign(new Error("User rejected the request."), { code: 4001 }); };
      switch (method) {
        case "eth_requestAccounts": case "eth_accounts": return [account.address];
        case "eth_chainId": return current;
        case "wallet_switchEthereumChain": if (params[0].chainId !== "0x" + chainId.toString(16)) no(); if (current === "0x1" && !provider.added) throw Object.assign(new Error("Unrecognized chain ID"), { code: 4902 }); current = params[0].chainId; return null;
        case "wallet_addEthereumChain": provider.added = params[0]; current = params[0].chainId; return null;
        case "eth_sendTransaction": {
          const t = params[0], what = t.data.slice(0, 10); if (mode === "reject-fill" && calls.filter((c) => c === "eth_sendTransaction").length === 2) no();
          return client.sendTransaction({ to: t.to, data: t.data, gas: hexToNumber(await rpc("eth_estimateGas", [{ from: account.address, to: t.to, data: t.data }])) * 2 });
        }
        default: return rpc(method, params);
      }
    },
  };
  const info = { uuid: "test-wallet", name: "Test Wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'/>", rdns: "test.wallet" };
  addEventListener("eip6963:requestProvider", () => dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) })));
  dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.__wallet = provider; return account.address;
};
