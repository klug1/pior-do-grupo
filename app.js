import { PERGUNTAS } from "./perguntas.js";
import { CONFIG } from "./config.js";
import { api, MODO_DEMO, FUSO, MINIMO, POR_DIA, ErroApp, hojeSP } from "./api.js";

const $ = (id) => document.getElementById(id);

// ---------- armazenamento local (pode falhar em aba anônima) ----------
// No modo demo, ?pessoa=2 simula outra pessoa no mesmo navegador.
const PESSOA = MODO_DEMO ? (new URLSearchParams(location.search).get("pessoa") || "") : "";
const CHAVE_GRUPOS = "pdg:grupos" + (PESSOA ? ":" + PESSOA : "");
const local = {
  ler(chave, padrao) { try { const v = localStorage.getItem(chave); return v ? JSON.parse(v) : padrao; } catch { return padrao; } },
  gravar(chave, valor) { try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem armazenamento */ } },
};
const meusGrupos = () => local.ler(CHAVE_GRUPOS, {});
function guardarGrupo(codigo, dados) {
  const g = meusGrupos();
  g[codigo] = { ...(g[codigo] || {}), ...dados, visto: Date.now() };
  local.gravar(CHAVE_GRUPOS, g);
}
function esquecerGrupo(codigo) {
  const g = meusGrupos();
  delete g[codigo];
  local.gravar(CHAVE_GRUPOS, g);
}
function tokenNovo() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// ---------- textos de erro ----------
const ERROS = {
  apelido_em_uso: "Esse apelido já tá no grupo. Escolhe outro!",
  apelido_invalido: "O apelido precisa ter de 1 a 20 letras.",
  nome_invalido: "O nome do grupo precisa ter de 1 a 30 letras.",
  grupo_cheio: "Esse grupo já tem 30 pessoas (o máximo).",
  grupo_nao_existe: "Esse grupo não existe mais.",
  poucos_membros: "Precisa de pelo menos 3 pessoas no grupo.",
  dia_mudou: "Virou o dia! Carregando as perguntas novas…",
  sem_internet: "Sem internet? Tenta de novo.",
};
const textoErro = (e) => ERROS[e?.codigo] || "Deu ruim aqui. Tenta de novo?";

// ---------- datas ----------
function diasEntre(a, b) { return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000); }
function dataBonita(dia) {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" })
    .format(new Date(dia + "T12:00:00Z")).replace(".", "");
}
function segundosAteMeiaNoiteSP() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: FUSO, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return 86400 - (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second));
}

// ---------- perguntas (ordem embaralhada por grupo) ----------
function semente(texto) {
  let h = 2166136261;
  for (const c of texto) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h;
}
function aleatorio(s) {
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const cachePerm = new Map();
function permutacao(codigo, ciclo) {
  const k = codigo + ":" + ciclo;
  if (!cachePerm.has(k)) {
    const rnd = aleatorio(semente(k));
    const p = PERGUNTAS.map((_, i) => i);
    for (let i = p.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
    cachePerm.set(k, p);
  }
  return cachePerm.get(k);
}
function perguntaDe(dia, slot) {
  const n = Math.max(0, diasEntre(estado.dados.criado_dia, dia)) * POR_DIA + slot;
  const ciclo = Math.floor(n / PERGUNTAS.length);
  const p = PERGUNTAS[permutacao(estado.codigo, ciclo)[n % PERGUNTAS.length]];
  return { numero: n + 1, emoji: p.e, texto: p.t };
}

// ---------- pequenos ajudantes de tela ----------
function el(tag, attrs = {}, ...filhos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (k === "style") e.style.cssText = v;
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const f of filhos.flat()) if (f != null && f !== false) e.append(f instanceof Node ? f : String(f));
  return e;
}
const CORES = ["#FF4D2E", "#7B2FF7", "#00A6A6", "#F2A900", "#E83E8C", "#2D9CDB", "#27AE60", "#EB5757", "#9B51E0", "#F2994A"];
function corDe(id) { return CORES[Math.abs(Number(id)) % CORES.length]; }
function inicial(apelido) { return [...apelido.trim()][0]?.toUpperCase() || "?"; }
function avatar(m) { return el("span", { class: "avatar", style: `background:${corDe(m.id)}`, "aria-hidden": "true" }, inicial(m.apelido)); }
function apelidoDe(id) { return estado.dados.membros.find((m) => m.id === id)?.apelido || "alguém"; }
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

let timerToast;
function avisar(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("visivel");
  clearTimeout(timerToast);
  timerToast = setTimeout(() => t.classList.remove("visivel"), 2800);
}

function mostrarTela(id) {
  for (const t of ["carregando", "tela-inicio", "tela-entrar", "tela-erro", "tela-grupo"]) $(t).hidden = t !== id;
  $("btn-convidar-topo").hidden = id !== "tela-grupo";
  window.scrollTo(0, 0);
}

// ---------- links e compartilhamento ----------
function enderecoPublico() { return CONFIG.ENDERECO_PUBLICO || location.host || "o pior do grupo"; }
function linkPublico() { return CONFIG.ENDERECO_PUBLICO ? "https://" + CONFIG.ENDERECO_PUBLICO : location.origin + location.pathname; }
function linkGrupo(codigo = estado.codigo) { return linkPublico() + "#" + codigo; }

function abrirWhatsApp(texto) {
  window.open("https://wa.me/?text=" + encodeURIComponent(texto), "_blank", "noopener");
}
async function copiar(texto, msg = "Copiado! Cola no grupo 😏") {
  try { await navigator.clipboard.writeText(texto); avisar(msg); }
  catch { prompt("Copie o texto:", texto); }
}
function textoConvite() {
  return `Entra no grupo "${estado.dados.nome}" no O pior do grupo 😈\nTodo dia 3 perguntas tipo "quem seria preso primeiro?" e a gente vota em segredo.\n👉 ${linkGrupo()}`;
}
async function convidar() {
  const texto = textoConvite();
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ text: texto }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  abrirWhatsApp(texto);
}

// ---------- estado da tela do grupo ----------
const estado = { codigo: null, token: null, dados: null, aba: "hoje", selecao: {}, enviando: false, timer: null };

function vencedores(contagem) {
  const max = Math.max(0, ...contagem.map((c) => c.qtd));
  return { max, quem: contagem.filter((c) => c.qtd === max && max > 0).map((c) => c.alvo) };
}
function ordenar(contagem) {
  return [...contagem].sort((a, b) => b.qtd - a.qtd || apelidoDe(a.alvo).localeCompare(apelidoDe(b.alvo)));
}
function nomesJuntos(ids) {
  const n = ids.map(apelidoDe);
  return n.length <= 1 ? (n[0] || "") : n.slice(0, -1).join(", ") + " e " + n[n.length - 1];
}

async function carregarGrupo(codigo) {
  estado.codigo = codigo;
  const salvo = meusGrupos()[codigo];
  if (!salvo?.token) return telaEntrar(codigo);
  estado.token = salvo.token;
  try {
    estado.dados = await api.estado(codigo, estado.token);
  } catch (e) {
    if (e.codigo === "nao_membro") return telaEntrar(codigo);
    if (e.codigo === "grupo_nao_existe") return telaErro();
    console.error(e);
    return telaErro("Não deu pra carregar", textoErro(e));
  }
  guardarGrupo(codigo, { nome: estado.dados.nome });
  estado.selecao = {};
  mostrarTela("tela-grupo");
  desenharGrupo();
  iniciarAtualizacao();
}

async function recarregar() {
  if (!estado.codigo || estado.enviando) return;
  try {
    const novo = await api.estado(estado.codigo, estado.token);
    if (novo.hoje !== estado.dados.hoje) estado.selecao = {};
    estado.dados = novo;
    // atualização automática: redesenha sem animar (pra não piscar)
    document.body.classList.add("quieto");
    desenharGrupo();
    setTimeout(() => document.body.classList.remove("quieto"), 50);
  } catch (e) { console.warn(e); }
}

function atualizarContagem() {
  const c = document.getElementById("contagem");
  if (!c) return;
  const s = segundosAteMeiaNoiteSP();
  const f = (n) => String(n).padStart(2, "0");
  c.textContent = `${f(Math.floor(s / 3600))}:${f(Math.floor((s % 3600) / 60))}:${f(s % 60)}`;
}

function iniciarAtualizacao() {
  clearInterval(estado.timer);
  estado.timer = setInterval(() => {
    if (document.hidden) return;
    atualizarContagem();
    // virou o dia (no horário de Brasília): busca as perguntas novas
    estado.tick = (estado.tick || 0) + 1;
    if (!MODO_DEMO && hojeSP() !== estado.dados.hoje && estado.tick % 5 === 0) return recarregar();
    if (estado.tick % 15 === 0) recarregar();
  }, 1000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && $("tela-grupo").hidden === false) recarregar(); });

function desenharGrupo() {
  const d = estado.dados;
  $("grupo-nome").textContent = d.nome;
  $("grupo-sub").textContent = `${plural(d.membros.length, "pessoa", "pessoas")} · voto secreto`;
  document.title = `${d.nome} · O pior do grupo`;
  for (const b of document.querySelectorAll(".abas button")) {
    const ativa = b.dataset.aba === estado.aba;
    b.classList.toggle("ativa", ativa);
    b.setAttribute("aria-selected", ativa);
  }
  for (const a of ["hoje", "ranking", "galera"]) $("painel-" + a).hidden = a !== estado.aba;
  if (estado.aba === "hoje") desenharHoje();
  if (estado.aba === "ranking") desenharRanking();
  if (estado.aba === "galera") desenharGalera();
}

// ---------- aba Hoje ----------
function desenharHoje() {
  const d = estado.dados;
  const p = $("painel-hoje");
  p.replaceChildren();
  p.append(el("div", { class: "faixa" },
    el("span", {}, dataBonita(d.hoje)),
    el("span", {}, "Novas em ", el("b", { id: "contagem" }, "--:--:--"))));
  atualizarContagem();

  if (d.membros.length < d.minimo) { p.append(cartaoFaltaGente()); return; }

  const ordem = [...d.slots].sort((a, b) => (a.votou === b.votou ? a.slot - b.slot : a.votou ? 1 : -1));
  const faltam = d.slots.filter((s) => !s.votou).length;
  if (faltam === 0) p.append(el("p", { class: "miudo claro", style: "margin:0 0 14px" }, "Você votou nas 3 de hoje. Volta amanhã pra mais! 😈"));
  for (const s of ordem) p.append(cartaoPergunta(s));
  p.append(el("button", { class: "botao zap", onclick: () => abrirWhatsApp(textoCobranca()) }, "💬 Cobrar a galera no zap"));
}

function cartaoFaltaGente() {
  const d = estado.dados;
  const falta = d.minimo - d.membros.length;
  const c = el("div", { class: "cartao convite" },
    el("p", { class: "etiqueta" }, "Pra começar"),
    el("div", { class: "grande" }, `+${falta}`),
    el("h2", { style: "margin:8px 0 0" }, falta === 1 ? "Falta só 1 pessoa!" : `Faltam ${falta} pessoas`),
    el("p", { class: "quem-esta" }, `As perguntas liberam quando o grupo tiver ${d.minimo} pessoas. Manda o link no zap:`),
    el("div", { class: "quem" }, d.membros.map((m) => el("span", { class: "chip" }, avatar(m), m.apelido))),
    el("button", { class: "botao zap", onclick: () => abrirWhatsApp(textoConvite()) }, "💬 Convidar pelo WhatsApp"),
    el("button", { class: "botao", onclick: () => copiar(linkGrupo(), "Link copiado! Manda pra galera") }, "🔗 Copiar link do grupo"));
  if (MODO_DEMO) c.append(caixaDemo());
  return c;
}

function caixaDemo() {
  return el("div", { class: "demo-caixa" },
    el("p", {}, "Modo demonstração: simule amigos entrando pelo link."),
    el("button", { class: "botao pequeno lima", onclick: async () => {
      try { const n = await api.simularAmigo(estado.codigo); avisar(`${n} entrou no grupo!`); await recarregar(); }
      catch (e) { avisar(textoErro(e)); }
    } }, "🤖 Simular amigo entrando"));
}

function cartaoPergunta(s) {
  const d = estado.dados;
  const perg = perguntaDe(d.hoje, s.slot);
  const c = el("div", { class: "cartao pergunta-card" },
    el("span", { class: "pergunta-num" }, `${s.slot + 1} DE ${POR_DIA}`),
    el("div", { class: "pergunta-emoji", "aria-hidden": "true" }, perg.emoji),
    el("h2", { class: "pergunta" }, perg.texto));

  if (!s.votou) {
    const sel = estado.selecao[s.slot];
    const grade = el("div", { class: "votos", role: "radiogroup", "aria-label": "Em quem você vota?" });
    for (const m of d.membros) {
      grade.append(el("button", {
        class: "voto" + (sel === m.id ? " escolhido" : ""), role: "radio", "aria-checked": String(sel === m.id),
        disabled: estado.enviando,
        onclick: () => { estado.selecao[s.slot] = m.id; desenharHoje(); },
        "aria-label": m.apelido + (m.id === d.eu ? " (você)" : ""),
      }, avatar(m), el("span", { class: "nome" }, m.apelido, m.id === d.eu ? el("small", { class: "tag-voce" }, "você") : null)));
    }
    c.append(grade);
    c.append(el("button", {
      class: "botao principal confirmar", disabled: sel == null || estado.enviando,
      onclick: () => votar(s.slot),
    }, sel == null ? "Escolhe alguém 👆" : `Votar em ${apelidoDe(sel)}`));
    c.append(el("p", { class: "miudo" }, "🤫 Voto secreto. Ninguém vê em quem você votou."));
    return c;
  }

  if (!s.liberado) {
    const pct = Math.min(100, Math.round((s.votos / d.maioria) * 100));
    const faltam = d.maioria - s.votos;
    c.append(el("div", { class: "aguardando" },
      el("div", { class: "grande" }, "✅ Votado!"),
      el("div", { class: "progresso" }, el("div", { style: `width:${pct}%` })),
      el("div", {}, `${plural(s.votos, "voto", "votos")} de ${d.membros.length}. `,
        el("b", {}, faltam === 1 ? "Falta 1 voto" : `Faltam ${faltam} votos`), " pro resultado abrir.")));
    return c;
  }

  // resultado liberado
  const cont = s.contagem || [];
  const { max, quem } = vencedores(cont);
  c.append(el("div", { class: "vencedor" },
    el("div", { class: "coroa", "aria-hidden": "true" }, quem.length > 1 ? "🤝" : "🏆"),
    el("div", { class: "nome-v" }, quem.length ? nomesJuntos(quem) : "Ninguém"),
    el("p", {}, quem.length > 1 ? `empate com ${plural(max, "voto", "votos")} cada` : `com ${plural(max, "voto", "votos")} de ${plural(s.votos, "voto", "votos")}`)));
  c.append(barras(cont));
  c.append(el("div", { class: "linha-botoes" },
    el("button", { class: "botao lima pequeno", onclick: (ev) => compartilharImagem(ev.currentTarget, () => cardResultado(perg, cont, s.votos), `pior-do-grupo-${perg.numero}`) }, "📸 Stories"),
    el("button", { class: "botao zap pequeno", onclick: () => abrirWhatsApp(textoResultado(perg, cont)) }, "💬 WhatsApp")));
  if (s.votos < d.membros.length) c.append(el("p", { class: "miudo" }, "O placar ainda pode mudar: dá pra votar até meia-noite."));
  return c;
}

function barras(cont) {
  const total = cont.reduce((a, c) => a + c.qtd, 0) || 1;
  const { max } = vencedores(cont);
  const caixa = el("div", { class: "barras" });
  for (const c of ordenar(cont)) {
    const pct = Math.round((c.qtd / total) * 100);
    const cheia = el("div", { class: "barra-cheia" });
    caixa.append(el("div", { class: "barra" + (c.qtd === max ? " top" : "") },
      el("div", { class: "barra-topo" }, el("span", {}, apelidoDe(c.alvo) + (c.alvo === estado.dados.eu ? " (você)" : "")), el("span", {}, plural(c.qtd, "voto", "votos"))),
      el("div", { class: "barra-trilho" }, cheia)));
    if (document.body.classList.contains("quieto")) cheia.style.width = pct + "%";
    else requestAnimationFrame(() => requestAnimationFrame(() => (cheia.style.width = pct + "%")));
  }
  return caixa;
}

async function votar(slot) {
  const alvo = estado.selecao[slot];
  if (alvo == null || estado.enviando) return;
  estado.enviando = true;
  desenharHoje();
  try {
    estado.dados = await api.votar(estado.codigo, estado.token, estado.dados.hoje, slot, alvo);
    delete estado.selecao[slot];
    avisar("Voto secreto enviado 🤫");
  } catch (e) {
    console.error(e);
    avisar(textoErro(e));
    if (e.codigo === "dia_mudou") { estado.enviando = false; estado.selecao = {}; return recarregar(); }
  } finally {
    estado.enviando = false;
  }
  desenharHoje();
}

function textoCobranca() {
  return `Bora votar no "${estado.dados.nome}"! 😈 O resultado de hoje só abre quando a maioria votar.\n👉 ${linkGrupo()}`;
}
function textoResultado(perg, cont) {
  const medalhas = ["🏆", "🥈", "🥉"];
  const linhas = ordenar(cont).slice(0, 3).map((c, i) => `${medalhas[i]} ${apelidoDe(c.alvo)} (${plural(c.qtd, "voto", "votos")})`);
  return `😈 O pior do grupo: "${perg.texto}"\n${linhas.join("\n")}\nVoto secreto. Vem votar: ${linkGrupo()}`;
}

// ---------- aba Ranking ----------
function desenharRanking() {
  const d = estado.dados;
  const p = $("painel-ranking");
  p.replaceChildren();
  const cont = d.ranking || [];
  const c = el("div", { class: "cartao" });
  p.append(c);

  if (!cont.length) {
    c.append(el("div", { class: "vazio" },
      el("div", { style: "font-size:44px" }, "😇"),
      el("p", {}, "Ainda ninguém levou voto. Votem nas perguntas de hoje e o ranking aparece aqui.")));
  } else {
    const { max, quem } = vencedores(cont);
    c.append(el("div", { class: "titulo-rank" },
      el("p", { class: "etiqueta" }, quem.length > 1 ? "Os piores do grupo" : "O pior do grupo"),
      el("div", { class: "coroa", "aria-hidden": "true" }, "👑"),
      el("div", { class: "nome-v" }, nomesJuntos(quem)),
      el("p", { class: "miudo", style: "margin-top:8px" }, `${plural(max, "voto", "votos")} no total`)));
    const lista = el("div", { class: "ranking" });
    const ordem = ordenar(cont);
    const semVoto = d.membros.filter((m) => !cont.some((x) => x.alvo === m.id));
    let pos = 0, ultimo = null;
    ordem.forEach((x, i) => {
      if (x.qtd !== ultimo) { pos = i + 1; ultimo = x.qtd; }
      const m = d.membros.find((mm) => mm.id === x.alvo) || { id: x.alvo, apelido: "?" };
      lista.append(el("div", { class: "pos" + (x.qtd === max ? " primeiro" : "") },
        el("span", { class: "n" }, pos === 1 ? "👑" : pos + "º"),
        el("span", { class: "quem-r" }, avatar(m), el("span", {}, m.apelido + (m.id === d.eu ? " (você)" : ""))),
        el("span", { class: "q" }, x.qtd)));
    });
    for (const m of semVoto) {
      lista.append(el("div", { class: "pos" },
        el("span", { class: "n" }, "😇"),
        el("span", { class: "quem-r" }, avatar(m), el("span", {}, m.apelido + (m.id === d.eu ? " (você)" : ""))),
        el("span", { class: "q" }, 0)));
    }
    c.append(lista);
    c.append(el("div", { class: "linha-botoes" },
      el("button", { class: "botao lima pequeno", onclick: (ev) => compartilharImagem(ev.currentTarget, () => cardRanking(cont), "pior-do-grupo-ranking") }, "📸 Stories"),
      el("button", { class: "botao zap pequeno", onclick: () => abrirWhatsApp(textoRanking(cont)) }, "💬 WhatsApp")));
    c.append(el("p", { class: "miudo" }, "Conta os votos das perguntas que já fecharam (e as de hoje que você já pode ver)."));
  }

  if (d.historico?.length) {
    const h = el("div", { class: "cartao" }, el("h2", {}, "Últimos resultados"));
    const lista = el("div", { class: "historico" });
    for (const r of d.historico) {
      const perg = perguntaDe(r.dia, r.slot);
      const { max, quem } = vencedores(r.contagem);
      lista.append(el("div", { class: "hist" },
        el("div", { class: "d" }, dataBonita(r.dia)),
        el("div", { class: "p" }, `${perg.emoji} ${perg.texto}`),
        el("div", { class: "w" }, `🏆 ${nomesJuntos(quem)} · ${plural(max, "voto", "votos")}`)));
    }
    h.append(lista);
    p.append(h);
  }
}

function textoRanking(cont) {
  const linhas = ordenar(cont).slice(0, 5).map((c, i) => `${i === 0 ? "👑" : i + 1 + "."} ${apelidoDe(c.alvo)} (${plural(c.qtd, "voto", "votos")})`);
  return `😈 Ranking do pior do grupo "${estado.dados.nome}":\n${linhas.join("\n")}\nVoto secreto. Vem votar: ${linkGrupo()}`;
}

// ---------- aba Galera ----------
function desenharGalera() {
  const d = estado.dados;
  const p = $("painel-galera");
  p.replaceChildren();
  const c = el("div", { class: "cartao" },
    el("h2", {}, `Quem tá no grupo (${d.membros.length})`),
    el("div", { class: "membros" }, d.membros.map((m) =>
      el("div", { class: "membro" }, avatar(m), m.apelido, m.id === d.eu ? el("span", { class: "tag-voce" }, "você") : null))),
    el("button", { class: "botao zap", onclick: () => abrirWhatsApp(textoConvite()) }, "💬 Convidar pelo WhatsApp"),
    el("button", { class: "botao", onclick: () => copiar(linkGrupo(), "Link copiado! Manda pra galera") }, "🔗 Copiar link do grupo"));
  if (MODO_DEMO) c.append(caixaDemo());
  p.append(c);

  p.append(el("div", { class: "cartao" },
    el("h2", {}, "Privacidade"),
    el("p", { style: "margin:0 0 10px;line-height:1.45" }, "🔑 O link é a chave do grupo: quem tem o link entra. Mande só pra quem é do grupo."),
    el("p", { style: "margin:0 0 10px;line-height:1.45" }, "🤫 Ninguém vê em quem você votou — nem os outros do grupo. Só aparece o total de votos."),
    el("p", { style: "margin:0 0 14px;line-height:1.45" }, "🙅 A gente não pede nome, e-mail nem telefone. Seu acesso fica guardado neste aparelho."),
    el("button", { class: "botao pequeno", onclick: () => {
      if (!confirm("Esquecer este grupo neste aparelho? Pra voltar, você vai precisar do link e de um apelido novo.")) return;
      esquecerGrupo(estado.codigo);
      clearInterval(estado.timer);
      location.hash = "";
    } }, "Esquecer este grupo neste aparelho")));
}

// ---------- telas de entrada ----------
async function telaEntrar(codigo) {
  let info;
  try { info = await api.info(codigo); }
  catch (e) {
    if (e.codigo === "grupo_nao_existe") return telaErro();
    return telaErro("Não deu pra carregar", textoErro(e));
  }
  $("entrar-nome").textContent = info.nome;
  const a = info.apelidos;
  $("entrar-quem").textContent = a.length === 0 ? "Ninguém entrou ainda." :
    a.length <= 3 ? `${a.join(", ")} já ${a.length === 1 ? "está" : "estão"} lá. 👀` :
    `${a.slice(0, 3).join(", ")} e mais ${a.length - 3} já estão lá. 👀`;
  mostrarTela("tela-entrar");
}

function telaErro(titulo = "Grupo não encontrado", texto = "O link pode estar incompleto. Pede pra mandarem de novo.") {
  $("erro-titulo").textContent = titulo;
  $("erro-texto").textContent = texto;
  mostrarTela("tela-erro");
}

function telaInicio() {
  clearInterval(estado.timer);
  estado.codigo = null;
  document.title = "O pior do grupo";
  const g = Object.entries(meusGrupos()).filter(([, v]) => v.token).sort((a, b) => (b[1].visto || 0) - (a[1].visto || 0));
  $("meus-grupos").hidden = g.length === 0;
  $("lista-grupos").replaceChildren(...g.map(([codigo, v]) => el("a", { class: "item-grupo", href: "#" + codigo }, v.nome || "Grupo")));
  mostrarTela("tela-inicio");
}

$("form-criar").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const botao = ev.submitter || ev.target.querySelector("button");
  botao.disabled = true;
  try {
    const token = tokenNovo();
    const nome = $("criar-nome").value, apelido = $("criar-apelido").value;
    const r = await api.criar(nome, apelido, token);
    guardarGrupo(r.codigo, { token, nome: nome.trim() });
    $("form-criar").reset();
    location.hash = r.codigo;
  } catch (e) { console.error(e); avisar(textoErro(e)); }
  finally { botao.disabled = false; }
});

$("form-entrar").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const botao = ev.submitter || ev.target.querySelector("button");
  botao.disabled = true;
  const codigo = estado.codigo;
  try {
    const token = meusGrupos()[codigo]?.token || tokenNovo();
    await api.entrar(codigo, $("entrar-apelido").value, token);
    guardarGrupo(codigo, { token });
    $("form-entrar").reset();
    await carregarGrupo(codigo);
    avisar("Você entrou! 😈");
  } catch (e) { console.error(e); avisar(textoErro(e)); }
  finally { botao.disabled = false; }
});

for (const b of document.querySelectorAll(".abas button")) {
  b.addEventListener("click", () => { estado.aba = b.dataset.aba; desenharGrupo(); });
}
$("btn-convidar-topo").addEventListener("click", convidar);

// ---------- cards de compartilhar (1080x1920, pros stories) ----------
const F = '"Rubik", system-ui, sans-serif';
const COR = { fundo: "#2A0E4F", fundo2: "#3B1670", lima: "#C6FF3D", brasa: "#FF4D2E", papel: "#FFF7EC", tinta: "#1A0933", claro: "#D9C9F5" };

function quebrar(ctx, texto, largura) {
  const linhas = []; let atual = "";
  for (const p of texto.split(" ")) {
    const t = atual ? atual + " " + p : p;
    if (ctx.measureText(t).width > largura && atual) { linhas.push(atual); atual = p; } else atual = t;
  }
  if (atual) linhas.push(atual);
  return linhas;
}
function retangulo(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function caber(ctx, texto, peso, tamanho, largura) {
  let t = tamanho;
  ctx.font = `${peso} ${t}px ${F}`;
  while (ctx.measureText(texto).width > largura && t > 30) { t -= 4; ctx.font = `${peso} ${t}px ${F}`; }
  return t;
}
function adesivo(ctx, texto, cx, cy, tamanho, fundo, cor, giro = -0.04) {
  ctx.save();
  ctx.translate(cx, cy); ctx.rotate(giro);
  const t = caber(ctx, texto, 900, tamanho, 860);
  const w = ctx.measureText(texto).width + t * 0.7, h = t * 1.35;
  ctx.fillStyle = COR.tinta; retangulo(ctx, -w / 2, -h / 2 + 12, w, h, 28); ctx.fill();
  ctx.fillStyle = fundo; retangulo(ctx, -w / 2, -h / 2, w, h, 28); ctx.fill();
  ctx.fillStyle = cor; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(texto, 0, 4);
  ctx.restore();
  ctx.textBaseline = "alphabetic";
}

async function telaBase() {
  try { await Promise.all([document.fonts.load(`900 100px ${F}`), document.fonts.load(`700 40px ${F}`)]); } catch { /* fonte do sistema */ }
  const W = 1080, H = 1920;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d");
  ctx.fillStyle = COR.fundo; ctx.fillRect(0, 0, W, H);
  // bolhas de fundo
  ctx.fillStyle = "rgba(198,255,61,0.10)"; ctx.beginPath(); ctx.arc(140, 260, 300, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "rgba(255,77,46,0.16)"; ctx.beginPath(); ctx.arc(980, 1200, 380, 0, Math.PI * 2); ctx.fill();
  // marca
  ctx.fillStyle = COR.papel; ctx.font = `900 66px ${F}`; ctx.textAlign = "left";
  ctx.fillText("o pior", 90, 170);
  ctx.save(); ctx.translate(90, 192); ctx.rotate(-0.05);
  const w = ctx.measureText("do grupo").width + 36;
  ctx.fillStyle = COR.lima; retangulo(ctx, 0, 0, w, 86, 18); ctx.fill();
  ctx.fillStyle = COR.tinta; ctx.fillText("do grupo", 18, 66);
  ctx.restore();
  ctx.font = "120px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif";
  ctx.textAlign = "right"; ctx.fillText("😈", W - 90, 250);
  // rodapé
  ctx.textAlign = "center"; ctx.fillStyle = COR.papel;
  ctx.fillStyle = COR.claro; ctx.font = `700 34px ${F}`;
  ctx.fillText("votação secreta entre amigos · 3 perguntas por dia", W / 2, 1660);
  ctx.fillStyle = COR.papel;
  ctx.font = `900 54px ${F}`; ctx.fillText("Monte o seu grupo 👇", W / 2, 1760);
  ctx.fillStyle = COR.lima; ctx.font = `700 42px ${F}`; ctx.fillText(enderecoPublico(), W / 2, 1830);
  return { cv, ctx, W, H };
}

async function cardResultado(perg, cont, totalVotos) {
  const { cv, ctx, W } = await telaBase();
  const { max, quem } = vencedores(cont);
  // cartão da pergunta
  const cx = 70, cy = 340, cw = W - 140;
  ctx.font = `900 72px ${F}`;
  let tam = 72, linhas = quebrar(ctx, perg.texto, cw - 120);
  while (linhas.length > 4 && tam > 48) { tam -= 6; ctx.font = `900 ${tam}px ${F}`; linhas = quebrar(ctx, perg.texto, cw - 120); }
  const ch = 210 + linhas.length * tam * 1.1;
  ctx.fillStyle = COR.tinta; retangulo(ctx, cx, cy + 14, cw, ch, 44); ctx.fill();
  ctx.fillStyle = COR.papel; retangulo(ctx, cx, cy, cw, ch, 44); ctx.fill();
  ctx.textAlign = "left"; ctx.fillStyle = "#6E5F86"; ctx.font = `800 36px ${F}`;
  ctx.fillText("VOTAÇÃO SECRETA 🤫", cx + 60, cy + 90);
  ctx.fillStyle = COR.tinta; ctx.font = `900 ${tam}px ${F}`;
  let y = cy + 90 + tam * 1.3;
  for (const l of linhas) { ctx.fillText(l, cx + 60, y); y += tam * 1.1; }

  // vencedor
  y = cy + ch + 150;
  ctx.textAlign = "center"; ctx.font = "130px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif";
  ctx.fillText(quem.length > 1 ? "🤝" : "🏆", W / 2, y);
  y += 150;
  adesivo(ctx, quem.length ? nomesJuntos(quem) : "Ninguém", W / 2, y, 130, COR.brasa, "#fff");
  y += 150;
  ctx.fillStyle = COR.papel; ctx.font = `800 46px ${F}`; ctx.textAlign = "center";
  ctx.fillText(quem.length > 1 ? `empate com ${plural(max, "voto", "votos")}` : `levou ${plural(max, "voto", "votos")} de ${totalVotos}`, W / 2, y);

  // pódio
  y += 90;
  const outros = ordenar(cont).filter((c) => !quem.includes(c.alvo)).slice(0, 3);
  const larg = cw - 80, px = cx + 40;
  for (const c of outros) {
    if (y > 1620) break;
    ctx.textAlign = "left"; ctx.fillStyle = COR.claro; ctx.font = `700 40px ${F}`;
    let nome = apelidoDe(c.alvo); if (nome.length > 18) nome = nome.slice(0, 17) + "…";
    ctx.fillText(nome, px, y);
    ctx.textAlign = "right"; ctx.fillText(plural(c.qtd, "voto", "votos"), px + larg, y);
    ctx.fillStyle = COR.fundo2; retangulo(ctx, px, y + 18, larg, 26, 13); ctx.fill();
    ctx.fillStyle = COR.lima; retangulo(ctx, px, y + 18, Math.max(26, (larg * c.qtd) / (max || 1)), 26, 13); ctx.fill();
    y += 100;
  }
  return new Promise((r) => cv.toBlob(r, "image/png"));
}

async function cardRanking(cont) {
  const { cv, ctx, W } = await telaBase();
  const { quem } = vencedores(cont);
  ctx.textAlign = "center"; ctx.fillStyle = COR.claro; ctx.font = `800 40px ${F}`;
  let nomeG = estado.dados.nome; if (nomeG.length > 28) nomeG = nomeG.slice(0, 27) + "…";
  ctx.fillText(`RANKING · ${nomeG.toUpperCase()}`, W / 2, 430);
  ctx.font = "150px system-ui, 'Apple Color Emoji', 'Segoe UI Emoji', sans-serif";
  ctx.fillText("👑", W / 2, 620);
  adesivo(ctx, nomesJuntos(quem), W / 2, 760, 130, COR.brasa, "#fff");
  ctx.fillStyle = COR.papel; ctx.font = `900 56px ${F}`;
  ctx.fillText(quem.length > 1 ? "são os piores do grupo" : "é o pior do grupo", W / 2, 920);

  let y = 1030;
  const px = 110, larg = W - 220;
  ordenar(cont).slice(0, 5).forEach((c, i) => {
    const primeiro = quem.includes(c.alvo);
    ctx.fillStyle = primeiro ? COR.lima : COR.papel;
    retangulo(ctx, px, y, larg, 110, 30); ctx.fill();
    ctx.fillStyle = COR.tinta; ctx.textAlign = "left"; ctx.font = `900 48px ${F}`;
    let nome = apelidoDe(c.alvo); if (nome.length > 16) nome = nome.slice(0, 15) + "…";
    ctx.fillText(`${i + 1}º  ${nome}`, px + 40, y + 72);
    ctx.textAlign = "right"; ctx.fillText(String(c.qtd), px + larg - 40, y + 72);
    y += 130;
  });
  return new Promise((r) => cv.toBlob(r, "image/png"));
}

async function compartilharImagem(botao, gerar, nomeArquivo) {
  botao.disabled = true;
  try {
    const blob = await gerar();
    const arquivo = new File([blob], nomeArquivo + ".png", { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
      // Nos stories vai só o endereço público — nunca o link secreto do grupo.
      await navigator.share({ files: [arquivo], text: `Monte o seu grupo: ${linkPublico()}` });
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = arquivo.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      avisar("Imagem salva! Posta nos stories 📸");
    }
  } catch (e) {
    if (e.name !== "AbortError") { console.error(e); avisar("Não deu pra gerar a imagem."); }
  } finally { botao.disabled = false; }
}

// ---------- início ----------
function rota() {
  const codigo = location.hash.replace(/^#/, "").trim();
  if (/^[0-9a-f]{32}$/i.test(codigo)) carregarGrupo(codigo.toLowerCase());
  else if (codigo) telaErro();
  else telaInicio();
}
window.addEventListener("hashchange", rota);
$("aviso-demo").hidden = !MODO_DEMO;
rota();

// usado só pra testes no console
window.__pdg = { estado, cardResultado, cardRanking, ErroApp };
