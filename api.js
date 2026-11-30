// Conversa com o servidor (Supabase) — ou, no modo demonstração, com um
// "servidor de mentira" que guarda tudo neste navegador e simula amigos.
// As duas versões seguem as mesmas regras do arquivo supabase/001_pior_do_grupo.sql.

import { CONFIG } from "./config.js";

export const MODO_DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_KEY;
export const FUSO = "America/Sao_Paulo";
export const MINIMO = 3;   // pessoas pra liberar as perguntas
export const POR_DIA = 3;  // perguntas por dia

export class ErroApp extends Error {
  constructor(codigo, detalhe) { super(codigo); this.codigo = codigo; this.detalhe = detalhe; }
}

export function hojeSP() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(new Date());
}

// ---------- servidor de verdade ----------
async function rpc(nome, corpo) {
  let r;
  try {
    r = await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/rpc/${nome}`, {
      method: "POST",
      headers: { apikey: CONFIG.SUPABASE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(corpo),
    });
  } catch (e) {
    throw new ErroApp("sem_internet", e);
  }
  const texto = await r.text();
  let dados = null;
  try { dados = texto ? JSON.parse(texto) : null; } catch { /* resposta estranha */ }
  if (!r.ok) throw new ErroApp((dados && dados.message) || `erro_${r.status}`, texto);
  return dados;
}

const real = {
  info: (codigo) => rpc("grupo_info", { p_codigo: codigo }),
  criar: (nome, apelido, token) => rpc("grupo_criar", { p_nome: nome, p_apelido: apelido, p_token: token }),
  entrar: (codigo, apelido, token) => rpc("grupo_entrar", { p_codigo: codigo, p_apelido: apelido, p_token: token }),
  estado: (codigo, token) => rpc("grupo_estado", { p_codigo: codigo, p_token: token }),
  votar: (codigo, token, dia, slot, alvo) =>
    rpc("grupo_votar", { p_codigo: codigo, p_token: token, p_dia: dia, p_slot: slot, p_alvo: alvo }),
};

// ---------- modo demonstração ----------
const CHAVE_DEMO = "pdg:demo-servidor";
const NOMES_BOTS = ["Bia", "Léo", "Juca", "Mari", "Tavinho", "Duda", "Rafa", "Gabi", "Caio", "Lu", "Nando", "Paty"];

function lerBanco() {
  try { return JSON.parse(localStorage.getItem(CHAVE_DEMO)) || { grupos: {}, seq: 1 }; } catch { return { grupos: {}, seq: 1 }; }
}
function gravarBanco(b) {
  try { localStorage.setItem(CHAVE_DEMO, JSON.stringify(b)); } catch { /* sem armazenamento */ }
}
const espera = () => new Promise((r) => setTimeout(r, 250));

export function diaDemo() {
  const forcado = new URLSearchParams(location.search).get("dia");
  return forcado && /^\d{4}-\d{2}-\d{2}$/.test(forcado) ? forcado : hojeSP();
}

function limparTexto(t, max, erro) {
  const s = String(t ?? "").trim().replace(/\s+/g, " ").replace(/[\u0000-\u001f\u007f<>]/g, "");
  if (s.length < 1 || s.length > max) throw new ErroApp(erro);
  return s;
}
function tokenOk(t) {
  if (!t || t.length < 32 || t.length > 100) throw new ErroApp("token_invalido");
}
function codigoNovo() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function achar(b, codigo) {
  const g = b.grupos[codigo];
  if (!g) throw new ErroApp("grupo_nao_existe");
  return g;
}
function membroPorToken(g, token) {
  const m = g.membros.find((x) => x.token === token);
  if (!m) throw new ErroApp("nao_membro");
  return m;
}

function calcularEstado(g, eu) {
  const hoje = diaDemo();
  const maioria = Math.floor(g.membros.length / 2) + 1;
  const contar = (lista) => {
    const mapa = new Map();
    for (const v of lista) mapa.set(v.alvo, (mapa.get(v.alvo) || 0) + 1);
    return [...mapa].map(([alvo, qtd]) => ({ alvo, qtd }));
  };
  const slots = [0, 1, 2].map((slot) => {
    const quem = g.votou.filter((v) => v.dia === hoje && v.slot === slot);
    const votou = quem.some((v) => v.membro === eu.id);
    const liberado = quem.length >= maioria || (g.liberados || []).includes(hoje + "|" + slot);
    return {
      slot, votos: quem.length, votou, liberado,
      contagem: liberado && votou ? contar(g.votos.filter((v) => v.dia === hoje && v.slot === slot)) : null,
    };
  });
  const visiveis = g.votos.filter((v) => v.dia < hoje || (v.dia === hoje && slots[v.slot].liberado && slots[v.slot].votou));
  const chaves = [...new Set(visiveis.filter((v) => v.dia < hoje && v.dia >= somarDias(hoje, -7)).map((v) => v.dia + "|" + v.slot))];
  const historico = chaves.map((k) => {
    const [dia, s] = k.split("|");
    return { dia, slot: Number(s), contagem: contar(visiveis.filter((v) => v.dia === dia && v.slot === Number(s))) };
  }).sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : a.slot - b.slot));
  return {
    hoje, nome: g.nome, criado_dia: g.criado_dia, eu: eu.id, minimo: MINIMO, maioria,
    membros: g.membros.map((m) => ({ id: m.id, apelido: m.apelido })),
    slots, ranking: contar(visiveis), historico,
  };
}

function somarDias(dia, n) {
  return new Date(Date.parse(dia + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
}

// Os amigos de mentira votam logo depois de você (nem sempre todos).
function botsVotam(g, dia, slot) {
  for (const m of g.membros) {
    if (!m.bot || g.votou.some((v) => v.dia === dia && v.slot === slot && v.membro === m.id)) continue;
    if (Math.random() < 0.15) continue;
    const alvo = g.membros[Math.floor(Math.random() * g.membros.length)];
    g.votou.push({ dia, slot, membro: m.id });
    g.votos.push({ dia, slot, alvo: alvo.id });
  }
}

const demo = {
  async info(codigo) {
    await espera();
    const g = achar(lerBanco(), codigo);
    return { nome: g.nome, apelidos: g.membros.map((m) => m.apelido) };
  },
  async criar(nome, apelido, token) {
    await espera();
    tokenOk(token);
    const b = lerBanco();
    const codigo = codigoNovo();
    b.grupos[codigo] = {
      nome: limparTexto(nome, 30, "nome_invalido"),
      criado_dia: diaDemo(),
      membros: [{ id: b.seq++, apelido: limparTexto(apelido, 20, "apelido_invalido"), token }],
      votou: [], votos: [],
    };
    gravarBanco(b);
    return { codigo };
  },
  async entrar(codigo, apelido, token) {
    await espera();
    tokenOk(token);
    const b = lerBanco();
    const g = achar(b, codigo);
    if (g.membros.some((m) => m.token === token)) return { ok: true };
    if (g.membros.length >= 30) throw new ErroApp("grupo_cheio");
    const a = limparTexto(apelido, 20, "apelido_invalido");
    if (g.membros.some((m) => m.apelido.toLowerCase() === a.toLowerCase())) throw new ErroApp("apelido_em_uso");
    g.membros.push({ id: b.seq++, apelido: a, token });
    gravarBanco(b);
    return { ok: true };
  },
  async estado(codigo, token) {
    await espera();
    const g = achar(lerBanco(), codigo);
    return calcularEstado(g, membroPorToken(g, token));
  },
  async votar(codigo, token, dia, slot, alvo) {
    await espera();
    const b = lerBanco();
    const g = achar(b, codigo);
    const eu = membroPorToken(g, token);
    if (dia !== diaDemo()) throw new ErroApp("dia_mudou");
    if (![0, 1, 2].includes(slot)) throw new ErroApp("pergunta_invalida");
    if (g.membros.length < MINIMO) throw new ErroApp("poucos_membros");
    if (!g.membros.some((m) => m.id === alvo)) throw new ErroApp("alvo_invalido");
    if (!g.votou.some((v) => v.dia === dia && v.slot === slot && v.membro === eu.id)) {
      g.votou.push({ dia, slot, membro: eu.id });
      g.votos.push({ dia, slot, alvo });
      botsVotam(g, dia, slot);
      const maioria = Math.floor(g.membros.length / 2) + 1;
      if (g.votou.filter((v) => v.dia === dia && v.slot === slot).length >= maioria) {
        g.liberados = [...new Set([...(g.liberados || []), dia + "|" + slot])];
      }
    }
    gravarBanco(b);
    return calcularEstado(g, eu);
  },
  // Só existe no modo demonstração: coloca um amigo de mentira no grupo.
  async simularAmigo(codigo) {
    const b = lerBanco();
    const g = achar(b, codigo);
    const livres = NOMES_BOTS.filter((n) => !g.membros.some((m) => m.apelido.toLowerCase() === n.toLowerCase()));
    if (!livres.length || g.membros.length >= 30) throw new ErroApp("grupo_cheio");
    const apelido = livres[Math.floor(Math.random() * livres.length)];
    g.membros.push({ id: b.seq++, apelido, token: "bot-" + codigoNovo(), bot: true });
    gravarBanco(b);
    return apelido;
  },
};

export const api = MODO_DEMO ? demo : real;
