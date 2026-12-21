-- 433: Ayuda — contestar en un hilo mientras un admin usa «Cambiar usuario» (D-NEXT, 2026-12-21).
--
-- ESCRITA, SIN APLICAR. Ayuda 99f9d90f: «if admin is using other users to make tests and sends help request, consider it as
-- admin request not the users request». Dentro de «Cambiar usuario» la sesion ES la de la otra persona (auth.uid() = ella).
--
-- Las SOLICITUDES nuevas no necesitan migracion: /api/help las inserta con la llave de servicio a nombre del admin.
-- Las RESPUESTAS si: el disparador help_message_after_insert avisaria a la persona (campana y telefono) de lo que escribio
-- el admin probando. Esta migracion anade help_reply_while_viewing (solo service_role), que inserta el mensaje a nombre
-- del admin y se salta ESE aviso. Sin la 433, la app no manda la respuesta y le dice al admin que vuelva a su cuenta.
--
-- help_message_after_insert se re-crea desde la definicion VIVA (produccion, 2026-12-21, la de la 386); solo se anade la
-- salida marcada «-- 433». Sin begin/commit propios. No toca filas, politicas, roles de conexion ni la base.
-- Para deshacer: drop function public.help_reply_while_viewing(uuid, uuid, uuid, text); volver a crear
-- help_message_after_insert con el cuerpo de la 386; borrar la fila del registro.

CREATE OR REPLACE FUNCTION public.help_message_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  s       public.help_requests%rowtype;
  destino uuid;
  asomo   text;
  donde   text;
begin
  if NEW.author_id is null then return NEW; end if;
  -- 433: lo escribe un admin mientras «ve como» la persona (help_reply_while_viewing): queda en el hilo, sin campana.
  if current_setting('rtg.ayuda_viendo_como', true) = NEW.id::text then return NEW; end if; -- 433
  select * into s from public.help_requests r where r.id = NEW.request_id;
  if not found then return NEW; end if;

  -- Lo justo del mensaje para reconocerlo en la campana, en una linea.
  asomo := btrim(regexp_replace(NEW.body, '\s+', ' ', 'g'));
  if char_length(asomo) > 60 then asomo := rtrim(left(asomo, 59)) || '…'; end if;

  -- Desde donde se pidio la ayuda, entre parentesis y con tope: la campana es estrecha. El aviso al admin va en
  -- ingles, como hasta ahora, y por eso se lee `location_en`.
  donde := btrim(coalesce(s.location_en, ''));
  if char_length(donde) > 80 then donde := rtrim(left(donde, 79)) || '…'; end if;
  if donde <> '' then donde := ' (' || donde || ')'; end if;

  if NEW.author_id = s.user_id then
    -- Escribe quien la abrio. Contestar a una atendida la devuelve a pendiente; que escriba el admin
    -- no reabre nada, que por eso esta rama del `if` es la unica que toca el estado.
    if s.status = 'atendida' then
      update public.help_requests
         set status = 'pendiente', attended_by = null, attended_at = null
       where id = s.id;
    end if;

    -- 386 (matriz del dueño 2026-12-07): el aviso al admin de cada mensaje (`ayuda_mensaje`) está en la lista de
    -- QUITADOS. La conversación sigue en «Solicitudes de ayuda» (lee help_requests, no la campana).
  elsif s.user_id is not null then
    -- Escribe un admin: a quien la abrio, en el idioma en que escribio. El id del aviso ES el del mensaje.
    insert into public.notifications (id, user_id, kind, message)
    values (NEW.id, s.user_id, 'ayuda_respuesta',
      case when lower(btrim(coalesce(s.lang, ''))) like 'es%'
        then 'Respuesta a tu solicitud de ayuda: «' || asomo || '»'
        else 'Reply to your help request: “' || asomo || '”' end);
  end if;
  return NEW;
end $function$;

create or replace function public.help_reply_while_viewing(p_id uuid, p_request uuid, p_admin uuid, p_body text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  nombre text;
begin
  -- Quien es el admin lo comprueba el servidor (lib/admin-detras.ts); aqui se exige que de verdad lo sea.
  select p.full_name into nombre from public.profiles p where p.id = p_admin and p.role = 'admin';
  if not found then
    raise exception 'Only an admin can reply while viewing as someone else' using errcode = '42501';
  end if;
  perform set_config('rtg.ayuda_viendo_como', p_id::text, true);
  insert into public.help_messages (id, request_id, author_id, author_name, body, files)
  values (p_id, p_request, p_admin, nombre, p_body, '[]'::jsonb);
  perform set_config('rtg.ayuda_viendo_como', '', true);
  return p_id;
end $function$;

revoke all on function public.help_reply_while_viewing(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.help_reply_while_viewing(uuid, uuid, uuid, text) to service_role;

do $chk$
begin
  if has_function_privilege('authenticated', 'public.help_reply_while_viewing(uuid, uuid, uuid, text)', 'execute')
     or has_function_privilege('anon', 'public.help_reply_while_viewing(uuid, uuid, uuid, text)', 'execute') then
    raise exception '433: help_reply_while_viewing no puede quedar abierta a las sesiones';
  end if;
  if position('-- 433' in pg_get_functiondef('public.help_message_after_insert()'::regprocedure)) = 0 then
    raise exception '433: help_message_after_insert sin la salida';
  end if;
end $chk$;

-- @ledger-below
insert into public.schema_migrations (name, checksum)
  values ('433_ayuda_respuesta_viendo_como.sql', '560078322cb13c233a2c345535ed750a944e4dee38aea4c8f59097fc70052a59') on conflict (name) do nothing;
