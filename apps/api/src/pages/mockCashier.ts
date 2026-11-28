/** Mobile-friendly "test cashier" for MOCK_PAYTM=true (stands in for Paytm's payment page). */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function mockCashierPage(p: { shopName: string; amount: number; description: string; linkId: string; paid: boolean }): string {
  const amount = `₹${p.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  return `<!doctype html>
<html lang="hi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pay ${esc(amount)} · ${esc(p.shopName)}</title>
<style>
  :root { --teal: #0F766E; --ink: #0B1F1D; --muted: #5B6B69; --line: #DCE5E3; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", "Noto Sans Devanagari", sans-serif; background: #F4F7F6; color: var(--ink); }
  .bar { background: #fff; border-bottom: 1px solid var(--line); padding: 12px 18px; font-size: 13px; color: var(--muted); display: flex; justify-content: space-between; }
  .mock { background: #FEF3C7; color: #92400E; border-radius: 999px; padding: 2px 10px; font-weight: 600; }
  main { max-width: 420px; margin: 0 auto; padding: 24px 18px 40px; }
  .shop { font-size: 15px; color: var(--muted); }
  .amount { font-size: 56px; font-weight: 750; letter-spacing: -1px; margin: 4px 0 2px; }
  .desc { color: var(--muted); margin-bottom: 28px; }
  label { display: block; font-size: 14px; color: var(--muted); margin-bottom: 6px; }
  input { width: 100%; font-size: 18px; padding: 14px; border: 1px solid var(--line); border-radius: 12px; background: #fff; }
  button { width: 100%; font-size: 20px; font-weight: 650; padding: 18px; border-radius: 14px; border: 0; margin-top: 14px; cursor: pointer; }
  .pay { background: var(--teal); color: #fff; margin-top: 24px; }
  .fail { background: #fff; color: #B91C1C; border: 2px solid #FCA5A5; }
  button:disabled { opacity: .5; }
  .result { text-align: center; padding-top: 40px; }
  .result .icon { font-size: 64px; }
  .result h1 { font-size: 26px; margin: 10px 0 4px; }
  .small { font-size: 12px; color: var(--muted); margin-top: 28px; text-align: center; }
</style>
</head>
<body>
<div class="bar"><span>Paytm test cashier</span><span class="mock">MOCK</span></div>
<main id="main">
  <div class="shop">${esc(p.shopName)}</div>
  <div class="amount">${esc(amount)}</div>
  <div class="desc">${esc(p.description)}</div>
  ${p.paid ? `<div class="result"><div class="icon">✅</div><h1>Pehle hi pay ho chuka hai</h1><div class="desc">Already paid</div></div>` : `
  <label for="payer">Aapka naam · Payer name</label>
  <input id="payer" placeholder="e.g. Rahul" autocomplete="name">
  <button class="pay" id="ok">Pay (Success)</button>
  <button class="fail" id="no">Fail</button>`}
  <div class="small">No real money moves. This page plays Paytm's part and sends the same webhook Paytm would.</div>
</main>
<script>
  async function send(outcome) {
    for (const b of document.querySelectorAll("button")) b.disabled = true;
    const payerName = (document.getElementById("payer") || {}).value || "";
    let ok = false, msg = "";
    try {
      const r = await fetch(location.pathname + "/complete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ outcome, payerName }) });
      const j = await r.json();
      ok = r.ok && outcome === "success";
      msg = j.error ? j.error.message : "";
    } catch (e) { msg = String(e); }
    document.getElementById("main").innerHTML = ok
      ? '<div class="result"><div class="icon">✅</div><h1>Payment ho gaya</h1><div class="desc">${esc(amount)} paid to ${esc(p.shopName)}</div></div>'
      : '<div class="result"><div class="icon">❌</div><h1>Payment fail hua</h1><div class="desc">' + (msg || "Declined (test)") + '</div></div>';
  }
  const okBtn = document.getElementById("ok"), noBtn = document.getElementById("no");
  if (okBtn) okBtn.onclick = () => send("success");
  if (noBtn) noBtn.onclick = () => send("failure");
</script>
</body>
</html>`;
}
