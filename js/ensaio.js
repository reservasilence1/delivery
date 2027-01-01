(function () {
  var params = new URLSearchParams(location.search);
  if (params.get("ensaio") === "1") sessionStorage.setItem("ze_ensaio", "1");
  if (params.get("ensaio") === "0") sessionStorage.removeItem("ze_ensaio");
  window.zeEnsaio = sessionStorage.getItem("ze_ensaio") === "1";
  if (!window.zeEnsaio) return;

  function banner() {
    if (!document.body || document.getElementById("ze-ensaio-banner")) return;
    var el = document.createElement("div");
    el.id = "ze-ensaio-banner";
    el.textContent = "Modo de teste: o pagamento é simulado e nada é cobrado.";
    el.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:9999;background:#1a1a1a;color:#ffcc01;font:600 12px Poppins,sans-serif;text-align:center;padding:8px 12px";
    document.body.appendChild(el);
    document.body.style.paddingTop = "32px";
  }

  if (document.body) banner();
  else document.addEventListener("DOMContentLoaded", banner);
})();
