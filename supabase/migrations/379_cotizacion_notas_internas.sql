-- 379 · Notas internas de la cotización (D-NEXT, Roberto 2026-12-05: «Quote builder needs a place for internal notes»).
-- Una columna de texto en estimator_quotes. Las mismas políticas RLS de la 148 la cubren (son por fila); el cliente
-- la escribe junto al resto del borrador. La hoja del cliente no la lee: nunca se imprime ni se enseña al cliente.
-- El código llega antes que esta migración: sin la columna, guardar y abrir siguen funcionando, sin las notas.

alter table public.estimator_quotes
  add column if not exists internal_notes text not null default '';

-- @ledger-below
insert into public.schema_migrations (name, checksum) values ('379_cotizacion_notas_internas.sql', 'fcff4f080653a7818a5dfe99a454e714b65bf6520fc644c7fee9bb86b75c956b') on conflict (name) do nothing;
