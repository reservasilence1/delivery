var CarrinhoData = {
  KEY: 'ze_carrinho',

  precoInteiro: function(item) {
    var n = Number(item && item.preco);
    if (!isFinite(n) || n < 0) n = 0;
    if (typeof PRODUTOS !== 'undefined' && item && item.id != null) {
      var p = PRODUTOS.find(function(x) { return String(x.id) === String(item.id); });
      if (p) {
        if (Math.abs(n - Number(p.preco)) < 0.001) return Math.round(Number(p.preco));
        if (Math.abs(n - (Number(p.preco) + 0.9)) < 0.001) return Math.round(Number(p.preco));
      }
    }
    return Math.round(n);
  },

  normalizar: function(c) {
    var mudou = false;
    var self = this;
    (c.items || []).forEach(function(i) {
      var novo = self.precoInteiro(i);
      if (i.preco !== novo) { i.preco = novo; mudou = true; }
    });
    if (mudou) this.save(c);
    return c;
  },

  get: function() {
    var c;
    try { c = JSON.parse(localStorage.getItem(this.KEY)) || { items: [] }; }
    catch(e) { c = { items: [] }; }
    if (!c.items) c.items = [];
    return this.normalizar(c);
  },

  save: function(c) {
    localStorage.setItem(this.KEY, JSON.stringify(c));
  },

  adicionar: function(produto, quantidade, obs) {
    var c = this.get();
    var preco = this.precoInteiro(produto);
    // Agrupa com item igual (mesmo id e mesma obs)
    var existing = c.items.findIndex(function(i) {
      return i.id === produto.id && i.obs === (obs || '');
    });
    if (existing >= 0) {
      c.items[existing].quantidade += quantidade;
      c.items[existing].preco = this.precoInteiro(c.items[existing]);
    } else {
      c.items.push({ id: produto.id, nome: produto.nome, preco: preco, img: produto.img, quantidade: quantidade, obs: obs || '' });
    }
    this.save(c);
  },

  remover: function(index) {
    var c = this.get();
    c.items.splice(index, 1);
    this.save(c);
  },

  setQty: function(index, qty) {
    var c = this.get();
    if (qty <= 0) { c.items.splice(index, 1); }
    else { c.items[index].quantidade = qty; }
    this.save(c);
  },

  limpar: function() { localStorage.removeItem(this.KEY); },

  totalItens: function() {
    return this.get().items.reduce(function(s, i) { return s + i.quantidade; }, 0);
  },

  totalValor: function() {
    return Math.round(this.get().items.reduce(function(s, i) { return s + i.preco * i.quantidade; }, 0));
  }
};
