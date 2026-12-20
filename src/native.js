/* ==========================================
   APEX 5.6 — ANDROID BRIDGE (Part 5)

   On the Android app (Capacitor), APEX's native plugin "ApexAlarm" provides
   the alarm and two things Android's web view cannot do by itself:
     * save a download: every <a download> APEX makes (finance exports,
       backups, quote exports, PYQ "Save a copy") is written to the phone's
       Downloads/APEX folder instead of silently doing nothing;
     * open a file in another app (a PYQ PDF in the phone's PDF viewer).
   Everywhere else (browser, PWA, Windows app) this file does nothing.
   ========================================== */
(() => {
  const cap = window.Capacitor;
  const isAndroid = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform() &&
                       typeof cap.getPlatform === "function" && cap.getPlatform() === "android");
  let plugin = null;
  if (isAndroid) {
    try { plugin = typeof cap.registerPlugin === "function" ? cap.registerPlugin("ApexAlarm") : (cap.Plugins && cap.Plugins.ApexAlarm) || null; }
    catch (e) { plugin = null; }
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => reject(r.error || new Error("Could not read the file."));
      r.readAsDataURL(blob);
    });
  }
  function toast(title, text, kind) {
    if (typeof apexToast === "function") { try { apexToast(title, text, kind || "personal"); return; } catch (e) {} }
    if (typeof apexNotify === "function") { try { apexNotify(title, text, kind || "personal"); } catch (e) {} }
  }

  async function saveBlob(blob, name) {
    if (!plugin) throw new Error("Saving files needs the APEX Android app.");
    const data = await blobToBase64(blob);
    return plugin.saveFile({ name, data, mime: blob.type || "application/octet-stream" });
  }
  async function openBlob(blob, name, mime) {
    if (!plugin) throw new Error("Opening files needs the APEX Android app.");
    const data = await blobToBase64(blob);
    return plugin.openFile({ name, data, mime: mime || blob.type || "application/pdf" });
  }

  /* Every module downloads by creating <a href="blob:…" download="name"> and
     clicking it. On Android that click is caught here and the file saved. */
  if (plugin) {
    const nativeClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      const name = this.getAttribute("download");
      const href = this.href || "";
      if (name === null || !/^(blob:|data:)/.test(href)) return nativeClick.apply(this, arguments);
      fetch(href).then(r => r.blob()).then(b => saveBlob(b, name || "apex-file"))
        .then(r => toast("Saved", `${r.name} is in ${r.location.replace(/\/[^/]*$/, "")}.`))
        .catch(e => toast("Could not save", String(e && e.message || e), "urgent"));
    };
    /* A real tap on a download link (e.g. the PYQ viewer's "Save a copy"). */
    document.addEventListener("click", e => {
      const a = e.target.closest && e.target.closest("a[download]");
      if (!a || !/^(blob:|data:)/.test(a.href || "")) return;
      e.preventDefault();
      a.click();
    }, true);
  }

  window.ApexNative = { isAndroid, available: !!plugin, alarm: plugin, saveBlob, openBlob, blobToBase64 };
})();
