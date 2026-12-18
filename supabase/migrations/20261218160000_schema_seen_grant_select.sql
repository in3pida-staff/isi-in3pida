-- La colonna schema_seen (aggiunta il 14/12) aveva INSERT/UPDATE per 'authenticated' ma NON SELECT:
-- la dashboard non riusciva a leggerla, quindi non mostrava il banner "il sito ha già il suo schema.org"
-- (es. Hotel Memò) e cadeva su "Nessun dato Schema.org". Aggiunge il SELECT mancante.
grant select (schema_seen) on public.isi_sites to authenticated;
