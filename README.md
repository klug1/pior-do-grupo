# O pior do grupo 😈

Votação secreta entre amigos: "quem seria preso primeiro?". Um app Chronos.

## Como funciona (ritmo)
- Alguém cria um grupo e manda o link no WhatsApp. Os amigos entram só com um apelido (sem cadastro, sem senha, sem e-mail).
- Precisa de **3 pessoas** pra liberar as perguntas.
- **3 perguntas novas por dia** por grupo (vira à meia-noite, horário de Brasília). Cada grupo tem uma ordem embaralhada só dele (64 perguntas em `perguntas.js`).
- Cada um vota em alguém do grupo. **Voto secreto**: o banco guarda "quem já votou" e "em quem" em tabelas separadas, sem ligação.
- O resultado abre quando **mais da metade** votou, e só pra quem já votou. Depois de aberto não fecha mais. À meia-noite a pergunta fecha e o resultado fica visível pra todo o grupo.
- **Ranking**: soma dos votos recebidos em todas as perguntas que a pessoa pode ver. O primeiro é "o pior do grupo".
- Cada resultado e o ranking viram imagem 1080x1920 pros stories (só com o endereço público, **nunca** o link do grupo) e texto pro WhatsApp (com o link do grupo).

## Privacidade
- O link do grupo é o segredo: `endereço/#<32 caracteres aleatórios>`. Fica depois do `#`, então nem chega ao servidor do site.
- Cada aparelho guarda um token aleatório; o banco guarda só o hash (sha256).

## Arquivos
- `index.html`, `estilo.css`, `app.js` — o site (HTML/CSS/JS puro, sem build).
- `api.js` — chamadas ao Supabase (`/rest/v1/rpc/grupo_*`) ou o "servidor de mentira" do modo demonstração.
- `config.js` — Supabase vazio = **modo demonstração** (tudo no navegador, botão "Simular amigo entrando").
- `supabase/001_pior_do_grupo.sql` — tabelas `grupo_*` (RLS ligado, sem policies) e funções `security definer`.

## Testar localmente
`python -m http.server 5175` e abrir http://localhost:5175.
No modo demo: `?pessoa=2` simula outra pessoa no mesmo navegador; `?dia=2026-12-01` simula outro dia.
