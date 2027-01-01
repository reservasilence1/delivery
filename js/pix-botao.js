/*
 * PIX plug and play. Arquivo independente; não coloque chaves secretas aqui.
 * <script src="js/pix-botao.js" data-botao="#finalizar" data-total-seletor="#total"><\/script>
 * PIX_BOTAO_CONFIG aceita os mesmos nomes em camelCase (totalSeletor, carrinhoChave...).
 * Atributos da tag têm prioridade sobre PIX_BOTAO_CONFIG.
 * getTotal() devolve reais; use unidade "centavos" para valores em centavos.
 */
(function (global) {
  "use strict";
  if (global.PixBotao) return;

  var doc = global.document;
  var tag = doc.currentScript;
  var external = global.PIX_BOTAO_CONFIG || {};
  var P = "pixbotao-pbx-";
  var WHOLE = "Esta loja aceita somente valores inteiros em reais, sem centavos. Ajuste o carrinho para continuar.";

  function camel(name) {
    return name.replace(/-([a-z])/g, function (_, c) { return c.toUpperCase(); });
  }
  function cfg(name, fallback) {
    if (tag && tag.hasAttribute("data-" + name)) return tag.getAttribute("data-" + name);
    var keys = [camel(name), name, "data-" + name];
    for (var i = 0; i < keys.length; i++) {
      if (Object.prototype.hasOwnProperty.call(external, keys[i])) return external[keys[i]];
    }
    return fallback;
  }
  function enabled(value) {
    return value !== false && String(value).toLowerCase() !== "false" && String(value) !== "0";
  }

  var mode = String(cfg("modo", "valor")).toLowerCase();
  var buttonSelector = cfg("botao", "");
  var autoButton = !buttonSelector && !cfg("gatilho-texto", "");
  var triggerText = cfg("gatilho-texto", buttonSelector ? "" : "gerar pix|pagar com pix|finalizar|finalizar pedido|pagar|concluir pedido|comprar");
  var debug = enabled(cfg("debug", false)) || /[?&]pixdebug=1(?:&|$)/.test(global.location.search || "");
  var detected = { button: null, total: null };
  var currentTrigger = null;
  var totalSelector = cfg("total-seletor", "");
  var cartKey = cfg("carrinho-chave", "");
  var unit = String(cfg("unidade", "reais")).toLowerCase();
  var endpoint = cfg("endpoint", "/api/criar-pix");
  var statusEndpoint = cfg("status-endpoint", "/api/status-pix");
  var successUrl = cfg("sucesso-url", "");
  var intercept = enabled(cfg("interceptar", true));

  var session = null;
  var attempt = null;
  var overlay = null;
  var dialog = null;
  var previousFocus = null;

  function has(obj, key) {
    return obj !== null && obj !== undefined && Object.prototype.hasOwnProperty.call(Object(obj), key);
  }
  function list(value) {
    return Array.prototype.slice.call(value || []);
  }
  function normalize(value) {
    var s = String(value == null ? "" : value).toLowerCase();
    if (s.normalize) s = s.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    return s.replace(/[^a-z0-9]+/g, " ").trim();
  }
  function compact(value) {
    return normalize(value).replace(/ /g, "");
  }
  var originalFetch = global.fetch;
  var OWN = typeof global.Symbol === "function" ? global.Symbol("pix-botao") : "__pixBotaoOwn";
  var defaultButtons = '#c-btn-pagar, .c-pagar-btn, #btn-pagar, .btn-pagar, [onclick*="iniciarPagamento"]';
  var legacyContext = null;
  var lastEarly = 0;
  var lastEarlyTrigger = null;
  var earlyGesture = false;

  function matches(el, selector) {
    if (!el || el.nodeType !== 1 || !selector) return false;
    try {
      var fn = el.matches || el.webkitMatchesSelector || el.msMatchesSelector;
      return !!fn.call(el, selector);
    } catch (_) {
      return false;
    }
  }
  function query(selector, root) {
    if (!selector) return null;
    if (typeof selector !== "string") return selector.nodeType === 1 ? selector : null;
    try { return (root || doc).querySelector(selector); } catch (_) { return null; }
  }
  function parent(el) {
    if (!el) return null;
    return el.parentElement || (el.parentNode && el.parentNode.nodeType === 1 ? el.parentNode : null) || el.host || null;
  }
  function inModal(el) {
    while (el) {
      if (el === overlay) return true;
      el = parent(el);
    }
    return false;
  }
  function el(name, cls, text) {
    var node = doc.createElement(name);
    node.className = P + cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }
  function button(text, handler, primary) {
    var b = el("button", "button" + (primary ? " " + P + "primary" : ""), text);
    b.type = "button";
    b.addEventListener("click", handler);
    return b;
  }

  function parseMoney(value, unitName) {
    var n;
    if (typeof value === "number") {
      n = value;
    } else {
      var s = String(value == null ? "" : value).replace(/\u00a0/g, " ").trim();
      s = s.replace(/^R\$\s*/i, "").replace(/\s/g, "");
      if (!/^[0-9.,]+$/.test(s)) return NaN;
      if (s.indexOf(",") >= 0 && s.indexOf(".") >= 0) {
        if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
          if (!/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(s)) return NaN;
          s = s.replace(/\./g, "").replace(",", ".");
        } else {
          if (!/^\d{1,3}(,\d{3})+\.\d{1,2}$/.test(s)) return NaN;
          s = s.replace(/,/g, "");
        }
      } else if (s.indexOf(",") >= 0) {
        if (!/^\d+,\d{1,2}$/.test(s)) {
          if (!/^\d{1,3}(,\d{3})+$/.test(s)) return NaN;
          s = s.replace(/,/g, "");
        } else s = s.replace(",", ".");
      } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
        s = s.replace(/\./g, "");
      } else if (!/^\d+(\.\d+)?$/.test(s)) {
        return NaN;
      }
      n = Number(s);
    }
    if (typeof n !== "number" || !isFinite(n) || n < 0) return NaN;
    var cents = unitName === "centavos" ? n : n * 100;
    var rounded = Math.round(cents);
    if (Math.abs(cents - rounded) > 0.000001 || !isFinite(rounded) || Math.floor(rounded) !== rounded) return NaN;
    return rounded;
  }

  function displayedMoney(node) {
    var raw;
    if (node.hasAttribute("data-valor")) raw = node.getAttribute("data-valor");
    else if (/^(INPUT|SELECT|TEXTAREA|OUTPUT)$/.test(node.tagName) && node.value !== undefined) raw = node.value;
    else raw = node.textContent;
    raw = String(raw || "").trim();
    if (unit !== "reais" && unit !== "centavos") throw new Error("Unidade de preço inválida.");
    var negative = /(^|[^\d])-\s*(R\$)?\s*\d|R\$\s*-\s*\d/.test(raw);
    if (negative) throw new Error("Não foi possível ler o valor do pedido.");
    var direct = parseMoney(raw, unit);
    if (isFinite(direct)) return direct;
    var currency = raw.match(/R\$\s*([0-9]+(?:[.,][0-9]+)*)/g);
    if (currency && currency.length) return parseMoney(currency[currency.length - 1], unit);
    var nums = raw.match(/[0-9]+(?:[.,][0-9]+)*/g);
    if (nums && nums.length === 1) return parseMoney(nums[0], unit);
    return NaN;
  }

  function field(item, mapped, names) {
    if (mapped) {
      var parts = String(mapped).split(".");
      var value = item;
      for (var i = 0; i < parts.length; i++) {
        if (!has(value, parts[i])) return undefined;
        value = value[parts[i]];
      }
      return value;
    }
    for (var j = 0; j < names.length; j++) {
      if (has(item, names[j]) && item[names[j]] !== undefined && item[names[j]] !== null) return item[names[j]];
    }
    return undefined;
  }

  function cartItems(value, depth) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== "object" || depth > 3) return null;
    var keys = ["items", "itens", "carrinho", "cart", "produtos", "products", "state"];
    for (var i = 0; i < keys.length; i++) {
      if (has(value, keys[i])) {
        var found = cartItems(value[keys[i]], depth + 1);
        if (found) return found;
      }
    }
    return null;
  }

  function storageKeys() {
    if (cartKey) return [cartKey];
    var keys = [];
    try {
      var storage = global.localStorage;
      for (var i = 0; i < storage.length; i++) {
        var key = storage.key(i);
        if (key && /carrinho|cart/i.test(normalize(key))) keys.push(key);
      }
    } catch (_) {}
    keys.sort(function (a, b) {
      function priority(k) { return k === "carrinho" ? 0 : k === "cart" ? 1 : 2; }
      return priority(a) - priority(b);
    });
    return keys;
  }

  function cartFromStorage(key) {
    var raw;
    try { raw = global.localStorage.getItem(key); }
    catch (_) { throw new Error("Não foi possível ler o carrinho neste navegador."); }
    if (!raw) throw new Error("Seu carrinho está vazio ou o valor do pedido não foi encontrado.");
    var parsed;
    try { parsed = JSON.parse(raw); }
    catch (_) { throw new Error("Não foi possível ler o carrinho."); }
    var items = cartItems(parsed, 0);
    if (!items) throw new Error("Não foi possível ler o formato do carrinho.");
    if (!items.length) throw new Error("Seu carrinho está vazio.");
    return items;
  }

  function readCart() {
    if (typeof external.getItens === "function") {
      var direct = cartItems(external.getItens(), 0);
      if (!direct || !direct.length) throw new Error("Seu carrinho está vazio.");
      return direct;
    }
    var keys = storageKeys(), lastError = null;
    for (var i = 0; i < keys.length; i++) {
      try {
        var items = cartFromStorage(keys[i]);
        detected.cart = keys[i];
        return items;
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error("Seu carrinho está vazio ou o valor do pedido não foi encontrado.");
  }

  function checkUnit() {
    if (unit !== "reais" && unit !== "centavos") throw new Error("Unidade de preço inválida.");
  }

  function quantity(item) {
    var mapping = cfg("campo-qtd", "");
    var q = field(item, mapping, ["quantidade", "qty", "quantity"]);
    if (q === undefined && !mapping) q = 1;
    if (typeof q === "string" && /^\d+$/.test(q.trim())) q = Number(q);
    if (typeof q !== "number" || !isFinite(q) || Math.floor(q) !== q || q < 1) {
      throw new Error("O carrinho contém uma quantidade inválida.");
    }
    return q;
  }

  function sumCart(items) {
    var total = 0;
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (!item || typeof item !== "object") throw new Error("O carrinho contém um item inválido.");
      var price = field(item, cfg("campo-preco", ""), ["preco", "price", "valor"]);
      if (price === undefined && !cfg("campo-preco", "") && item.produto && typeof item.produto === "object") {
        price = field(item.produto, "", ["preco", "price", "valor"]);
      }
      if (price === undefined && !cfg("campo-preco", "") && item.product && typeof item.product === "object") {
        price = field(item.product, "", ["preco", "price", "valor"]);
      }
      var cents = parseMoney(price, unit);
      if (!isFinite(cents)) throw new Error("O carrinho contém um item sem preço válido.");
      total += cents * quantity(item);
    }
    return total;
  }

  function cartTotal() {
    checkUnit();
    if (typeof external.getItens === "function") return sumCart(readCart());
    var keys = storageKeys(), lastError = null;
    for (var i = 0; i < keys.length; i++) {
      try {
        var total = validAmount(sumCart(cartFromStorage(keys[i])));
        detected.cart = keys[i];
        return total;
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error("Seu carrinho está vazio ou o valor do pedido não foi encontrado.");
  }

  function visible(node) {
    if (!node || node.nodeType !== 1 || inModal(node)) return false;
    var n = node;
    while (n && n.nodeType === 1) {
      if (n.hidden || n.hasAttribute("hidden") || n.getAttribute("aria-hidden") === "true") return false;
      if (/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(n.tagName)) return false;
      var style = global.getComputedStyle ? global.getComputedStyle(n) : n.style;
      if (style && (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse")) return false;
      n = parent(n);
    }
    return true;
  }

  function textOf(node) {
    if (!node) return "";
    if (/^(INPUT|OUTPUT)$/.test(node.tagName) && node.value !== undefined) return String(node.value || "");
    return String(node.textContent || "");
  }

  function currencies(text) {
    var re = /R\$\s*(-?\s*[0-9]+(?:[.,][0-9]+)*)/gi;
    var out = [], m;
    while ((m = re.exec(String(text || ""))) !== null) {
      var before = String(text).slice(Math.max(0, m.index - 2), m.index);
      var value = parseMoney(m[1], "reais");
      if (/-\s*$/.test(before)) value = NaN;
      if (isFinite(value) && value > 0) out.push(value);
    }
    return out;
  }

  function currencyElement(root, amount) {
    var best = root;
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < best.children.length; i++) {
        var child = best.children[i];
        if (!visible(child)) continue;
        var vals = currencies(textOf(child));
        if (vals.indexOf(amount) >= 0) { best = child; changed = true; break; }
      }
    }
    return best;
  }

  function isTotalLabel(text) {
    var t = normalize(text);
    if (!t || /\bsub\s*total\b|\bsubtotal\b/.test(t)) return false;
    if (t.length > 100) return false;
    return /^(total|valor total|preco total|o total|seu total|total geral)(\s|$)/.test(t) ||
      /^.{0,20}\btotal (a pagar|do pedido|da compra|geral)(\s|$)/.test(t);
  }

  function distance(a, b) {
    if (!a || !b) return 100;
    var ancestors = [];
    var n = a;
    while (n) { ancestors.push(n); n = parent(n); }
    n = b;
    var count = 0;
    while (n) {
      var index = ancestors.indexOf(n);
      if (index >= 0) return index + count;
      n = parent(n);
      count++;
    }
    return 100;
  }

  function labeledTotal(trigger) {
    if (!doc.body) return null;
    var nodes = list(doc.body.querySelectorAll("*"));
    var candidates = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var text = textOf(node).trim();
      if (!text || text.length > 150) continue;
      // Use o elemento que contém diretamente o texto do rótulo.
      var own = "";
      for (var c = 0; c < node.childNodes.length; c++) {
        if (node.childNodes[c].nodeType === 3) own += node.childNodes[c].nodeValue + " ";
      }
      if (!isTotalLabel(own.trim() || (node.children.length === 0 ? text : ""))) {
        // <div><span>Total</span>...</div> é tratado pelo próprio span.
        continue;
      }
      if (!visible(node)) continue;

      var found = null;
      var match = own.match(/total/i) || text.match(/total/i);
      var index = text.search(/total/i);
      var after = index >= 0 ? text.slice(index) : text;
      var values = currencies(after);
      if (values.length) {
        found = { amount: values[0], element: currencyElement(node, values[0]) };
      }

      // Descende primeiro dentro do próprio elemento do rótulo.
      if (!found) {
        for (var d = 0; d < node.children.length && !found; d++) {
          if (!visible(node.children[d])) continue;
          values = currencies(textOf(node.children[d]));
          if (values.length) found = { amount: values[0], element: currencyElement(node.children[d], values[0]) };
        }
      }

      var current = node;
      for (var level = 0; level < 3 && !found && current && current !== doc.body; level++) {
        var sibling = current.nextElementSibling;
        for (var step = 0; sibling && step < 2 && !found; step++, sibling = sibling.nextElementSibling) {
          if (!visible(sibling)) continue;
          var siblingText = textOf(sibling).trim();
          if (/\bsubtotal\b|\bfrete\b|\bdesconto\b|\btotal\b/.test(normalize(siblingText)) && !isTotalLabel(siblingText)) break;
          values = currencies(siblingText);
          if (values.length) {
            found = { amount: values[0], element: currencyElement(sibling, values[0]) };
            break;
          }
          if (siblingText.length > 0) break;
        }
        if (found) break;
        var up = parent(current);
        if (!up || up === doc.body) break;
        // Não use um ancestral grande com vários produtos.
        var upText = textOf(up).trim();
        if (upText.length > 120 || currencies(upText).length > 1) break;
        if (isTotalLabel(upText)) {
          values = currencies(upText);
          if (values.length) {
            found = { amount: values[0], element: currencyElement(up, values[0]) };
            break;
          }
        }
        current = up;
      }
      if (found && match) {
        var label = normalize(own || text);
        found.priority = /total (a pagar|geral|final)|valor total/.test(label) ? 0 : 1;
        found.distance = distance(trigger, node);
        found.source = "rótulo total";
        candidates.push(found);
      }
    }
    candidates.sort(function (a, b) {
      return (a.distance - b.distance) || (a.priority - b.priority);
    });
    // O total final tem precedência sobre outros totais quando está explicitamente identificado.
    var explicit = candidates.filter(function (x) { return x.priority === 0; });
    return explicit.length ? explicit[0] : (candidates[0] || null);
  }

  function checkoutContainers(trigger) {
    if (!doc.body) return [];
    var nodes = list(doc.body.querySelectorAll("*"));
    var out = [];
    var re = /checkout|carrinho|cart|resumo|summary|order-summary|pedido/i;
    nodes.forEach(function (node) {
      var id = [node.id, typeof node.className === "string" ? node.className : "", node.getAttribute("aria-label") || ""].join(" ");
      if (re.test(id) && visible(node)) out.push(node);
    });
    var form = trigger && (trigger.form || closest(trigger, "form"));
    if (form && out.indexOf(form) < 0) out.push(form);
    out.sort(function (a, b) { return distance(trigger, a) - distance(trigger, b); });
    return out;
  }

  function autoTotal(trigger) {
    var labeled = labeledTotal(trigger);
    if (labeled) return labeled;
    var containers = checkoutContainers(trigger);
    var selected = [];
    for (var c = 0; c < containers.length; c++) {
      if (trigger && containers[c].contains(trigger)) {
        selected = [containers[c]];
        break;
      }
    }
    if (!selected.length) selected = containers;
    var best = null;
    selected.forEach(function (container) {
      var elements = [container].concat(list(container.querySelectorAll("*")));
      elements.forEach(function (node) {
        if (!visible(node) || closest(node, "del,s,strike")) return;
        var vals = currencies(textOf(node));
        // Evita preços riscados dentro de um elemento pai.
        if (node.querySelector && node.querySelector("del,s,strike")) {
          vals = [];
          for (var j = 0; j < node.childNodes.length; j++) {
            if (node.childNodes[j].nodeType === 3) vals = vals.concat(currencies(node.childNodes[j].nodeValue));
          }
        }
        vals.forEach(function (value) {
          if (!best || value > best.amount) {
            best = { amount: value, element: currencyElement(node, value), source: "maior valor do carrinho ou resumo" };
          }
        });
      });
    });
    if (best) return best;
    detected.cart = null;
    try {
      var total = cartTotal();
      if (total > 0) return { amount: total, element: null, source: "localStorage:" + detected.cart };
    } catch (_) {}
    return null;
  }

  function warnMissing() {
    if (global.console && global.console.warn) {
      global.console.warn("[PixBotao] Não foi possível identificar o total do pedido. O clique original foi mantido. " +
        "Configure data-total-seletor=\"#total\", data-carrinho-chave=\"carrinho\" ou window.PIX_BOTAO_CONFIG.getTotal(). " +
        "Para escolher outro botão, use data-botao=\"#seu-botao\" ou data-gatilho-texto=\"Gerar PIX|Finalizar|Pagar\".");
    }
  }

  function validAmount(amount) {
    if (typeof amount !== "number" || !isFinite(amount) || Math.floor(amount) !== amount || amount <= 0) {
      throw new Error("Não foi possível ler o valor do pedido. Feche esta janela e confira o carrinho.");
    }
    return amount;
  }

  function order(snapshot) {
    checkUnit();
    if (mode === "itens" && snapshot && snapshot.legacyValue) {
      return global.Promise.resolve(snapshot).then(function (v) { return { amount: validAmount(v.amount) }; });
    }
    if (mode === "itens") {
      var items = readCart();
      var merged = [];
      var byId = Object.create ? Object.create(null) : {};
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!item || typeof item !== "object") throw new Error("O carrinho contém um item inválido.");
        var id = field(item, cfg("campo-id", ""), ["id", "codigo", "sku", "productId"]);
        var q = field(item, cfg("campo-qtd", ""), ["quantidade", "qty", "quantity"]);
        if (q === undefined && !cfg("campo-qtd", "")) q = 1;
        if (typeof q === "string" && /^\d+$/.test(q.trim())) q = Number(q);
        if (typeof id === "number") id = String(id);
        if (typeof id !== "string" || !id.trim()) throw new Error("O carrinho contém um item sem código.");
        if (typeof q !== "number" || !isFinite(q) || Math.floor(q) !== q || q < 1) {
          throw new Error("O carrinho contém uma quantidade inválida.");
        }
        var key = "i" + id;
        if (byId[key]) byId[key].qty += q;
        else {
          byId[key] = { id: id, qty: q };
          merged.push(byId[key]);
        }
      }
      return global.Promise.resolve({ items: merged });
    }
    if (mode !== "valor") throw new Error("Modo de pagamento inválido.");
    var result;
    if (snapshot && snapshot.legacyAmount) {
      detected.total = snapshot;
      result = snapshot.amount;
    } else if (typeof external.getTotal === "function") {
      result = global.Promise.resolve(external.getTotal()).then(function (v) {
        return parseMoney(typeof v === "string" ? v : Number(v), unit);
      });
    } else if (totalSelector) {
      var node = query(totalSelector);
      if (!node) throw new Error("Não foi possível encontrar o valor do pedido na página.");
      result = displayedMoney(node);
    } else if (cartKey) {
      result = cartTotal();
    } else {
      var automatic = snapshot || autoTotal(currentTrigger);
      detected.total = automatic;
      if (!automatic) throw new Error("Não foi possível identificar o total do pedido.");
      result = automatic.amount;
    }
    return global.Promise.resolve(result).then(function (amount) {
      validAmount(amount);
      amount = Math.ceil(amount / 100) * 100;
      return { amount: amount };
    });
  }

  var aliases = {
    name: ["name", "nome", "nomecompleto", "fullname", "customername", "clientenome", "nomecliente", "nomedocliente", "nomecomprador", "nomedocomprador", "cliente", "customer", "seunome", "billingname", "leadnome", "nomelead", "nomedolead"],
    email: ["email", "emailcliente", "clientemail", "customeremail", "emailcomprador", "seuemail", "billingemail", "correioeletronico"],
    document: ["cpf", "cnpj", "cpfcnpj", "cnpjcpf", "document", "documento", "documentoCliente", "documentocliente", "cpfcliente", "cpfdocliente", "customerdocument", "customercpf", "cpfcnpjcliente", "billingcpf", "taxid"],
    phone: ["telefone", "tel", "celular", "phone", "phonenumber", "telephone", "whatsapp", "fone", "telefonecliente", "customerphone", "customertelefone", "mobile"]
  };

  function autoCustomer(kind, form) {
    var fields = list(doc.querySelectorAll("input"));
    var best = null;
    var bestScore = 0;
    for (var i = 0; i < fields.length; i++) {
      var input = fields[i];
      if (inModal(input) || input.disabled) continue;
      var type = String(input.getAttribute("type") || "text").toLowerCase();
      if (["checkbox", "radio", "password", "submit", "button", "file", "reset", "image", "search"].indexOf(type) >= 0) continue;
      var value = String(input.value || "").trim();
      if (!value) continue;
      var score = 0;
      var attrs = [input.getAttribute("name"), input.id, input.getAttribute("autocomplete")];
      var autocomplete = String(input.getAttribute("autocomplete") || "").trim().split(/\s+/);
      if (autocomplete.length > 1) attrs.push(autocomplete[autocomplete.length - 1]);
      for (var j = 0; j < attrs.length; j++) {
        if (attrs[j] && aliases[kind].map(compact).indexOf(compact(attrs[j])) >= 0) score = Math.max(score, 6);
      }
      if (!score) {
        if (kind === "email" && type === "email") score = 4;
        if (kind === "phone" && type === "tel") score = 4;
      }
      if (!score && input.labels) {
        for (var k = 0; k < input.labels.length; k++) {
          if (aliases[kind].map(compact).indexOf(compact(input.labels[k].textContent)) >= 0) score = 3;
        }
      }
      if (!score && input.placeholder && aliases[kind].map(compact).indexOf(compact(input.placeholder)) >= 0) score = 2;
      if (score && form && input.form === form) score += 1;
      if (score > bestScore) { best = value; bestScore = score; }
    }
    return best || "";
  }

  function readCustomer(s) {
    function collect(custom) {
      var c = custom || {};
      var defs = [
        ["name", "nome-seletor"],
        ["email", "email-seletor"],
        ["document", "cpf-seletor"],
        ["phone", "telefone-seletor"]
      ];
      var out = {};
      defs.forEach(function (d) {
        var kind = d[0];
        var selector = cfg(d[1], "");
        var value;
        if (has(c, kind)) value = c[kind];
        else if (selector) {
          var found = query(selector);
          value = found ? (found.value !== undefined ? found.value : found.textContent) : "";
        } else value = autoCustomer(kind, s.form);
        out[kind] = String(value == null ? "" : value).trim();
        if (kind !== "phone") {
          var sources = [value !== null && typeof value === "object" ? "" : out[kind]];
          if (has(c, kind)) {
            var selected = selector ? query(selector) : null;
            if (selector) sources.push(selected ? scalarText(selected.value !== undefined ? selected.value : selected.textContent) : "");
            else sources.push(autoCustomer(kind, s.form));
          }
          s.customerSources[kind] = sources;
        }
      });
      return out;
    }
    if (typeof external.getCliente === "function") return global.Promise.resolve(external.getCliente()).then(collect);
    return global.Promise.resolve(collect(external.cliente || null));
  }

  function validCpf(value) {
    var raw = String(value == null ? "" : value).trim();
    if (!/^[0-9.\-\s]+$/.test(raw)) return false;
    var d = raw.replace(/\D/g, "");
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    for (var size = 9; size <= 10; size++) {
      var sum = 0;
      for (var i = 0; i < size; i++) sum += Number(d.charAt(i)) * (size + 1 - i);
      var digit = (sum * 10) % 11;
      if (digit === 10) digit = 0;
      if (digit !== Number(d.charAt(size))) return false;
    }
    return true;
  }

  function validCnpj(value) {
    var raw = String(value == null ? "" : value).trim();
    if (!/^[0-9./\-\s]+$/.test(raw)) return false;
    var d = raw.replace(/\D/g, "");
    if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
    for (var size = 12; size <= 13; size++) {
      var sum = 0;
      for (var i = 0; i < size; i++) {
        var weight = ((size - 1 - i) % 8) + 2;
        sum += Number(d.charAt(i)) * weight;
      }
      var rest = sum % 11;
      var digit = rest < 2 ? 0 : 11 - rest;
      if (digit !== Number(d.charAt(size))) return false;
    }
    return true;
  }

  function maskDocument(value) {
    var d = String(value || "").replace(/\D/g, "").slice(0, 14);
    if (d.length > 11) {
      return d.slice(0, 2) + "." + d.slice(2, 5) + "." + d.slice(5, 8) +
        (d.length > 8 ? "/" + d.slice(8, 12) : "") +
        (d.length > 12 ? "-" + d.slice(12, 14) : "");
    }
    var out = d.slice(0, 3);
    if (d.length > 3) out += "." + d.slice(3, 6);
    if (d.length > 6) out += "." + d.slice(6, 9);
    if (d.length > 9) out += "-" + d.slice(9, 11);
    return out;
  }

  function missing(c) {
    var out = [];
    if (!c.name || !String(c.name).trim()) out.push("name");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email || "")) out.push("email");
    if (!validCpf(c.document) && !validCnpj(c.document)) out.push("document");
    return out;
  }

  var askName = String(cfg("pedir-nome", false)).toLowerCase() === "true";
  var askEmail = String(cfg("pedir-email", false)).toLowerCase() === "true";
  var generatedEmail = "";

  var storedKeys = {
    name: ["nome", "name", "cliente_nome", "lead_nome", "nome_completo", "fullName", "nome_cliente", "customer_name"],
    email: ["email", "e-mail", "cliente_email", "lead_email", "email_cliente", "customer_email"],
    document: ["cpf", "cnpj", "cpf_cnpj", "cpfcnpj", "documento", "document", "cliente_cpf", "lead_cpf", "cpf_cliente", "cliente_documento", "customer_document"]
  };
  var storedObjects = ["cliente", "lead", "customer", "dadosCliente"];

  function scalarText(value) {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && isFinite(value)) return String(value);
    return "";
  }
  function validEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value || "");
  }
  function validCustomerValue(kind, value) {
    if (!value) return false;
    if (kind === "email") return validEmail(value);
    if (kind === "document") return validCpf(value) || validCnpj(value);
    return !!String(value).trim();
  }
  function objectCustomer(obj, kind) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    var result = [];
    var names = storedKeys[kind].concat(kind === "name" ?
      ["nomeDoCliente", "nome_comprador", "customerName", "seunome"] : []);
    var wanted = names.map(compact);
    Object.keys(obj).forEach(function (key) {
      if (wanted.indexOf(compact(key)) >= 0) {
        var value = scalarText(obj[key]);
        if (value) result.push(value);
      }
    });
    return result;
  }
  function storedCustomer(kind) {
    var result = [];
    ["sessionStorage", "localStorage"].forEach(function (storageName) {
      var storage;
      try { storage = global[storageName]; } catch (_) { return; }
      if (!storage) return;
      function readKey(key, isObjectKey) {
        try {
          var raw = storage.getItem(key);
          if (raw === null || raw === undefined || raw === "") return;
          var parsed, isJson = false;
          try { parsed = JSON.parse(raw); isJson = true; } catch (_) {}
          if (isJson && parsed && typeof parsed === "object") {
            result = result.concat(objectCustomer(parsed, kind));
          } else if (isObjectKey) {
            if (kind === "name") {
              var name = isJson ? (typeof parsed === "string" ? parsed.trim() : "") : String(raw).trim();
              if (name) result.push(name);
            }
          } else {
            var value = isJson && typeof parsed === 'string' ? parsed.trim() : String(raw).trim();
            if (value) result.push(value);
          }
        } catch (_) {}
      }
      storedKeys[kind].forEach(function (key) { readKey(key, false); });
      storedObjects.forEach(function (key) { readKey(key, true); });
    });
    return result;
  }

  function emailDomain(value) {
    var d = String(value == null ? "" : value).trim().toLowerCase();
    // O pix-hub limita o e-mail a 160 caracteres; cliente12345678@ ocupa 16.
    if (!d || d.length > 144) return "";
    var labels = d.split(".");
    if (labels.length < 2) return "";
    for (var i = 0; i < labels.length; i++) {
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(labels[i])) return "";
    }
    var tld = labels[labels.length - 1];
    if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld)) return "";
    if (["localhost", "local", "localdomain", "internal", "lan", "home", "test", "invalid"].indexOf(tld) >= 0) return "";
    return d;
  }
  function generateEmail() {
    if (generatedEmail) return generatedEmail;
    var configured = String(cfg("email-dominio", "") || "").trim().replace(/^@/, "");
    var domain = emailDomain(configured);
    if (!domain) {
      try {
        domain = emailDomain(String(global.location.hostname || "").toLowerCase().replace(/^www\./, ""));
      } catch (_) {}
    }
    if (!domain) domain = "example.com";
    var digits = "";
    try {
      if (global.crypto && typeof global.crypto.getRandomValues === "function") {
        var bytes = new Uint8Array(8);
        global.crypto.getRandomValues(bytes);
        for (var i = 0; i < bytes.length; i++) digits += String(bytes[i] % 10);
      }
    } catch (_) { digits = ""; }
    while (digits.length < 8) digits += String(Math.floor(Math.random() * 10));
    // Mantido somente na memória para reutilizar a mesma tentativa ao reabrir o modal.
    generatedEmail = "cliente" + digits + "@" + domain;
    return generatedEmail;
  }

  function resolveCustomer(s, initial) {
    var result = {
      name: initial.name,
      email: initial.email,
      document: initial.document,
      phone: initial.phone
    };
    s.foundCustomer = {};
    ["name", "email", "document"].forEach(function (kind) {
      var legacy = s.legacyCustomer ? scalarText(s.legacyCustomer[kind]) : "";
      var candidates = [legacy].concat(s.customerSources[kind] || []).concat(storedCustomer(kind));
      var chosen = "";
      for (var i = 0; i < candidates.length; i++) {
        if (validCustomerValue(kind, candidates[i])) { chosen = candidates[i]; break; }
      }
      s.foundCustomer[kind] = chosen;
      if (chosen) result[kind] = chosen;
      else if (kind === "document") result[kind] = legacy || initial[kind] || "";
      else if (kind === "name") result[kind] = scalarText(cfg("nome-padrao", "Cliente")) || "Cliente";
      else result[kind] = generateEmail();
    });
    if (s.legacyCustomer && s.legacyCustomer.phone) result.phone = s.legacyCustomer.phone;
    return result;
  }

  function uuid() {
    var c = global.crypto;
    try {
      if (c && typeof c.randomUUID === "function") return c.randomUUID();
      if (c && typeof c.getRandomValues === "function") {
        var bytes = new Uint8Array(16);
        c.getRandomValues(bytes);
        return list(bytes).map(function (b) { return (b < 16 ? "0" : "") + b.toString(16); }).join("");
      }
    } catch (_) {}
    return Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }

  function money(cents) {
    var whole = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
    var rest = cents % 100;
    return "R$ " + whole + "," + (rest < 10 ? "0" : "") + rest;
  }
  function safeUrl(value, image) {
    if (!value || typeof value !== "string") return null;
    if (image && /^data:image\/(png|jpeg|gif|webp);/i.test(value)) return value;
    try {
      var url = new global.URL(value, global.location.href);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch (_) {}
    return null;
  }

  function injectCss() {
    if (doc.getElementById(P + "style")) return;
    var r = "#pixbotao-pbx-overlay";
    var rules = [
      r + "{all:initial;position:fixed;inset:0;top:0;left:0;right:0;bottom:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box;background:rgba(15,23,42,.65);overflow:auto;font-family:Arial,Helvetica,sans-serif;}",
      r + " *{box-sizing:border-box;font-family:Arial,Helvetica,sans-serif;}",
      r + " ." + P + "dialog{position:relative;width:100%;max-width:420px;max-height:95vh;max-height:95dvh;overflow:auto;background:#fff;color:#17202a;border-radius:12px;padding:22px;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.3);line-height:1.4;}",
      r + " ." + P + "title{margin:0 0 12px;padding:0;font-size:21px;font-weight:700;color:#17202a;}",
      r + " ." + P + "amount{margin:8px 0 14px;font-size:28px;font-weight:700;color:#17202a;}",
      r + " ." + P + "status{margin:12px 0;font-size:16px;color:#374151;}",
      r + " ." + P + "error{color:#b91c1c;}",
      r + " ." + P + "paid{color:#15803d;font-weight:700;}",
      r + " ." + P + "qr{display:block;width:240px;max-width:100%;height:auto;margin:12px auto;background:#fff;}",
      r + " ." + P + "code," + r + " ." + P + "input{display:block;width:100%;margin:6px 0 10px;padding:10px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#17202a;font-size:16px;}",
      r + " ." + P + "code{min-height:86px;word-break:break-all;resize:none;font-size:13px;}",
      r + " ." + P + "label{display:block;text-align:left;font-size:14px;color:#17202a;margin-top:10px;}",
      r + " ." + P + "button{display:block;width:100%;margin:8px 0 0;padding:12px 14px;border:1px solid #cbd5e1;border-radius:7px;background:#fff;color:#17202a;font-size:16px;font-weight:600;cursor:pointer;}",
      r + " ." + P + "primary{background:#1f2937;border-color:#1f2937;color:#fff;}",
      r + " button:focus-visible{outline:3px solid #2563eb;outline-offset:2px;}",
      r + " [hidden]{display:none!important;}",
      "@media(max-width:360px){" + r + " ." + P + "dialog{padding:16px;}}"
    ];
    var style = doc.createElement("style");
    style.id = P + "style";
    style.textContent = rules.join("\n");
    (doc.head || doc.documentElement).appendChild(style);
  }

  function active(s) { return session === s && !s.closed; }

  function render(s, message, state) {
    if (!active(s)) return;
    clear(dialog);
    var title = el("h2", "title", "Pagamento via PIX");
    title.id = P + "title";
    dialog.appendChild(title);
    var amount = s.charge && typeof s.charge.amount === "number" ? s.charge.amount :
      (s.order && typeof s.order.amount === "number" ? s.order.amount : null);
    if (amount !== null) dialog.appendChild(el("div", "amount", money(amount)));
    var status = el("p", "status" + (state ? " " + P + state : ""), message);
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.setAttribute("data-pixbotao-status", state || "info");
    dialog.appendChild(status);
    s.content = el("div", "content");
    dialog.appendChild(s.content);
    s.status = status;
    s.close = button("Fechar", close, false);
    dialog.appendChild(s.close);
  }

  function showPayment(s) {
    render(s, "Aguardando pagamento…", "pending");
    var url = safeUrl(s.charge.qrCodeUrl, true);
    if (url) {
      var img = el("img", "qr");
      img.alt = "QR Code PIX";
      img.src = url;
      img.addEventListener("error", function () {
        if (img.parentNode) img.parentNode.removeChild(img);
      });
      s.content.appendChild(img);
    }
    var code = el("textarea", "code");
    code.readOnly = true;
    code.value = s.charge.copiaECola;
    code.setAttribute("aria-label", "PIX copia e cola");
    s.content.appendChild(code);
    var copy = button("Copiar código PIX", function () {
      function done() { copy.textContent = "Código copiado!"; }
      function fallback() {
        try {
          code.focus();
          code.select();
          if (doc.execCommand("copy")) done();
          else copy.textContent = "Selecione e copie o código";
        } catch (_) {
          copy.textContent = "Selecione e copie o código";
        }
      }
      try {
        if (global.navigator.clipboard && global.navigator.clipboard.writeText) {
          global.navigator.clipboard.writeText(s.charge.copiaECola).then(done, fallback);
        } else fallback();
      } catch (_) { fallback(); }
    }, true);
    s.content.appendChild(copy);
  }

  function stopTimer(s) {
    if (s && s.timer !== null && s.timer !== undefined) {
      global.clearTimeout(s.timer);
      s.timer = null;
    }
  }

  function emitPaid(charge) {
    if (charge.__pixbotaoEmitted) return;
    try {
      Object.defineProperty(charge, "__pixbotaoEmitted", { value: true });
    } catch (_) {}
    var detail = {
      id: charge.id,
      status: "paid",
      amount: charge.amount
    };
    var event;
    try {
      event = new global.CustomEvent("pix:pago", { detail: detail });
    } catch (_) {
      event = doc.createEvent("CustomEvent");
      event.initCustomEvent("pix:pago", false, false, detail);
    }
    global.dispatchEvent(event);
    if (global.ZeTrack) {
      global.ZeTrack.event("purchase", { chargeId: charge.id, value: Number(charge.amount) / 100, eventId: "purchase_" + charge.id, label: "PIX pago" });
    }
    var url = safeUrl(successUrl, false);
    if (url) global.location.assign(url);
  }

  function terminal(status) {
    return status === "paid" || status === "expired" || status === "canceled" || status === "refunded";
  }

  function finish(s, status) {
    stopTimer(s);
    if (s.charge) s.charge.status = status;
    var labels = {
      paid: "Pagamento confirmado!",
      expired: "Este PIX expirou. Gere um novo pagamento.",
      canceled: "Este PIX foi cancelado.",
      refunded: "Este pagamento foi estornado."
    };
    if (active(s)) {
      render(s, labels[status] || status, status === "paid" ? "paid" : status);
      if (status === "expired" || status === "canceled") {
        s.content.appendChild(button("Gerar novo PIX", function () {
          attempt = null;
          close();
          open(null);
        }, true));
      }
      s.close.focus();
    }
    if (status === "paid" && s.charge) emitPaid(s.charge);
  }

  function request(url, init) {
    init = init || {};
    init[OWN] = true;
    return global.fetch(url, init).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var d = data || {};
          var e = d.error && typeof d.error === "object" ? d.error : null;
          var code = d.code || (e && e.code) || "";
          var message = typeof d.error === "string" ? d.error : (e && e.message) || "Não foi possível gerar o PIX. Tente novamente.";
          if (response.status === 422 && code === "amount_out_of_range") {
            var min = d.min_amount !== undefined ? d.min_amount : e && e.min_amount;
            var max = d.max_amount !== undefined ? d.max_amount : e && e.max_amount;
            var okMin = typeof min === "number" && isFinite(min);
            var okMax = typeof max === "number" && isFinite(max);
            if (okMin && okMax) message = "O valor do pedido precisa ficar entre " + money(min) + " e " + money(max) + ". Ajuste o carrinho para continuar.";
            else if (okMin) message = "O valor mínimo do pedido é " + money(min) + ". Ajuste o carrinho para continuar.";
            else if (okMax) message = "O valor máximo do pedido é " + money(max) + ". Ajuste o carrinho para continuar.";
            else if (typeof d.error !== "string") message = "O valor deste pedido não é aceito nesta loja. Ajuste o carrinho para continuar.";
          } else if (response.status === 422 && code === "amount_not_whole") {
            message = typeof d.error === "string" && d.error ? d.error : WHOLE;
          } else if (response.status === 422) {
            message = "Não foi possível gerar o PIX com os dados deste pedido. Confira o carrinho e tente novamente.";
          }
          var hint = typeof d.hint === "string" ? d.hint : (e && typeof e.hint === "string" ? e.hint : "");
          hint = hint.trim().slice(0, 300);
          var error = new Error(message);
          error.hint = hint;
          error.httpStatus = response.status;
          error.code = code;
          throw error;
        }
        return data || {};
      });
    });
  }

  function schedule(s) {
    stopTimer(s);
    if (!active(s) || !s.charge || terminal(s.charge.status)) return;
    s.timer = global.setTimeout(function () { poll(s); }, 5000);
  }

  function poll(s) {
    s.timer = null;
    if (!active(s) || !s.charge) return;
    var base = String(statusEndpoint);
    var url = base + (base.indexOf("?") >= 0 ? "&" : "?") + "id=" + encodeURIComponent(s.charge.id);
    request(url, { method: "GET", cache: "no-store" }).then(function (data) {
      if (!active(s)) return;
      if (terminal(data.status)) { finish(s, data.status); return; }
      s.status.textContent = "Aguardando pagamento…";
      schedule(s);
    }).catch(function () {
      if (!active(s)) return;
      s.status.textContent = "Aguardando pagamento… Verificando novamente.";
      schedule(s);
    });
  }

  function acompanharPagamento(charge) {
    if (!charge || !charge.id || charge.__pixbotaoWatch) return;
    try { Object.defineProperty(charge, "__pixbotaoWatch", { value: true }); } catch (_) { charge.__pixbotaoWatch = true; }
    var inicio = Date.now();
    function tick() {
      if (Date.now() - inicio > 30 * 60 * 1000) return;
      var base = String(statusEndpoint);
      var url = base + (base.indexOf("?") >= 0 ? "&" : "?") + "id=" + encodeURIComponent(charge.id);
      request(url, { method: "GET", cache: "no-store" }).then(function (data) {
        if (data && data.status === "paid") {
          charge.status = "paid";
          emitPaid(charge);
          return;
        }
        if (!data || data.status === "pending") global.setTimeout(tick, 8000);
      }).catch(function () { global.setTimeout(tick, 8000); });
    }
    global.setTimeout(tick, 8000);
  }

  function receive(s, a) {
    if (a.charge) {
      acompanharPagamento(a.charge);
      if (!active(s)) return;
      s.charge = a.charge;
      if (terminal(a.charge.status)) finish(s, a.charge.status);
      else { showPayment(s); schedule(s); }
    }
  }

  function showCreationError(s, a, error) {
    if (!active(s)) return;
    var uncertain = !error || !error.httpStatus || error.httpStatus >= 500;
    render(s, uncertain ? "Não foi possível confirmar a geração do PIX. Tente novamente; a mesma tentativa será reutilizada." : error.message, "error");
    if (active(s) && error && error.hint) {
      var hintNode = el("p", "hint", error.hint);
      hintNode.style.cssText = "margin:4px 0 12px;padding:10px;background:#f3f4f6;border-radius:6px;color:#374151;font-size:14px;line-height:1.5;text-align:left;";
      s.content.appendChild(hintNode);
    }
    if (uncertain) {
      s.content.appendChild(button("Tentar novamente", function () { create(s, a); }, true));
    }
  }

  function create(s, a) {
    if (active(s)) render(s, "Gerando PIX…", "creating");
    if (!a.promise) {
      a.promise = request(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(a.body)
      }).then(function (data) {
        if (!data.id || !data.copiaECola) throw new Error("Resposta inválida do pagamento.");
        a.charge = data;
        a.pending = false;
        if (global.ZeTrack) {
          var cliente = a.body && a.body.customer || {};
          var itens = 1;
          try { if (global.CarrinhoData) itens = global.CarrinhoData.totalItens() || 1; } catch (e) {}
          global.ZeTrack.event("initiate_checkout", {
            chargeId: data.id,
            value: Number(data.amount) / 100,
            label: "PIX gerado",
            nome: cliente.name || "",
            telefone: cliente.phone || "",
            email: cliente.email || "",
            numItems: itens
          });
        }
        return data;
      }).catch(function (error) {
        a.pending = false;
        a.promise = null;
        a.error = error;
        if (error && error.httpStatus && error.httpStatus < 500) a.rejected = true;
        throw error;
      });
      a.pending = true;
      a.error = null;
    }
    a.promise.then(function () {
      receive(s, a);
    }, function (error) {
      showCreationError(s, a, error);
    });
  }

  function startPayment(s) {
    if (!active(s) || s.started) return;
    s.started = true;
    var c = s.customer;
    var customer = { name: c.name.trim(), email: c.email.trim(), document: String(c.document).replace(/\D/g, "") };
    if (c.phone) customer.phone = String(c.phone).replace(/\D/g, "");
    var body = {};
    if (s.order.items) body.items = s.order.items;
    else body.amount = s.order.amount;
    body.customer = customer;
    var signature = JSON.stringify(body);
    var reuse = attempt && !attempt.rejected && attempt.signature === signature &&
      (!attempt.charge || attempt.charge.status === "pending");
    if (!reuse) {
      body.requestId = uuid();
      attempt = { signature: signature, body: body, promise: null, charge: null, pending: false };
    }
    create(s, attempt);
  }

  function askCustomer(s, fields) {
    var labels = { name: "Nome completo", email: "E-mail", document: "CPF ou CNPJ" };
    var types = { name: "text", email: "email", document: "text" };
    var autos = { name: "name", email: "email", document: "off" };
    var all = [];
    if (askName) all.push("name");
    if (askEmail) all.push("email");
    all.push("document");
    render(s, all.length === 1 ? "Informe seu CPF para gerar o PIX." : "Informe seus dados para gerar o PIX.", "customer");
    var inputs = {};
    all.forEach(function (kind) {
      var label = el("label", "label", labels[kind]);
      var input = el("input", "input");
      input.type = types[kind];
      input.name = P + kind;
      input.id = P + kind;
      label.htmlFor = input.id;
      input.setAttribute("autocomplete", autos[kind]);
      input.value = kind === "document" ? maskDocument(s.customer[kind]) : (s.foundCustomer[kind] || "");
      input.required = true;
      if (kind === "document") {
        input.setAttribute("inputmode", "numeric");
        input.setAttribute("maxlength", "18");
        input.placeholder = "000.000.000-00";
        input.addEventListener("input", function () {
          input.value = maskDocument(input.value);
          input.removeAttribute("aria-invalid");
        });
      } else {
        input.addEventListener("input", function () { input.removeAttribute("aria-invalid"); });
      }
      label.appendChild(input);
      s.content.appendChild(label);
      inputs[kind] = input;
    });
    function submit() {
      all.forEach(function (kind) { s.customer[kind] = String(inputs[kind].value || "").trim(); });
      var remaining = missing(s.customer);
      if (remaining.length) {
        s.status.textContent = "Confira os dados informados: " + remaining.map(function (k) { return labels[k]; }).join(", ") + ".";
        s.status.className = P + "status " + P + "error";
        all.forEach(function (kind) {
          if (remaining.indexOf(kind) >= 0) inputs[kind].setAttribute("aria-invalid", "true");
          else inputs[kind].removeAttribute("aria-invalid");
        });
        inputs[remaining[0]].focus();
        return;
      }
      startPayment(s);
    }
    s.content.appendChild(button("Gerar PIX", submit, true));
    s.content.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && event.target && event.target.tagName === "INPUT") {
        event.preventDefault();
        submit();
      }
    });
    inputs[fields[0] || "name"].focus();
  }

  function onKey(event) {
    if (!session || session.closed) return;
    if (event.key === "Escape" || event.keyCode === 27) {
      event.preventDefault();
      close();
    } else if (event.key === "Tab" && dialog) {
      var focusable = list(dialog.querySelectorAll("button,input,textarea,a[href]")).filter(function (n) { return !n.disabled; });
      if (!focusable.length) return;
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && (doc.activeElement === first || doc.activeElement === dialog)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    }
  }

  function close() {
    if (!session) return;
    var s = session;
    s.closed = true;
    stopTimer(s);
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
    dialog = null;
    session = null;
    doc.removeEventListener("keydown", onKey, true);
    doc.body.style.overflow = s.bodyOverflow;
    try { if (previousFocus && previousFocus.focus) previousFocus.focus(); } catch (_) {}
  }

  function open(trigger, snapshot) {
    if (session && !session.closed) return;
    if (!doc.body) return;
    injectCss();
    previousFocus = doc.activeElement;
    var s = {
      closed: false,
      timer: null,
      customerSources: {},
      form: trigger ? (trigger.form || closest(trigger, "form")) : null,
      bodyOverflow: doc.body.style.overflow,
      legacyCustomer: legacyContext
    };
    session = s;
    overlay = el("div", "overlay");
    overlay.id = P + "overlay";
    dialog = el("div", "dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", P + "title");
    dialog.tabIndex = -1;
    overlay.appendChild(dialog);
    doc.body.appendChild(overlay);
    doc.body.style.overflow = "hidden";
    doc.addEventListener("keydown", onKey, true);
    render(s, "Preparando pagamento…", "loading");
    dialog.focus();

    if (attempt && attempt.pending) {
      s.order = attempt.body;
      create(s, attempt);
      return;
    }

    global.Promise.resolve().then(function () {
      return order(snapshot);
    }).then(function (data) {
      s.order = data;
      return readCustomer(s);
    }).then(function (customer) {
      if (!active(s)) return;
      s.customer = resolveCustomer(s, customer);
      var fields = [];
      if (askName && !s.foundCustomer.name) fields.push("name");
      if (askEmail && !s.foundCustomer.email) fields.push("email");
      if (!validCustomerValue("document", s.customer.document)) fields.push("document");
      if (fields.length) askCustomer(s, fields);
      else startPayment(s);
    }).catch(function (error) {
      if (!active(s)) return;
      render(s, error && error.message ? error.message : "Não foi possível preparar o pagamento.", "error");
      if (error && error.code) s.status.setAttribute("data-pixbotao-code", error.code);
    });
  }

  function closest(target, selector) {
    var node = target && target.nodeType === 1 ? target : parent(target);
    while (node) {
      if (matches(node, selector)) return node;
      node = parent(node);
    }
    return null;
  }

  function textMatches(node) {
    if (!triggerText || !node || inModal(node)) return false;
    var interactive = matches(node, 'button,a,[role="button"],input[type="submit"],input[type="button"],[onclick]');
    if (!interactive && matches(node, "div,span")) {
      var style = global.getComputedStyle ? global.getComputedStyle(node) : node.style;
      interactive = !!style && style.cursor === "pointer";
    }
    if (!interactive) return false;
    var text = node.tagName === "INPUT" ? node.value : node.textContent;
    text = normalize(text);
    if (!text) text = normalize(node.getAttribute("aria-label"));
    if (!text || text.length > 120) return false;
    var terms = Array.isArray(triggerText) ? triggerText : String(triggerText).split("|");
    for (var i = 0; i < terms.length; i++) {
      var term = normalize(terms[i]);
      if (!term) continue;
      if (autoButton && text.indexOf(term) >= 0) return true;
      if (!autoButton && (" " + text + " ").indexOf(" " + term + " ") >= 0) return true;
    }
    return false;
  }

  function findTrigger(target) {
    var node = target && target.nodeType === 1 ? target : parent(target);
    if (inModal(node)) return null;
    while (node && node !== doc.body && node.nodeType === 1) {
      if (matches(node, buttonSelector) || (autoButton && matches(node, defaultButtons)) || textMatches(node)) return node;
      if (autoButton && matches(node, 'button,a,[role="button"]')) return null;
      node = parent(node);
    }
    return null;
  }

  function capture(event, trigger) {
    var type = event.type;
    if (type !== "pointerdown" && type !== "touchstart") {
      var recent = lastEarly && Date.now() - lastEarly < 700;
      if (recent || (session && !session.closed)) {
        block(event);
        if (recent || (session && !session.closed)) return;
      }
    }
    var snapshot = null;
    if (mode === "valor" && typeof external.getTotal !== "function" && !totalSelector && !cartKey) {
      snapshot = autoTotal(trigger);
      detected.total = snapshot;
      detected.button = trigger;
      if (debug) logDebug();
      if (!snapshot) {
        warnMissing();
        clearDebug(false);
        return;
      }
    } else if (mode === "itens") {
      try { readCart(); }
      catch (_) {
        if (buttonSelector || !autoButton) {
          block(event);
          open(trigger);
          return;
        }
        if (global.console && global.console.warn) {
          global.console.warn("[PixBotao] Não foi possível ler os itens do carrinho. O clique original foi mantido. Configure data-carrinho-chave e, se necessário, data-campo-id e data-campo-qtd.");
        }
        return;
      }
    }
    detected.button = trigger;
    currentTrigger = trigger;
    block(event);
    if (trigger.disabled || trigger.getAttribute("aria-disabled") === "true") return;
    if (type === "pointerdown" || type === "touchstart") {
      lastEarly = Date.now();
      lastEarlyTrigger = trigger;
      earlyGesture = true;
    }
    if (debug) { paintDebug(); logDebug(); }
    open(trigger, snapshot);
  }

  function onEarly(event) {
    var target = event.composedPath ? event.composedPath()[0] : event.target;
    var trigger = findTrigger(target || event.target);
    if (debug && trigger) log("evento interceptado: " + event.type, trigger);
    if (event.type === "pointerdown") {
      // Um novo toque no modal já é outra interação.
      if (!trigger) {
        earlyGesture = false;
        lastEarly = 0;
      }
    }
    if (!trigger) return;
    if (event.type === "pointerdown" && event.button !== undefined && event.button !== 0) return;
    if ((session && !session.closed) || (lastEarly && Date.now() - lastEarly < 700 && lastEarlyTrigger === trigger)) {
      block(event);
      return;
    }
    capture(event, trigger);
  }

  var debugNodes = [];
  function clearDebug(all) {
    debugNodes.forEach(function (entry) {
      var n = entry.node;
      if (entry.outline) n.style.setProperty("outline", entry.outline, entry.priority);
      else n.style.removeProperty("outline");
      n.removeAttribute("data-pixbotao-debug");
    });
    debugNodes = [];
  }
  function highlight(node, kind) {
    if (!node || !node.style) return;
    for (var i = 0; i < debugNodes.length; i++) if (debugNodes[i].node === node) return;
    debugNodes.push({ node: node, outline: node.style.getPropertyValue("outline"), priority: node.style.getPropertyPriority("outline") });
    node.style.setProperty("outline", kind === "botao" ? "3px solid #2563eb" : "3px solid #16a34a", "important");
    node.setAttribute("data-pixbotao-debug", kind);
  }
  function paintDebug() {
    if (!debug || !doc.body) return;
    var buttons = list(doc.body.querySelectorAll('button,a,input[type="submit"],input[type="button"],[role="button"],[onclick],div,span' + (autoButton ? ',' + defaultButtons : '')))
      .filter(function (node) {
        return !inModal(node) && (matches(node, buttonSelector) || (autoButton && matches(node, defaultButtons)) || textMatches(node)) && visible(node);
      });
    debugButtons = buttons;
    if (!detected.button || !doc.documentElement.contains(detected.button)) detected.button = buttons[0] || null;
    var total = null;
    try {
      if (totalSelector) {
        var n = query(totalSelector);
        if (n) total = { amount: displayedMoney(n), element: n, source: "data-total-seletor" };
      } else if (typeof external.getTotal === "function") {
        total = { amount: null, element: null, source: "PIX_BOTAO_CONFIG.getTotal" };
      } else if (cartKey || mode === "itens") {
        if (mode === "itens") { readCart(); total = { amount: null, element: null, source: "itens localStorage:" + detected.cart }; }
        else total = { amount: cartTotal(), element: null, source: "localStorage:" + detected.cart };
      } else total = autoTotal(detected.button);
    } catch (_) {}
    detected.total = total;
    clearDebug(true);
    buttons.forEach(function (b) { highlight(b, "botao"); });
    if (total && total.element) highlight(total.element, "total");
  }
  var debugButtons = [];
  function logDebug() {
    if (!debug || !global.console) return;
    global.console.log("[PixBotao] Depuração", {
      modo: mode,
      botoes: debugButtons.length ? debugButtons : (detected.button ? [detected.button] : []),
      botao: detected.button,
      total: detected.total,
      carrinho: detected.cart || null
    });
    if (!debugButtons.length && !detected.button) {
      global.console.warn("[PixBotao] Nenhum botão detectado. Use data-botao=\"#seu-botao\" ou data-gatilho-texto=\"Gerar PIX|Pagar\".");
    }
  }

  function block(event) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  function onClick(event) {
    var target = event.composedPath ? event.composedPath()[0] : event.target;
    var trigger = findTrigger(target || event.target);
    if (earlyGesture) {
      earlyGesture = false;
      // O mesmo toque pode terminar em cima do modal recém-aberto.
      if (inModal(target && target.nodeType === 1 ? target : parent(target || event.target)) || !trigger || trigger === lastEarlyTrigger) {
        block(event);
        return;
      }
    }
    if (!trigger) return;
    if (debug) log("evento interceptado: click", trigger);
    capture(event, trigger);
  }

  function onSubmit(event) {
    var form = event.target;
    if (!form || form.nodeType !== 1 || inModal(form)) return;
    var trigger = null;
    if (event.submitter) trigger = findTrigger(event.submitter);
    if (!trigger) {
      var candidates = list(form.querySelectorAll("*"));
      if (form.elements) {
        list(form.elements).forEach(function (item) {
          if (candidates.indexOf(item) < 0) candidates.push(item);
        });
      }
      for (var i = 0; i < candidates.length; i++) {
        if (matches(candidates[i], buttonSelector) || (autoButton && matches(candidates[i], defaultButtons)) || textMatches(candidates[i])) {
          trigger = candidates[i];
          break;
        }
      }
    }
    if (!trigger) return;
    capture(event, trigger);
  }

  function log(message, detail) {
    if (!debug || !global.console) return;
    if (detail === undefined) global.console.log("[PixBotao] " + message);
    else global.console.log("[PixBotao] " + message, detail);
  }

  function urlOf(input) {
    try {
      if (typeof input === "string") return input;
      if (input && typeof input.url === "string") return input.url;
      return String(input || "");
    } catch (_) { return ""; }
  }

  function isPaymentUrl(input) {
    try {
      var url = new global.URL(urlOf(input), global.location.href);
      var path = url.pathname.replace(/\/+$/, "");
      var configured = new global.URL(String(endpoint), global.location.href);
      return path === "/api/criar-pix" || /criar-pix$/.test(path) ||
        (url.origin === configured.origin && path === configured.pathname.replace(/\/+$/, ""));
    } catch (_) { return false; }
  }

  function present(v) {
    return v !== undefined && v !== null && v !== "";
  }

  /*
   * Heurística para valor/total antigo:
   * - texto com R$, vírgula decimal ou número fracionado => reais;
   * - inteiro abaixo de 1000 => reais (35 = R$ 35,00);
   * - inteiro a partir de 1000 => centavos (3500 = R$ 35,00).
   * Se o total visível na página confirmar uma das leituras, usa essa leitura.
   */
  function legacyValue(value, pageAmount) {
    if (!present(value)) return null;
    var raw = value;
    var cents;
    if (typeof raw === "string") {
      raw = raw.trim();
      if (/R\$|,/.test(raw)) {
        cents = parseMoney(raw, "reais");
        return isFinite(cents) && cents > 0 ? cents : null;
      }
      if (!/^\d+(\.\d+)?$/.test(raw)) return null;
      raw = Number(raw);
    }
    if (typeof raw !== "number" || !isFinite(raw) || raw <= 0) return null;
    var reais = parseMoney(raw, "reais");
    var asCents = Math.floor(raw) === raw ? raw : NaN;
    if (typeof pageAmount === "number" && isFinite(pageAmount)) {
      if (reais === pageAmount) return reais;
      if (asCents === pageAmount) return asCents;
    }
    cents = Math.floor(raw) === raw && raw >= 1000 ? asCents : reais;
    return isFinite(cents) && cents > 0 ? cents : null;
  }

  function objectOf(v) {
    if (typeof v === "string") {
      try {
        var parsed = JSON.parse(v);
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch (_) {
        var out = {};
        try {
          if (global.URLSearchParams) {
            var params = new global.URLSearchParams(v);
            params.forEach(function (value, key) { out[key] = value; });
          }
        } catch (_) {}
        return out;
      }
    }
    if (!v || typeof v !== "object") return {};
    if ((global.FormData && v instanceof global.FormData) || (global.URLSearchParams && v instanceof global.URLSearchParams)) {
      var result = {};
      v.forEach(function (value, key) { result[key] = value; });
      return result;
    }
    return Array.isArray(v) ? {} : v;
  }

  function firstValue() {
    for (var i = 0; i < arguments.length; i++) {
      if (present(arguments[i]) && (typeof arguments[i] !== "object")) return arguments[i];
    }
    return undefined;
  }

  function takeOver(body) {
    var b = objectOf(body);
    var explicit = typeof external.getTotal === "function" || totalSelector || cartKey;
    var page = null;
    try {
      if (totalSelector) {
        var n = query(totalSelector);
        if (n) page = { amount: displayedMoney(n), element: n, source: "data-total-seletor" };
      } else if (!explicit) page = autoTotal(currentTrigger);
    } catch (_) {}

    var pageAmount = page && isFinite(page.amount) ? page.amount : null;
    var cents = null;
    var explicitCents = firstValue(b.amount_cents, b.amountCents, b.valor_centavos, b.valorCentavos, b.total_centavos, b.totalCentavos);
    if (present(explicitCents)) {
      var parsed = Number(explicitCents);
      if (isFinite(parsed) && Math.floor(parsed) === parsed && parsed > 0) cents = parsed;
    }
    // amount enviado por scripts antigos pode estar em reais ou em centavos.
    if (cents === null && present(b.amount)) cents = legacyValue(b.amount, pageAmount);
    if (cents === null) {
      var other = firstValue(b.valor, b.total, b.valorTotal, b.valor_total, b.value, b.preco, b.price);
      cents = legacyValue(other, pageAmount);
    }

    var customer = b.customer && typeof b.customer === "object" ? b.customer :
      (b.cliente && typeof b.cliente === "object" ? b.cliente : {});
    function text(v) { return present(v) ? String(v).trim() : ""; }
    var legacy = {
      name: text(firstValue(customer.name, customer.nome, b.nome, b.name)),
      email: text(firstValue(customer.email, b.email)),
      document: text(firstValue(customer.document, customer.cpf, customer.documento, customer.cnpj, b.cpf, b.document, b.documento, b.cnpj)),
      phone: text(firstValue(customer.phone, customer.telefone, b.telefone, b.phone))
    };

    if (session && !session.closed) return;
    var snapshot = null;
    if (!explicit || mode === "itens") {
      var useCart = false;
      if (!useCart) {
        if (cents !== null) snapshot = { amount: cents, element: null, source: "requisição antiga", legacyAmount: true, legacyValue: true };
        else if (page) snapshot = { amount: page.amount, element: page.element, source: page.source, legacyValue: true };
        else if (mode === "itens") {
          try {
            var available = autoTotal(currentTrigger);
            if (available) snapshot = { amount: available.amount, element: available.element, source: available.source, legacyValue: true };
          } catch (_) {}
        }
      }
    }
    detected.total = snapshot || page;
    log("botão detectado pela requisição antiga", detected.button);
    log("total detectado", detected.total);
    legacyContext = legacy;
    try { open(currentTrigger, snapshot); }
    finally { legacyContext = null; }
  }

  function abortedError() {
    try { return new global.DOMException("Requisição antiga de PIX bloqueada pelo PixBotao.", "AbortError"); }
    catch (_) {
      var e = new Error("Requisição antiga de PIX bloqueada pelo PixBotao.");
      e.name = "AbortError";
      return e;
    }
  }

  function marked(input, init) {
    try {
      if (init && init[OWN]) return true;
      var headers = init && init.headers;
      if (headers && global.Headers) {
        var h = new global.Headers(headers);
        if (h.get("X-Pix-Botao") === "1") return true;
      }
      if (input && input.headers && typeof input.headers.get === "function" && input.headers.get("X-Pix-Botao") === "1") return true;
    } catch (_) {}
    return false;
  }

  function installNetworkPatch() {
    if (typeof originalFetch === "function") {
      // Usa a função atual somente até instalar; guarda a original para chamadas permitidas.
      global.fetch = function (input, init) {
        var method = String((init && init.method) || (input && typeof input === "object" && input.method) || "GET").toUpperCase();
        if (!marked(input, init) && isPaymentUrl(input) && method !== "OPTIONS") {
          log("bloqueei fetch antigo", urlOf(input));
          var self = this;
          try {
            if (init && init.body !== undefined) {
              takeOver(init.body);
            } else if (global.Request && input instanceof global.Request) {
              input.clone().text().then(function (body) {
                try { takeOver(body); } catch (e) { log("erro ao abrir PixBotao", e); }
              }, function () { takeOver({}); });
            } else {
              takeOver({});
            }
          } catch (error) {
            log("erro ao abrir PixBotao", error);
          }
          return global.Promise.reject(abortedError());
        }
        return originalFetch.call(global, input, init);
      };
    }

    var X = global.XMLHttpRequest;
    if (X && X.prototype) {
      var proto = X.prototype;
      var originalOpen = proto.open;
      var originalSend = proto.send;
      proto.open = function (method, url) {
        this.__pixBotaoRequest = { method: String(method || "GET").toUpperCase(), url: url };
        return originalOpen.apply(this, arguments);
      };
      proto.send = function (body) {
        var info = this.__pixBotaoRequest;
        if (info && info.method !== "OPTIONS" && isPaymentUrl(info.url)) {
          log("bloqueei fetch antigo (XMLHttpRequest)", urlOf(info.url));
          var xhr = this;
          try { takeOver(body); }
          catch (error) { log("erro ao abrir PixBotao", error); }
          global.setTimeout(function () {
            try {
              xhr.abort();
              if (typeof global.Event === "function") {
                xhr.dispatchEvent(new global.Event("abort"));
                xhr.dispatchEvent(new global.Event("loadend"));
              }
            } catch (_) {}
          }, 0);
          return;
        }
        return originalSend.apply(this, arguments);
      };
    }
  }

  if (intercept) {
    var rootEvents = global.addEventListener ? global : doc;
    rootEvents.addEventListener("pointerdown", onEarly, { capture: true, passive: false });
    rootEvents.addEventListener("touchstart", onEarly, { capture: true, passive: false });
    rootEvents.addEventListener("click", onClick, true);
    rootEvents.addEventListener("submit", onSubmit, true);
    installNetworkPatch();
  }

  if (debug) {
    var debugTimer = null;
    var refresh = function () {
      debugTimer = null;
      paintDebug();
      logDebug();
    };
    var initDebug = function () {
      refresh();
      if (global.MutationObserver && doc.body) {
        new global.MutationObserver(function (records) {
          var relevant = records.some(function (record) {
            var n = record.target && record.target.nodeType === 1 ? record.target : parent(record.target);
            if (inModal(n)) return false;
            for (var i = 0; i < record.addedNodes.length; i++) {
              if (overlay && record.addedNodes[i] === overlay) return false;
            }
            for (var j = 0; j < record.removedNodes.length; j++) {
              var removed = record.removedNodes[j];
              if (removed && removed.id === P + "overlay") return false;
            }
            return true;
          });
          if (relevant && debugTimer === null) debugTimer = global.setTimeout(refresh, 150);
        }).observe(doc.body, { childList: true, subtree: true, characterData: true });
      }
    };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", initDebug);
    else initDebug();
  }

  global.PixBotao = {
    abrir: function () { open(null); },
    open: function () { open(null); },
    fechar: close
  };
})(window);
