-- O pior do grupo — banco (Supabase / Postgres)
-- Rodar uma vez no SQL Editor do projeto Supabase. Pode rodar de novo sem estragar nada.
--
-- Tudo tem o prefixo grupo_ para não misturar com outros apps no mesmo projeto.
-- Ninguém lê nem escreve nas tabelas diretamente (RLS ligado e sem policies):
-- o site só chama as funções grupo_info, grupo_criar, grupo_entrar, grupo_estado e grupo_votar.
--
-- Regras (validadas aqui no servidor, não no navegador):
--   * O código do grupo (32 caracteres aleatórios) é o "segredo": quem tem o link entra.
--   * Cada pessoa entra só com um apelido. O navegador guarda um token aleatório;
--     aqui fica só o hash (sha256) dele.
--   * 3 perguntas por dia por grupo (dia no horário de Brasília). Precisa de 3 pessoas pra jogar.
--   * Um voto por pessoa por pergunta. Não dá pra votar em quem não é do grupo.
--   * Voto secreto: "quem votou" e "em quem" ficam em tabelas separadas, sem ligação.
--   * O resultado de hoje abre quando mais da metade votou — e só pra quem já votou.
--     Depois de aberto, não fecha mais (mesmo se entrar gente nova).
--     À meia-noite a pergunta fecha e o resultado fica visível pra todo mundo do grupo.

create table if not exists public.grupo_grupos (
  id        bigint generated always as identity primary key,
  codigo    text        not null unique,
  nome      text        not null,
  criado_em timestamptz not null default now()
);

create table if not exists public.grupo_membros (
  id         bigint generated always as identity primary key,
  grupo_id   bigint      not null references public.grupo_grupos (id) on delete cascade,
  apelido    text        not null,
  token_hash text        not null,
  criado_em  timestamptz not null default now(),
  unique (grupo_id, token_hash)
);
create unique index if not exists grupo_membros_apelido on public.grupo_membros (grupo_id, lower(apelido));

-- Quem já votou em cada pergunta (sem dizer em quem).
create table if not exists public.grupo_votou (
  grupo_id  bigint   not null references public.grupo_grupos (id) on delete cascade,
  dia       date     not null,
  slot      smallint not null check (slot between 0 and 2),
  membro_id bigint   not null references public.grupo_membros (id) on delete cascade,
  primary key (grupo_id, dia, slot, membro_id)
);

-- Os votos (sem dizer quem votou). Sem id e sem horário de propósito.
create table if not exists public.grupo_votos (
  grupo_id bigint   not null references public.grupo_grupos (id) on delete cascade,
  dia      date     not null,
  slot     smallint not null check (slot between 0 and 2),
  alvo_id  bigint   not null references public.grupo_membros (id) on delete cascade
);
create index if not exists grupo_votos_idx on public.grupo_votos (grupo_id, dia, slot);

-- Perguntas de hoje cujo resultado já abriu (fica aberto mesmo se entrar mais gente depois).
create table if not exists public.grupo_liberados (
  grupo_id bigint   not null references public.grupo_grupos (id) on delete cascade,
  dia      date     not null,
  slot     smallint not null check (slot between 0 and 2),
  primary key (grupo_id, dia, slot)
);

alter table public.grupo_grupos  enable row level security;
alter table public.grupo_membros enable row level security;
alter table public.grupo_votou   enable row level security;
alter table public.grupo_votos   enable row level security;
alter table public.grupo_liberados enable row level security;
-- Sem policies de propósito: acesso direto às tabelas fica bloqueado.
revoke all on public.grupo_grupos, public.grupo_membros, public.grupo_votou, public.grupo_votos, public.grupo_liberados from anon, authenticated;

-- ---------- funções internas (não liberadas para o site) ----------

create or replace function public.grupo__hoje()
returns date language sql stable set search_path = public as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

create or replace function public.grupo__hash(p_token text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
$$;

create or replace function public.grupo__apelido(p_apelido text)
returns text language plpgsql immutable set search_path = public as $$
declare a text := regexp_replace(btrim(coalesce(p_apelido, '')), '\s+', ' ', 'g');
begin
  a := regexp_replace(a, '[[:cntrl:]<>]', '', 'g');
  if char_length(a) < 1 or char_length(a) > 20 then raise exception 'apelido_invalido'; end if;
  return a;
end;
$$;

create or replace function public.grupo__token_ok(p_token text)
returns void language plpgsql immutable set search_path = public as $$
begin
  if p_token is null or char_length(p_token) < 32 or char_length(p_token) > 100 then
    raise exception 'token_invalido';
  end if;
end;
$$;

revoke all on function public.grupo__hoje() from public, anon, authenticated;
revoke all on function public.grupo__hash(text) from public, anon, authenticated;
revoke all on function public.grupo__apelido(text) from public, anon, authenticated;
revoke all on function public.grupo__token_ok(text) from public, anon, authenticated;

-- ---------- funções do site ----------

-- Antes de entrar: nome do grupo e quem já está lá.
create or replace function public.grupo_info(p_codigo text)
returns json language plpgsql stable security definer set search_path = public as $$
declare g public.grupo_grupos;
begin
  select * into g from public.grupo_grupos where codigo = p_codigo;
  if not found then raise exception 'grupo_nao_existe'; end if;
  return json_build_object(
    'nome', g.nome,
    'apelidos', (select coalesce(json_agg(m.apelido order by m.id), '[]'::json)
                 from public.grupo_membros m where m.grupo_id = g.id));
end;
$$;

create or replace function public.grupo_criar(p_nome text, p_apelido text, p_token text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare
  v_nome text := regexp_replace(btrim(coalesce(p_nome, '')), '\s+', ' ', 'g');
  v_codigo text := replace(gen_random_uuid()::text, '-', '');
  v_grupo bigint;
begin
  perform public.grupo__token_ok(p_token);
  v_nome := regexp_replace(v_nome, '[[:cntrl:]<>]', '', 'g');
  if char_length(v_nome) < 1 or char_length(v_nome) > 30 then raise exception 'nome_invalido'; end if;

  insert into public.grupo_grupos (codigo, nome) values (v_codigo, v_nome) returning id into v_grupo;
  insert into public.grupo_membros (grupo_id, apelido, token_hash)
  values (v_grupo, public.grupo__apelido(p_apelido), public.grupo__hash(p_token));
  return json_build_object('codigo', v_codigo);
end;
$$;

create or replace function public.grupo_entrar(p_codigo text, p_apelido text, p_token text)
returns json language plpgsql volatile security definer set search_path = public as $$
declare g public.grupo_grupos;
begin
  perform public.grupo__token_ok(p_token);
  select * into g from public.grupo_grupos where codigo = p_codigo for update;
  if not found then raise exception 'grupo_nao_existe'; end if;

  if exists (select 1 from public.grupo_membros
             where grupo_id = g.id and token_hash = public.grupo__hash(p_token)) then
    return json_build_object('ok', true);
  end if;
  if (select count(*) from public.grupo_membros where grupo_id = g.id) >= 30 then
    raise exception 'grupo_cheio';
  end if;
  begin
    insert into public.grupo_membros (grupo_id, apelido, token_hash)
    values (g.id, public.grupo__apelido(p_apelido), public.grupo__hash(p_token));
  exception when unique_violation then
    raise exception 'apelido_em_uso';
  end;
  return json_build_object('ok', true);
end;
$$;

-- Tudo o que a tela do grupo precisa, já filtrado pelo que essa pessoa pode ver.
create or replace function public.grupo_estado(p_codigo text, p_token text)
returns json language plpgsql stable security definer set search_path = public as $$
declare
  g public.grupo_grupos;
  v_eu bigint;
  v_hoje date := public.grupo__hoje();
  v_maioria int;
begin
  select * into g from public.grupo_grupos where codigo = p_codigo;
  if not found then raise exception 'grupo_nao_existe'; end if;
  select id into v_eu from public.grupo_membros
   where grupo_id = g.id and token_hash = public.grupo__hash(p_token);
  if not found then raise exception 'nao_membro'; end if;
  select count(*) / 2 + 1 into v_maioria from public.grupo_membros where grupo_id = g.id;

  return (
    with s as (
      select x::smallint as slot,
             (select count(*) from public.grupo_votou vv
               where vv.grupo_id = g.id and vv.dia = v_hoje and vv.slot = x) as votos,
             exists (select 1 from public.grupo_votou vv
               where vv.grupo_id = g.id and vv.dia = v_hoje and vv.slot = x and vv.membro_id = v_eu) as votou
        from generate_series(0, 2) x
    ),
    h as (select s.*,
                 (s.votos >= v_maioria or exists (select 1 from public.grupo_liberados l
                    where l.grupo_id = g.id and l.dia = v_hoje and l.slot = s.slot)) as liberado
            from s),
    -- contagens que essa pessoa pode ver: dias passados + perguntas de hoje liberadas em que ela já votou
    c as (
      select v.dia, v.slot, v.alvo_id, count(*) as qtd
        from public.grupo_votos v
       where v.grupo_id = g.id
         and (v.dia < v_hoje
              or (v.dia = v_hoje and exists (select 1 from h where h.slot = v.slot and h.liberado and h.votou)))
       group by v.dia, v.slot, v.alvo_id
    )
    select json_build_object(
      'hoje', v_hoje,
      'nome', g.nome,
      'criado_dia', (g.criado_em at time zone 'America/Sao_Paulo')::date,
      'eu', v_eu,
      'minimo', 3,
      'maioria', v_maioria,
      'membros', (select coalesce(json_agg(json_build_object('id', m.id, 'apelido', m.apelido) order by m.id), '[]'::json)
                    from public.grupo_membros m where m.grupo_id = g.id),
      'slots', (select json_agg(json_build_object(
                  'slot', h.slot, 'votos', h.votos, 'votou', h.votou, 'liberado', h.liberado,
                  'contagem', case when h.liberado and h.votou then
                    (select coalesce(json_agg(json_build_object('alvo', c.alvo_id, 'qtd', c.qtd)), '[]'::json)
                       from c where c.dia = v_hoje and c.slot = h.slot) end
                ) order by h.slot) from h),
      'ranking', (select coalesce(json_agg(json_build_object('alvo', r.alvo_id, 'qtd', r.qtd)), '[]'::json)
                    from (select c.alvo_id, sum(c.qtd) as qtd from c group by c.alvo_id) r),
      'historico', (select coalesce(json_agg(json_build_object('dia', d.dia, 'slot', d.slot, 'contagem', d.cont)
                                             order by d.dia desc, d.slot), '[]'::json)
                      from (select c.dia, c.slot, json_agg(json_build_object('alvo', c.alvo_id, 'qtd', c.qtd)) as cont
                              from c where c.dia < v_hoje and c.dia >= v_hoje - 7
                             group by c.dia, c.slot) d)
    )
  );
end;
$$;

create or replace function public.grupo_votar(p_codigo text, p_token text, p_dia date, p_slot smallint, p_alvo bigint)
returns json language plpgsql volatile security definer set search_path = public as $$
declare
  g public.grupo_grupos;
  v_eu bigint;
begin
  select * into g from public.grupo_grupos where codigo = p_codigo;
  if not found then raise exception 'grupo_nao_existe'; end if;
  select id into v_eu from public.grupo_membros
   where grupo_id = g.id and token_hash = public.grupo__hash(p_token);
  if not found then raise exception 'nao_membro'; end if;

  if p_dia is distinct from public.grupo__hoje() then raise exception 'dia_mudou'; end if;
  if p_slot is null or p_slot < 0 or p_slot > 2 then raise exception 'pergunta_invalida'; end if;
  if (select count(*) from public.grupo_membros where grupo_id = g.id) < 3 then
    raise exception 'poucos_membros';
  end if;
  if not exists (select 1 from public.grupo_membros where id = p_alvo and grupo_id = g.id) then
    raise exception 'alvo_invalido';
  end if;

  insert into public.grupo_votou (grupo_id, dia, slot, membro_id)
  values (g.id, p_dia, p_slot, v_eu)
  on conflict do nothing;
  if found then
    insert into public.grupo_votos (grupo_id, dia, slot, alvo_id) values (g.id, p_dia, p_slot, p_alvo);
    if (select count(*) from public.grupo_votou where grupo_id = g.id and dia = p_dia and slot = p_slot)
       >= (select count(*) / 2 + 1 from public.grupo_membros where grupo_id = g.id) then
      insert into public.grupo_liberados (grupo_id, dia, slot) values (g.id, p_dia, p_slot) on conflict do nothing;
    end if;
  end if;

  return public.grupo_estado(p_codigo, p_token);
end;
$$;

revoke all on function public.grupo_info(text) from public;
revoke all on function public.grupo_criar(text, text, text) from public;
revoke all on function public.grupo_entrar(text, text, text) from public;
revoke all on function public.grupo_estado(text, text) from public;
revoke all on function public.grupo_votar(text, text, date, smallint, bigint) from public;
grant execute on function public.grupo_info(text) to anon, authenticated;
grant execute on function public.grupo_criar(text, text, text) to anon, authenticated;
grant execute on function public.grupo_entrar(text, text, text) to anon, authenticated;
grant execute on function public.grupo_estado(text, text) to anon, authenticated;
grant execute on function public.grupo_votar(text, text, date, smallint, bigint) to anon, authenticated;
