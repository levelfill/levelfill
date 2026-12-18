// The report form: checks the one needed field, sends it, and says plainly what happened.
const form = document.getElementById("report"), said = document.getElementById("r-said"), send = document.getElementById("r-send"), what = document.getElementById("r-what");

what.addEventListener("input", () => { if (what.getAttribute("aria-invalid") === "true" && what.value.trim().length >= 20) what.removeAttribute("aria-invalid"); });

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (data.what.trim().length < 20) { what.setAttribute("aria-invalid", "true"); what.focus(); said.textContent = "Say a little more about what happened: at least 20 characters."; return; }
  send.disabled = true; said.textContent = "Sending…";
  try {
    const r = await fetch("/api/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(out.error ?? "The report did not arrive. Try again in a minute.");
    form.reset(); said.textContent = "Thank you. Your report arrived and will be read.";
  } catch (err) { said.textContent = err.message; } finally { send.disabled = false; }
});
