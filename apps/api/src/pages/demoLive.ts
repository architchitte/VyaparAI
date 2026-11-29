/**
 * GET /demo/live — projector page: big ₹50 QR + live payment feed (Socket.IO "payment:new").
 * Plain HTML; the socket.io client is served by the API at /socket.io/socket.io.js.
 * Status bar: GET /health/full every 30 s (green/red dot + mock/real per service).
 */
export function demoLivePage(p: { shopName: string; merchantId: string; mock: boolean }): string {
  return `<!doctype html>
<html lang="hi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>VyaparAI · Live payments</title>
<style>
  :root { --teal: #0F766E; --teal-soft: #E6F2F1; --ink: #0B1F1D; --muted: #5B6B69; --line: #DCE5E3; --red: #B91C1C; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Devanagari", sans-serif; background: #F7FAF9; color: var(--ink); }
  header { display: flex; align-items: baseline; justify-content: space-between; padding: 28px 48px 8px; }
  header h1 { font-size: 40px; margin: 0; letter-spacing: -.5px; }
  header .shop { font-size: 22px; color: var(--muted); }
  .mode { font-size: 16px; padding: 4px 14px; border-radius: 999px; background: ${p.mock ? "#FEF3C7" : "var(--teal-soft)"}; color: ${p.mock ? "#92400E" : "var(--teal)"}; font-weight: 600; }
  main { display: grid; grid-template-columns: minmax(380px, 520px) 1fr; gap: 48px; padding: 24px 48px 48px; }
  .qr { background: #fff; border: 1px solid var(--line); border-radius: 28px; padding: 28px; text-align: center; }
  .qr img { width: 100%; max-width: 440px; aspect-ratio: 1; image-rendering: pixelated; }
  .qr .amt { font-size: 64px; font-weight: 750; color: var(--teal); margin: 8px 0 0; }
  .qr .hint { font-size: 22px; color: var(--muted); }
  .qr button { margin-top: 16px; font-size: 18px; padding: 10px 22px; border-radius: 12px; border: 1px solid var(--line); background: #fff; cursor: pointer; }
  .qr .url { font-size: 13px; color: var(--muted); word-break: break-all; margin-top: 10px; }
  h2 { font-size: 26px; margin: 0 0 16px; color: var(--muted); font-weight: 600; }
  .status { font-size: 16px; color: var(--muted); margin-left: 10px; }
  .status.on::before { content: "●"; color: #16A34A; margin-right: 6px; }
  .status.off::before { content: "●"; color: var(--red); margin-right: 6px; }
  #feed { display: flex; flex-direction: column; gap: 14px; }
  .item { display: grid; grid-template-columns: 1fr auto; align-items: center; background: #fff; border: 1px solid var(--line); border-radius: 20px; padding: 20px 26px; }
  .item .who { font-size: 30px; font-weight: 650; }
  .item .meta { font-size: 18px; color: var(--muted); margin-top: 4px; }
  .item .amount { font-size: 48px; font-weight: 750; color: var(--teal); }
  .item.failed .amount { color: var(--red); text-decoration: line-through; }
  .badge { display: inline-block; font-size: 16px; font-weight: 650; padding: 3px 12px; border-radius: 999px; background: var(--teal); color: #fff; margin-left: 10px; vertical-align: middle; }
  .badge.fail { background: #FEE2E2; color: var(--red); }
  .new { animation: pop .9s cubic-bezier(.2,.9,.3,1.3); border-color: var(--teal); box-shadow: 0 10px 40px rgba(15,118,110,.25); }
  @keyframes pop { 0% { transform: translateY(-30px) scale(.9); opacity: 0; background: var(--teal-soft); } 60% { transform: scale(1.03); } 100% { transform: none; opacity: 1; } }
  .empty { font-size: 22px; color: var(--muted); padding: 40px 0; }
  .bar { display: flex; flex-wrap: wrap; gap: 18px; padding: 6px 48px 0; font-size: 15px; color: var(--muted); }
  .svc { display: inline-flex; align-items: center; gap: 6px; }
  .svc .dot { width: 10px; height: 10px; border-radius: 50%; background: #CBD5E1; }
  .svc.ok .dot { background: #16A34A; }
  .svc.bad .dot { background: var(--red); }
  .svc .m { font-size: 12px; padding: 1px 7px; border-radius: 999px; background: #EEF2F1; }
  .svc .m.mock { background: #FEF3C7; color: #92400E; }
  @media (max-width: 900px) { main { grid-template-columns: 1fr; padding: 16px; } header { padding: 20px 16px 0; } }
</style>
</head>
<body>
<header>
  <div><h1>Paisa aaya? <span class="mode">${p.mock ? "MOCK Paytm" : "Paytm staging"}</span></h1></div>
  <div class="shop">${p.shopName.replace(/</g, "&lt;")}</div>
</header>
<div class="bar" id="bar" aria-label="Service status">
  ${["llm:Groq", "sarvam:Sarvam", "paytm:Paytm", "whatsapp:WhatsApp", "db:DB"].map((s) => {
    const [key, label] = s.split(":");
    return `<span class="svc" id="svc-${key}"><span class="dot"></span>${label} <span class="m">…</span></span>`;
  }).join("")}
</div>
<main>
  <section class="qr">
    <img id="qr" alt="Payment QR">
    <div class="amt" id="amt">₹50</div>
    <div class="hint">Scan karke pay kijiye · Scan to pay</div>
    <button id="refresh">Naya QR · New QR</button>
    <div class="url" id="url"></div>
  </section>
  <section>
    <p id="wa-delivery" role="status">WhatsApp (Twilio): waiting for delivery status</p>
    <h2>Live payments <span class="status off" id="status">connecting</span></h2>
    <div id="feed"><div class="empty" id="empty">Payment ka intezaar… · Waiting for a payment</div></div>
  </section>
</main>
<script src="/socket.io/socket.io.js"></script>
<script>
  const MERCHANT = ${JSON.stringify(p.merchantId)};
  const rupees = (n) => "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: 2 });

  async function newQr() {
    const r = await fetch("/payments/demo-link", { method: "POST", headers: { "content-type": "application/json", "x-merchant-id": MERCHANT }, body: JSON.stringify({ amount: 50 }) });
    const j = await r.json();
    if (!r.ok) { document.getElementById("url").textContent = (j.error && j.error.message) || "Could not create link"; return; }
    document.getElementById("qr").src = j.data.qrDataUrl;
    document.getElementById("amt").textContent = rupees(j.data.amount);
    document.getElementById("url").textContent = j.data.shortUrl;
  }

  function add(evt, failed) {
    const t = evt.transaction;
    document.getElementById("empty")?.remove();
    const el = document.createElement("div");
    el.className = "item new" + (failed ? " failed" : "");
    const who = document.createElement("div");
    const name = document.createElement("div"); name.className = "who"; name.textContent = evt.displayName || "Paytm customer";
    const badge = document.createElement("span");
    badge.className = failed ? "badge fail" : "badge";
    badge.textContent = failed ? "Fail hua" : (evt.verified ? "✓ Verified by Paytm" : "Received");
    name.appendChild(badge);
    const meta = document.createElement("div"); meta.className = "meta";
    meta.textContent = new Date(t.paidAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) + " · " + (t.paymentMode || "UPI");
    who.append(name, meta);
    const amt = document.createElement("div"); amt.className = "amount"; amt.textContent = rupees(t.amount);
    el.append(who, amt);
    document.getElementById("feed").prepend(el);
    setTimeout(() => el.classList.remove("new"), 4000);
    if (!failed) newQr(); // a fresh QR for the next payer
  }

  const socket = io({ query: { merchantId: MERCHANT } });
  const status = document.getElementById("status");
  socket.on("connect", () => { status.className = "status on"; status.textContent = "live"; });
  socket.on("disconnect", () => { status.className = "status off"; status.textContent = "reconnecting"; });
  socket.on("payment:new", (e) => add(e, false));
  socket.on("payment:failed", (e) => add(e, true));
  socket.on("message:status", () => checkServices());
  document.getElementById("refresh").onclick = newQr;

  async function checkServices() {
    try {
      const r = await fetch("/health/full");
      const j = await r.json();
      const delivery = j.data.whatsappDelivery;
      document.getElementById("wa-delivery").textContent = delivery
        ? "WhatsApp (Twilio): " + delivery.status + (delivery.errorCode ? " (" + delivery.errorCode + ")" : "") + (delivery.error ? " — " + delivery.error : "")
        : "WhatsApp (Twilio): no real message recorded yet";
      for (const [key, s] of Object.entries(j.data.services)) {
        const el = document.getElementById("svc-" + key);
        if (!el) continue;
        el.className = "svc " + (s.ok ? "ok" : "bad");
        el.title = s.detail + (s.latencyMs != null ? " · " + s.latencyMs + " ms" : "");
        const m = el.querySelector(".m");
        m.textContent = s.mode === "mock" ? "mock" : key === "paytm" ? j.data.paytmEnv : "real";
        m.className = "m" + (s.mode === "mock" ? " mock" : "");
      }
    } catch {
      document.querySelectorAll(".svc").forEach((el) => { el.className = "svc bad"; el.title = "API not reachable"; });
    }
  }
  checkServices();
  setInterval(checkServices, 30000);
  newQr();
</script>
</body>
</html>`;
}
