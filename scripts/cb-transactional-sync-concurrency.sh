#!/usr/bin/env bash
# Two devices save the same person at the same moment, in real concurrent
# transactions. Expect: one wins, the other gets a conflict carrying the
# winner's version; nothing overwritten, one row. NEVER production.
# Usage: PGDATABASE=<scratch db with bootstrap + 04 applied> scripts/cb-transactional-sync-concurrency.sh
set -euo pipefail
U=e0000000-0000-4000-8000-000000000001
ID=e1000000-0000-4000-8000-000000000001
psql -X -q -v ON_ERROR_STOP=1 <<SQL
insert into auth.users(id, email) values ('$U', 'race@example.test') on conflict do nothing;
set role authenticated; set request.jwt.claim.sub = '$U';
select public.cb_sync('[{"id":"$ID","base_rev":null,"box_name":"casual","person_name":"Race"}]');
SQL
call() { # $1 = note, $2 = seconds to hold the transaction open
  psql -X -q -At -v ON_ERROR_STOP=1 <<SQL
begin;
set local role authenticated; set local request.jwt.claim.sub = '$U';
select public.cb_sync('[{"id":"$ID","base_rev":1,"box_name":"casual","person_name":"Race","person_note":"$1"}]')->'people'->0->>'status';
select pg_sleep($2);
commit;
SQL
}
call phone 2 > /tmp/cb_race_a & A=$!
sleep 0.5
call laptop 0 > /tmp/cb_race_b & B=$!
wait $A; wait $B
a=$(grep -E 'ok|conflict' /tmp/cb_race_a | head -1); b=$(grep -E 'ok|conflict' /tmp/cb_race_b | head -1)
note=$(psql -X -At -c "select person_note from public.conversation_people where record_id = '$ID'")
rows=$(psql -X -At -c "select count(*) from public.conversation_people where record_id = '$ID'")
echo "device A: $a, device B: $b, stored: $note, rows: $rows"
[ "$a" = ok ] && [ "$b" = conflict ] && [ "$note" = phone ] && [ "$rows" = 1 ] && echo "CB CONCURRENCY TEST: PASS" || { echo "CB CONCURRENCY TEST: FAIL"; exit 1; }
