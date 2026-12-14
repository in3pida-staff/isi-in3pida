-- Quale schema.org legge Google sul sito dell'hotel (lo riferisce eletta.js): mostrato nella pagina Schema.org.
alter table public.isi_sites add column if not exists schema_seen jsonb;

drop function if exists public.eletta_heartbeat(text, text, jsonb, jsonb);

create or replace function public.eletta_heartbeat(
  p_site_id text,
  p_site_url text default null,
  p_geo_scores jsonb default null,
  p_gsc_signals jsonb default null,
  p_schema_seen jsonb default null
) returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_secret text; v_url text; v_geo jsonb; v_gsc jsonb; v_seen jsonb; k text;
begin
  select plugin_secret into v_secret from isi_sites where site_id = p_site_id;
  if not found then return; end if;
  if v_secret is not null then return; end if;  -- sito plugin: il battito pubblico non lo tocca

  -- site_url: accetta SOLO se plausibile E se il sito non ne ha già uno (niente overwrite)
  if p_site_url is not null and p_site_url ~* '^https?://[^ ]{1,190}$' then
    if (select coalesce(nullif(site_url,''),'') from isi_sites where site_id = p_site_id) = '' then v_url := p_site_url; end if;
  end if;

  if p_geo_scores is not null and jsonb_typeof(p_geo_scores)='object' then
    v_geo := '{}'::jsonb;
    foreach k in array array['completeness_score','coverage_pct','ai_readiness'] loop
      if p_geo_scores ? k and jsonb_typeof(p_geo_scores->k)='number' then
        v_geo := v_geo || jsonb_build_object(k, least(100, greatest(0, (p_geo_scores->>k)::numeric)));
      end if;
    end loop;
    if p_geo_scores ? 'has_ai_profile' and jsonb_typeof(p_geo_scores->'has_ai_profile')='boolean' then
      v_geo := v_geo || jsonb_build_object('has_ai_profile', (p_geo_scores->>'has_ai_profile')::boolean);
    end if;
  end if;
  if p_gsc_signals is not null and jsonb_typeof(p_gsc_signals)='object' then
    v_gsc := '{}'::jsonb;
    foreach k in array array['gsc_verified','site_kit','yoast','rank_math','seopress','gtm','ga','google_ads'] loop
      if p_gsc_signals ? k and jsonb_typeof(p_gsc_signals->k)='boolean' then
        v_gsc := v_gsc || jsonb_build_object(k, (p_gsc_signals->>k)::boolean);
      end if;
    end loop;
  end if;

  -- schema_seen: solo un oggetto piccolo, con mode valido; i campi del sito solo come testo corto.
  if p_schema_seen is not null and jsonb_typeof(p_schema_seen)='object'
     and length(p_schema_seen::text) < 8000
     and p_schema_seen->>'mode' in ('eletta','site','site_plus','none') then
    v_seen := jsonb_build_object('mode', p_schema_seen->>'mode', 'seen_at', now(),
                                 'page', left(coalesce(p_schema_seen->>'page',''), 200));
    if jsonb_typeof(p_schema_seen->'site')='object' then
      v_seen := v_seen || jsonb_build_object('site', (
        select coalesce(jsonb_object_agg(key, left(value #>> '{}', 300)), '{}'::jsonb)
        from jsonb_each(p_schema_seen->'site')
        where key ~ '^[a-z_]{1,20}$' and jsonb_typeof(value) in ('string','number','boolean')));
    end if;
    if jsonb_typeof(p_schema_seen->'added')='array' then
      v_seen := v_seen || jsonb_build_object('added', (
        select coalesce(jsonb_agg(value), '[]'::jsonb)
        from jsonb_array_elements_text(p_schema_seen->'added') value
        where value in ('description','email','url','checkinTime','checkoutTime','petsAllowed')));
    end if;
  end if;

  update isi_sites set
    last_heartbeat = now(),
    site_url    = coalesce(v_url, site_url),
    geo_scores  = case when v_geo is null then geo_scores else coalesce(geo_scores,'{}'::jsonb) || v_geo end,
    gsc_signals = case when v_gsc is null then gsc_signals else coalesce(gsc_signals,'{}'::jsonb) || v_gsc end,
    schema_seen = coalesce(v_seen, schema_seen)
  where site_id = p_site_id;
end;
$function$;

grant execute on function public.eletta_heartbeat(text, text, jsonb, jsonb, jsonb) to anon, authenticated;
