(function () {
  if (window.ZeTrack) return;
  var path = location.pathname || "";
  if (/painel\.html$/i.test(path)) return;

  var VID = "ze_vid";
  function id() {
    var atual = "";
    try { atual = localStorage.getItem(VID) || ""; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(atual)) {
      atual = "v" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      try { localStorage.setItem(VID, atual); } catch (e) {}
    }
    document.cookie = VID + "=" + atual + ";path=/;max-age=31536000;SameSite=Lax";
    return atual;
  }

  function cookie(nome) {
    var parte = document.cookie.split(";").map(function (p) { return p.trim(); }).filter(function (p) {
      return p.indexOf(nome + "=") === 0;
    })[0];
    if (!parte) return "";
    var valor = parte.slice(nome.length + 1);
    if (nome === "_fbc" || nome === "_fbp") return valor;
    try { return decodeURIComponent(valor); } catch (e) { return valor; }
  }

  function fbclidDaUrl() {
    var busca = location.search || "";
    var partes = busca.charAt(0) === "?" ? busca.slice(1).split("&") : [];
    for (var i = 0; i < partes.length; i++) {
      var par = partes[i];
      if (par.indexOf("fbclid=") === 0) {
        try { return decodeURIComponent(par.slice(7).replace(/\+/g, "%2B")); } catch (e) { return par.slice(7); }
      }
    }
    return "";
  }

  function fbcValido(valor, fbclid) {
    if (!/^fb\.1\.\d+\./.test(String(valor || ""))) return false;
    return !fbclid || String(valor).indexOf(fbclid) !== -1;
  }

  function guardarFbc(fbclid) {
    var atual = cookie("_fbc");
    if (fbcValido(atual, fbclid)) return atual;
    if (!fbclid) return fbcValido(atual, "") ? atual : "";
    var novo = "fb.1." + Date.now() + "." + fbclid;
    document.cookie = "_fbc=" + novo + ";path=/;max-age=7776000;SameSite=Lax";
    return novo;
  }

  function utm() {
    var chaves = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid"];
    var saida = {};
    var params = new URLSearchParams(location.search);
    var fbclidUrl = fbclidDaUrl();
    chaves.forEach(function (k) {
      var v = k === "fbclid" ? fbclidUrl : (params.get(k) || "");
      if (!v) { try { v = localStorage.getItem("ze_" + k) || ""; } catch (e) {} }
      if (v) {
        saida[k] = v;
        try { localStorage.setItem("ze_" + k, v); } catch (e) {}
      }
    });
    saida.fbcCorrigido = guardarFbc(fbclidUrl || saida.fbclid || "");
    return saida;
  }

  function contato() {
    try { return JSON.parse(localStorage.getItem("ze_contato") || "{}"); } catch (e) { return {}; }
  }
  function endereco() {
    try { return JSON.parse(localStorage.getItem("ze_endereco") || "{}"); } catch (e) { return {}; }
  }

  function eventoId(nome, extra) {
    if (nome === "purchase" && extra) return "purchase_" + extra;
    return nome + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  var pixel = {
    page_view: "PageView",
    view_content: "ViewContent",
    add_to_cart: "AddToCart",
    lead: "Lead",
    address: "AddPaymentInfo",
    initiate_checkout: "InitiateCheckout",
    purchase: "Purchase"
  };
  var pixels = ["4663567700636723", "4069268969910494", "3600466893465757"];

  function telefonePixel(valor) {
    var d = String(valor || "").replace(/\D/g, "");
    if (d.length < 10 || d.length > 13) return "";
    if (d.length <= 11) d = "55" + d;
    return d;
  }

  function dispararPixel(meta, custom, eventId, corpo) {
    var usuario = {};
    var tel = telefonePixel(corpo.telefone);
    var partes = String(corpo.nome || "").trim().split(/\s+/).filter(Boolean);
    if (tel) usuario.ph = tel;
    if (partes[0]) usuario.fn = partes[0];
    if (partes.length > 1) usuario.ln = partes[partes.length - 1];
    if (corpo.email) usuario.em = corpo.email;
    if (corpo.cidade) usuario.ct = corpo.cidade;
    if (corpo.estado) usuario.st = corpo.estado;
    var pronto = window.fbq && typeof window.fbq.callMethod === "function";
    if (pronto) {
      try {
        var temUsuario = Object.keys(usuario).length > 0;
        pixels.forEach(function (pixelId) {
          if (temUsuario) fbq("init", pixelId, usuario);
          fbq("trackSingle", pixelId, meta, custom, { eventID: eventId });
        });
      } catch (e) {}
      return;
    }
    if (!dispararPixel.fallback) {
      if (!dispararPixel.fila) dispararPixel.fila = [];
      dispararPixel.fila.push([meta, custom, eventId, corpo]);
      if (dispararPixel.esperando) return;
      dispararPixel.esperando = true;
      var tentativas = 0;
      var timer = setInterval(function () {
        tentativas += 1;
        var prontoAgora = window.fbq && typeof window.fbq.callMethod === "function";
        if (!prontoAgora && tentativas < 50) return;
        clearInterval(timer);
        dispararPixel.esperando = false;
        if (!prontoAgora) dispararPixel.fallback = true;
        var lote = dispararPixel.fila.splice(0, dispararPixel.fila.length);
        lote.forEach(function (item) {
          item[3].fbp = cookie("_fbp") || item[3].fbp;
          item[3].fbc = guardarFbc(fbclidDaUrl() || (item[3].utm && item[3].utm.fbclid) || "") || item[3].fbc;
          dispararPixel(item[0], item[1], item[2], item[3]);
        });
        dispararPixel.fallback = false;
      }, 100);
      return;
    }
    pixels.forEach(function (pixelId) {
      var q = [
        "id=" + encodeURIComponent(pixelId),
        "ev=" + encodeURIComponent(meta),
        "dl=" + encodeURIComponent(location.href),
        "rl=" + encodeURIComponent(document.referrer || ""),
        "if=false",
        "ts=" + Date.now(),
        "eid=" + encodeURIComponent(eventId),
        "cd[currency]=BRL"
      ];
      if (custom.value != null) q.push("cd[value]=" + encodeURIComponent(String(custom.value)));
      if (custom.num_items) q.push("cd[num_items]=" + encodeURIComponent(String(custom.num_items)));
      if (custom.content_ids) q.push("cd[content_ids]=" + encodeURIComponent(JSON.stringify(custom.content_ids)));
      if (corpo.fbp) q.push("fbp=" + encodeURIComponent(corpo.fbp));
      if (corpo.fbc) q.push("fbc=" + encodeURIComponent(corpo.fbc));
      var img = new Image();
      img.src = "https://www.facebook.com/tr/?" + q.join("&");
    });
  }

  function enviar(nome, dados) {
    dados = dados || {};
    var ct = contato();
    var end = endereco();
    var eventId = dados.eventId || eventoId(nome, dados.chargeId);
    var corpo = {
      name: nome,
      visitorId: id(),
      eventId: eventId,
      path: location.pathname + location.search,
      sourceUrl: location.href,
      label: dados.label || "",
      productId: dados.productId != null ? String(dados.productId) : "",
      value: dados.value != null ? Number(dados.value) : null,
      numItems: dados.numItems != null ? Number(dados.numItems) : null,
      chargeId: dados.chargeId || "",
      nome: dados.nome || ct.nome || "",
      telefone: dados.telefone || ct.tel || "",
      email: dados.email || ct.email || "",
      documento: dados.documento || ct.cpf || ct.documento || "",
      cep: dados.cep || end.cep || "",
      rua: dados.rua || end.rua || "",
      numero: dados.numero || end.numero || "",
      complemento: dados.complemento || end.compl || end.complemento || "",
      bairro: dados.bairro || end.bairro || "",
      cidade: dados.cidade || end.cidade || "",
      estado: dados.estado || end.estado || "",
      utm: utm(),
      dados: JSON.stringify({
        nome: dados.nome || ct.nome || "",
        telefone: dados.telefone || ct.tel || "",
        email: dados.email || ct.email || "",
        documento: dados.documento || ct.cpf || ct.documento || "",
        cep: dados.cep || end.cep || "",
        rua: dados.rua || end.rua || "",
        numero: dados.numero || end.numero || "",
        complemento: dados.complemento || end.compl || "",
        bairro: dados.bairro || end.bairro || "",
        cidade: dados.cidade || end.cidade || "",
        estado: dados.estado || end.estado || ""
      }),
      fbp: cookie("_fbp"),
      fbc: guardarFbc((utm && utm.fbclid) || fbclidDaUrl() || "")
    };
    if (nome === "initiate_checkout" && corpo.chargeId) {
      window.__zeIc = window.__zeIc || {};
      if (window.__zeIc[corpo.chargeId]) return;
      window.__zeIc[corpo.chargeId] = true;
    }
    if (nome === "purchase" && corpo.chargeId) {
      window.__zePurchase = window.__zePurchase || {};
      if (window.__zePurchase[corpo.chargeId]) return;
      window.__zePurchase[corpo.chargeId] = true;
    }
    if ((nome === "initiate_checkout" || nome === "purchase") && window.CarrinhoData) {
      var carrinho = CarrinhoData.get();
      var ids = (carrinho.items || []).map(function (item) { return String(item.id); }).filter(Boolean).slice(0, 20);
      if (!corpo.productId && ids.length) corpo.productId = ids[0];
      if (!corpo.numItems) corpo.numItems = CarrinhoData.totalItens() || ids.length || 1;
      if (corpo.value == null || isNaN(corpo.value)) corpo.value = CarrinhoData.totalValor();
      corpo.contentIds = ids;
    }
    corpo.fbp = cookie("_fbp") || corpo.fbp;
    corpo.fbc = guardarFbc((corpo.utm && corpo.utm.fbclid) || fbclidDaUrl() || "") || corpo.fbc;
    var meta = pixel[nome];
    if (meta) {
      var custom = { currency: "BRL" };
      if (corpo.value != null && !isNaN(corpo.value)) custom.value = Math.round(corpo.value * 100) / 100;
      if (corpo.numItems) custom.num_items = corpo.numItems;
      var idsEvento = corpo.contentIds && corpo.contentIds.length ? corpo.contentIds : (corpo.productId ? [corpo.productId] : null);
      if (idsEvento) {
        custom.content_ids = idsEvento;
        custom.content_type = "product";
        custom.contents = idsEvento.map(function (itemId) { return { id: itemId, quantity: 1 }; });
        if (corpo.label) custom.content_name = corpo.label;
      }
      dispararPixel(meta, custom, eventId, corpo);
    }
    function mandarServidor() {
      corpo.fbp = cookie("_fbp") || corpo.fbp;
      corpo.fbc = guardarFbc((corpo.utm && corpo.utm.fbclid) || fbclidDaUrl() || "") || corpo.fbc;
      try {
        fetch("/api/track", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(corpo),
          keepalive: true
        }).catch(function () {});
      } catch (e) {}
    }
    if (meta && !(window.fbq && typeof window.fbq.callMethod === "function") && !cookie("_fbp")) {
      var esperaServidor = 0;
      var timerServidor = setInterval(function () {
        esperaServidor += 1;
        if ((window.fbq && typeof window.fbq.callMethod === "function") || cookie("_fbp") || esperaServidor >= 50) {
          clearInterval(timerServidor);
          mandarServidor();
        }
      }, 100);
    } else {
      mandarServidor();
    }
  }

  window.ZeTrack = { event: enviar, visitorId: id };
  window.addEventListener("pix:pago", function (ev) {
    var detalhe = ev && ev.detail || {};
    if (!detalhe.id) return;
    enviar("purchase", { chargeId: detalhe.id, value: Number(detalhe.amount) / 100, eventId: "purchase_" + detalhe.id, label: "PIX pago" });
  });

  var original = window.fetch;
  if (typeof original === "function") {
    window.fetch = function (entrada, init) {
      return original.apply(this, arguments).then(function (resposta) {
        var url = typeof entrada === "string" ? entrada : (entrada && entrada.url) || "";
        if (url.indexOf("/api/status-pix") >= 0) {
          resposta.clone().json().then(function (data) {
            if (!data || !data.id || data.status !== "paid") return;
            enviar("purchase", { chargeId: data.id, value: Number(data.amount) / 100, eventId: "purchase_" + data.id, label: "PIX pago" });
          }).catch(function () {});
        }
        return resposta;
      });
    };
  }

  function pagina() {
    var arquivo = (path.split("/").pop() || "index.html").toLowerCase().replace(/\.html$/, "");
    enviar("page_view", { label: document.title || arquivo });
    if (arquivo === "produto") {
      var produtoId = new URLSearchParams(location.search).get("id") || "";
      setTimeout(function () {
        var produto = (window.PRODUTOS || []).filter(function (p) { return String(p.id) === String(produtoId); })[0];
        enviar("view_content", {
          productId: produtoId,
          label: produto ? produto.nome : document.title,
          value: produto ? produto.preco : null
        });
      }, 400);
    }
    if (arquivo === "carrinho") enviar("view_cart", { label: "Carrinho" });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ligar);
  else ligar();

  function ligar() {
    pagina();
    if (window.CarrinhoData && !CarrinhoData._zeTrack) {
      CarrinhoData._zeTrack = true;
      var adicionar = CarrinhoData.adicionar;
      CarrinhoData.adicionar = function (produto, quantidade) {
        var resultado = adicionar.apply(this, arguments);
        if (produto) {
          enviar("add_to_cart", {
            productId: produto.id,
            label: produto.nome,
            value: Number(produto.preco) * (quantidade || 1)
          });
        }
        return resultado;
      };
    }
    var gravar = localStorage.setItem.bind(localStorage);
    localStorage.setItem = function (chave, valor) {
      gravar(chave, valor);
      if (chave === "ze_contato") {
        try {
          var ct = JSON.parse(valor || "{}");
          if (ct.tel) {
            var marcaLead = "ze_lead_" + String(ct.tel).replace(/\D/g, "");
            var jaLead = "";
            try { jaLead = sessionStorage.getItem(marcaLead) || ""; } catch (e2) {}
            if (!jaLead) {
              try { sessionStorage.setItem(marcaLead, "1"); } catch (e3) {}
              enviar("lead", { nome: ct.nome || "", telefone: ct.tel, label: "Contato" });
            }
          }
        } catch (e) {}
      }
      if (chave === "ze_endereco") {
        try {
          var end = JSON.parse(valor || "{}");
          if (end.cidade || end.cep) enviar("address", {
            cidade: end.cidade || "",
            estado: end.estado || "",
            cep: end.cep || "",
            rua: end.rua || "",
            numero: end.numero || "",
            complemento: end.compl || "",
            bairro: end.bairro || "",
            label: end.cidade || end.cep || "Endereço"
          });
        } catch (e) {}
      }
    };
    var ultimo = 0;
    document.addEventListener("click", function (ev) {
      var alvo = ev.target && ev.target.closest ? ev.target.closest("a, button") : null;
      if (!alvo) return;
      var texto = (alvo.innerText || alvo.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!texto) return;
      var agora = Date.now();
      if (agora - ultimo < 400) return;
      ultimo = agora;
      enviar("click", { label: texto });
    }, true);
  }
})();
