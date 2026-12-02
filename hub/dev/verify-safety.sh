#!/usr/bin/env bash
# Proves the garage safety rules (docs/design.md section 10) on the dev hub.
#
#   HA_TOKEN=<long-lived token> ./verify-safety.sh     # HA_URL defaults to http://localhost:8123
#
# Run it with a homedt-test token so the scripts see homedt-test as the caller. It registers the
# fake phone (fake-phone.sh) if needed and links its tracker to the caller's person, then calls
# the scripts with fixes inside, outside, inaccurate, stale and with the tracker 5 km away; runs
# remote open, keep open (script and notification button) and a 40 s auto-close; triggers both
# watchdog alerts; forwards a failed login; and checks every push reached the relay (log mode)
# with the right title and actions. Takes about 6 minutes (the nobody-there alert waits 2).
#
# Prints PASS or FAIL per check, writes the same to verify-safety.log, exits 1 on any failure.
# The token is only sent as a header or through docker exec's environment; never printed or saved.
# Leaves the garage closed, the fake phone at the zone center and the auto-close at 5 minutes.
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
LOG="$HERE/verify-safety.log"
HA_URL=${HA_URL:-http://localhost:8123}
HA_CT=homedt-dev-ha
RELAY_CT=local-homedt-push
PHONE="$HERE/fake-phone.sh"
GARAGE=cover.garage_door
TRACKER=device_tracker.homedt_test_phone
BUDGET_MS=100

if [ -z "${HA_TOKEN:-}" ]; then
  echo "Set HA_TOKEN to a long-lived access token (HA profile > Security)." >&2
  exit 2
fi
export HA_TOKEN
for bin in curl jq bc docker; do
  command -v "$bin" >/dev/null || { echo "Needs $bin" >&2; exit 2; }
done

TMP=$(mktemp -d)
LISTENER=""
cleanup() { [ -n "$LISTENER" ] && { kill "$LISTENER"; wait "$LISTENER"; } 2>/dev/null; rm -rf "$TMP"; }
trap cleanup EXIT

exec > >(tee "$LOG") 2>&1

FAILS=0
CHECKS=0
pass() { CHECKS=$((CHECKS + 1)); printf 'PASS  %-44s %s\n' "$1" "$2"; }
fail() { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); printf 'FAIL  %-44s %s\n' "$1" "$2"; }
check() { if [ "$3" -eq 0 ]; then pass "$1" "$2"; else fail "$1" "$2"; fi; }

api() { # METHOD PATH [JSON]
  curl -sS -m 15 -X "$1" -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") \
    -H 'Content-Type: application/json' ${3:+--data "$3"} "$HA_URL/api/$2"
}
state() { api GET "states/$1" | jq -r .state; }
attr() { api GET "states/$1" | jq -r ".attributes.$2"; }
call() { api POST "services/$1" "$2" >/dev/null; }

# wait_state ENTITY STATE SECONDS
wait_state() {
  local deadline=$(( $(date +%s) + $3 ))
  while [ "$(date +%s)" -le "$deadline" ]; do
    [ "$(state "$1")" = "$2" ] && return 0
    sleep 0.5
  done
  return 1
}

# Home Assistant websocket, run inside the HA container (aiohttp is there).
#   ws call '[{"type":"person/list"}]'      one result per line
#   ws listen EVENT_TYPE SECONDS            prints "ready", then one event per line
ws() {
  docker exec -i -e HA_TOKEN "$HA_CT" python - "$@" <<'PY'
import asyncio, json, os, sys, aiohttp

async def main():
    async with aiohttp.ClientSession() as s, s.ws_connect("http://localhost:8123/api/websocket") as w:
        await w.receive_json()
        await w.send_json({"type": "auth", "access_token": os.environ["HA_TOKEN"]})
        if (await w.receive_json())["type"] != "auth_ok":
            sys.exit("websocket auth failed")
        if sys.argv[1] == "call":
            for i, msg in enumerate(json.loads(sys.argv[2]), 1):
                await w.send_json({**msg, "id": i})
                while (r := await w.receive_json()).get("id") != i:
                    pass
                print(json.dumps(r))
        else:
            await w.send_json({"id": 1, "type": "subscribe_events", "event_type": sys.argv[2]})
            await w.receive_json()
            print("ready", flush=True)
            loop = asyncio.get_running_loop()
            end = loop.time() + float(sys.argv[3])
            while (left := end - loop.time()) > 0:
                try:
                    r = await asyncio.wait_for(w.receive_json(), left)
                except TimeoutError:
                    break
                if r.get("type") == "event":
                    print(json.dumps(r["event"]), flush=True)

asyncio.run(main())
PY
}

# run_script NAME JSON: calls script.NAME with a response; body in $TMP/resp.json.
# Sets REST_MS (round trip) and HUB_MS (script on to off, from the changed states).
run_script() {
  local t
  t=$(curl -sS -m 15 -o "$TMP/resp.json" -w '%{time_total}' -X POST \
    -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") -H 'Content-Type: application/json' \
    --data "$2" "$HA_URL/api/services/script/$1?return_response")
  REST_MS=$(echo "$t * 1000 / 1" | bc)
  HUB_MS=$(jq -r --arg e "script.$1" '
    def sod: (.[11:13] | tonumber) * 3600 + (.[14:16] | tonumber) * 60 + (.[17:] | sub("[+Z].*$"; "") | tonumber);
    [.changed_states[] | select(.entity_id == $e)] as $s
    | (($s | map(select(.state == "off")) | last | .last_changed | sod)
       - ($s | map(select(.state == "on")) | first | .last_changed | sod)) * 1000 | floor' "$TMP/resp.json" 2>/dev/null)
  [ -n "$HUB_MS" ] && [ "$HUB_MS" != null ] || HUB_MS=9999
}
resp() { jq -c '.service_response' "$TMP/resp.json"; }
MAX_HUB=0
MAX_REST=0
timing() { # records and checks the hub-side budget
  [ "$HUB_MS" -gt "$MAX_HUB" ] && MAX_HUB=$HUB_MS
  [ "$REST_MS" -gt "$MAX_REST" ] && MAX_REST=$REST_MS
  [ "$HUB_MS" -le "$BUDGET_MS" ]; check "$1" "script ran in ${HUB_MS} ms (round trip ${REST_MS} ms, budget ${BUDGET_MS} ms)" $?
}

# Fix offsets from the zone center (north, in meters).
north() { echo "$ZLAT + $1 / 111320" | bc -l; }
fix_json() { # lat accuracy age
  jq -nc --argjson la "$1" --argjson lo "$ZLON" --argjson a "$2" --argjson g "$3" \
    '{latitude:$la, longitude:$lo, accuracy:$a, fix_age:$g}'
}

# Refusal events from the websocket listener, one JSON per line in $TMP/events.
events_count() { grep -c '"event_type"' "$TMP/events" 2>/dev/null || true; }
# expect_event FROM_LINE REASON: a homedt_garage_refused after line FROM_LINE with reason and our user
expect_event() {
  local i
  for i in 1 2 3 4; do
    tail -n +"$(( $1 + 1 ))" "$TMP/events" | grep '"event_type"' | jq -e --arg r "$2" --arg u "$CALLER_ID" \
      'select(.data.reason == $r and .data.user_id == $u)' >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  return 1
}

# Pushes the relay logged since the run started, one JSON per line.
pushes() { docker logs --since "$START" "$RELAY_CT" 2>&1 | sed -n 's/^PUSH //p'; }
last_push_id() { local id; id=$(pushes | tail -1 | jq -r '.id' 2>/dev/null); echo "${id:-0}"; }
# expect_push NAME AFTER_ID TITLE CATEGORY ACTIONS_JSON SECONDS
expect_push() {
  local deadline=$(( $(date +%s) + $6 )) p
  while [ "$(date +%s)" -le "$deadline" ]; do
    p=$(pushes | jq -c --argjson after "$2" --arg t "$3" 'select(.id > $after and .title == $t)' 2>/dev/null | head -1)
    if [ -n "$p" ]; then
      echo "$p" | jq -e --arg c "$4" --argjson a "$5" \
        '(.category // "") == $c and .actions == $a and .app_id == "smarterhomes"' >/dev/null
      check "$1" "push \"$3\" category ${4:-none} actions $(echo "$5" | jq -c .)" $?
      return
    fi
    sleep 1
  done
  fail "$1" "push \"$3\" not seen within $6 s"
}
no_push() { # NAME AFTER_ID TITLE SECONDS
  sleep "$4"
  [ -z "$(pushes | jq -c --argjson after "$2" --arg t "$3" 'select(.id > $after and .title == $t)' 2>/dev/null)" ]
  check "$1" "no \"$3\" push in $4 s" $?
}
logbook_has() { # TEXT: a cover.garage_door logbook entry since the start (the recorder commits every ~5 s)
  local i
  for i in $(seq 1 16); do
    api GET "logbook/$START?entity=$GARAGE" | jq -e --arg t "$1" 'map(.message // "") | any(contains($t))' >/dev/null && return 0
    sleep 0.5
  done
  return 1
}
close_garage() {
  [ "$(state $GARAGE)" = closed ] && return 0
  call cover/close_cover "{\"entity_id\":\"$GARAGE\"}"
  wait_state $GARAGE closed 20
}
timers_idle() {
  [ "$(state timer.homedt_garage_auto_close)" = idle ] && [ "$(state timer.homedt_garage_close_warning)" = idle ]
}
set_delay() { call input_number/set_value "{\"entity_id\":\"input_number.homedt_garage_auto_close_seconds\",\"value\":$1}"; }

# --- Header and setup -----------------------------------------------------------
config=$(api GET config) || { echo "FAIL  cannot reach $HA_URL"; exit 1; }
if ! echo "$config" | jq -e .version >/dev/null 2>&1; then
  echo "FAIL  $HA_URL rejected the token or is not Home Assistant"
  exit 1
fi
START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo "HomeDT garage safety verify  $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "Hub: $HA_URL  ($(echo "$config" | jq -r '.location_name + ", Home Assistant " + .version'))"

me=$(ws call '[{"type":"auth/current_user"},{"type":"config/auth/list"},{"type":"person/list"}]')
CALLER_ID=$(echo "$me" | sed -n 1p | jq -r .result.id)
CALLER_USER=$(echo "$me" | sed -n 2p | jq -r --arg u "$CALLER_ID" '.result[] | select(.id == $u) | .username')
TEST_ID=$(echo "$me" | sed -n 2p | jq -r '.result[] | select(.username == "homedt-test") | .id')
persons=$(echo "$me" | sed -n 3p)
echo "Caller: $CALLER_USER"
[ "$CALLER_USER" = homedt-test ] || echo "NOTE  caller is not homedt-test; run with a homedt-test token for the real proof"
echo

echo "== Setup"
# A person for homedt-test, so the app's own registration as homedt-test links its tracker there.
if [ -n "$TEST_ID" ] && ! echo "$persons" | jq -e --arg u "$TEST_ID" '.result.storage[] | select(.user_id == $u)' >/dev/null; then
  ws call "$(jq -nc --arg u "$TEST_ID" '[{type:"person/create", name:"homedt-test", user_id:$u, device_trackers:[]}]')" >/dev/null
  persons=$(ws call '[{"type":"person/list"}]')
fi
[ -n "$TEST_ID" ] && echo "$persons" | jq -e --arg u "$TEST_ID" '.result.storage[] | select(.user_id == $u)' >/dev/null
check "person for homedt-test" "exists" $?

"$PHONE" register >/dev/null
[ "$(state $TRACKER)" != null ] && api GET services | jq -e '.[] | select(.domain == "notify") | .services | has("mobile_app_homedt_test_phone") and has("homedt_everyone")' >/dev/null
check "fake phone registered" "$TRACKER, notify.mobile_app_homedt_test_phone, notify.homedt_everyone" $?

# The fake phone's tracker belongs to the caller's person only.
updates=$(echo "$persons" | jq -c --arg u "$CALLER_ID" --arg t "$TRACKER" '[.result.storage[]
  | (.device_trackers // []) as $d
  | (if .user_id == $u then ($d - [$t]) + [$t] else $d - [$t] end) as $n
  | select($n != $d) | {type:"person/update", person_id:.id, device_trackers:$n}]')
[ "$updates" = "[]" ] || ws call "$updates" >/dev/null
persons=$(ws call '[{"type":"person/list"}]')
CALLER_NAME=$(echo "$persons" | jq -r --arg u "$CALLER_ID" --arg t "$TRACKER" \
  '.result.storage[] | select(.user_id == $u and ((.device_trackers // []) | index($t))) | .name')
[ -n "$CALLER_NAME" ]; check "tracker linked to caller's person" "${CALLER_NAME:-none} has $TRACKER" $?

docker exec "$HA_CT" python -c "import urllib.request as u; print(u.urlopen('http://local-homedt-push:8080/health').read().decode())" \
  2>/dev/null | jq -e '.mode == "log"' >/dev/null
check "push relay reachable from HA" "http://local-homedt-push:8080 in log mode" $?

ZLAT=$(attr zone.warehouse latitude)
ZLON=$(attr zone.warehouse longitude)
[ "$(attr zone.warehouse radius)" = 150 ]; check "zone.warehouse" "radius 150 m (center from secrets.yaml)" $?

close_garage
call timer/cancel '{"entity_id":["timer.homedt_garage_auto_close","timer.homedt_garage_close_warning"]}'
set_delay 300
# The people fake phones (people.sh) go 500 m out (outside the zone, inside the 1 km tracker
# rule, since the test phone may be registered to the owner) so the test phone is alone there
# (./people.sh reset brings them back).
for p in aayush sid; do
  [ -f "$HERE/config/homedt-$p-phone.json" ] && PHONE=$p "$HERE/fake-phone.sh" away 500
done
"$PHONE" center
wait_state zone.warehouse 1 5
check "fake phone at the zone center" "zone.warehouse counts 1 person, garage closed" $?

ws listen homedt_garage_refused 900 > "$TMP/events" &
LISTENER=$!
for _ in $(seq 1 20); do grep -q ready "$TMP/events" 2>/dev/null && break; sleep 0.5; done
echo

# --- Near open: script.homedt_garage_open -------------------------------------------
echo "== Near open (script.homedt_garage_open)"
p0=$(last_push_id)
run_script homedt_garage_open "$(fix_json "$ZLAT" 10 5)"
[ "$(resp)" = '{"opened":true}' ] && wait_state $GARAGE open 20
check "inside, 10 m, 5 s old" "opened, door reached open; response $(resp)" $?
timing "inside: hub time"
no_push "approved open: no watchdog" "$p0" "Garage opened from the wall button or another app" 3
close_garage

refusal() { # NAME LAT ACCURACY AGE REASON
  local n; n=$(events_count)
  run_script homedt_garage_open "$(fix_json "$2" "$3" "$4")"
  [ "$(resp)" = "{\"opened\":false,\"reason\":\"$5\"}" ] && expect_event "$n" "$5"
  check "$1" "refused $5 with event (user $CALLER_USER)" $?
  timing "$1: hub time"
  sleep 3
  [ "$(state $GARAGE)" = closed ]; check "$1: door" "did not move in 3 s" $?
}
refusal "outside (2 km away)" "$(north 2000)" 10 5 outside_zone
refusal "inaccurate (250 m)" "$ZLAT" 250 5 inaccurate
refusal "stale (fix 120 s old)" "$ZLAT" 10 120 stale_fix
"$PHONE" away 5000
refusal "tracker 5 km away, fix inside" "$ZLAT" 10 5 tracker_far
"$PHONE" center
echo

# --- Remote open, keep open --------------------------------------------------------
echo "== Remote open (script.homedt_garage_remote_open)"
run_script homedt_garage_remote_open '{"confirm":"open"}'
sleep 3
[ "$(resp)" = '{"opened":false,"reason":"not_confirmed"}' ] && [ "$(state $GARAGE)" = closed ]
check "confirm \"open\" (not OPEN)" "refused not_confirmed, door did not move" $?

p0=$(last_push_id)
run_script homedt_garage_remote_open '{"confirm":"OPEN"}'
[ "$(resp)" = '{"opened":true,"closes_in":300}' ] && wait_state $GARAGE open 20
check "confirm OPEN" "opened, door reached open; response $(resp)" $?
expect_push "remote open: everyone notified" "$p0" "Garage opened remotely by $CALLER_NAME" "" '[]' 10
logbook_has "opened remotely by $CALLER_NAME"; check "remote open: logbook" "\"Garage opened remotely by $CALLER_NAME\"" $?
fin=$(api GET states/timer.homedt_garage_auto_close | jq -r '.attributes.finishes_at // empty')
left=$(( $(date -j -u -f '%Y-%m-%dT%H:%M:%S' "${fin%+00:00}" +%s 2>/dev/null || echo 0) - $(date +%s) ))
[ "$(state timer.homedt_garage_close_warning)" = active ] && [ "$left" -ge 280 ] && [ "$left" -le 300 ]
check "remote open: auto-close pending" "timer finishes in ${left} s, warning timer active" $?
no_push "remote open: no watchdog" "$p0" "Garage opened from the wall button or another app" 1

run_script homedt_garage_keep_open '{}'
[ "$(resp)" = '{"kept_open":true}' ] && timers_idle && logbook_has "kept open by $CALLER_NAME"
check "keep open (script)" "auto-close cancelled, logbook \"kept open by $CALLER_NAME\"" $?
close_garage

run_script homedt_garage_remote_open '{"confirm":"OPEN"}'
"$PHONE" away 5000
n=$(events_count)
run_script homedt_garage_keep_open '{}'
[ "$(resp)" = '{"kept_open":false,"reason":"tracker_far"}' ] && expect_event "$n" tracker_far \
  && [ "$(state timer.homedt_garage_auto_close)" = active ]
check "keep open, tracker 5 km away" "refused tracker_far, auto-close still pending" $?
"$PHONE" center
"$PHONE" action HOMEDT_KEEP_OPEN
sleep 1
timers_idle; check "Keep open button (notification action)" "auto-close cancelled" $?
close_garage
echo

echo "== Auto-close (40 s test delay)"
set_delay 40
p0=$(last_push_id)
t0=$(date +%s)
run_script homedt_garage_remote_open '{"confirm":"OPEN"}'
[ "$(resp)" = '{"opened":true,"closes_in":40}' ]; check "remote open, 40 s delay" "response $(resp)" $?
expect_push "warning 30 s before" "$p0" "Garage closes in 30 seconds" HOMEDT_KEEP_OPEN '["Keep open"]' 20
warn_at=$(( $(date +%s) - t0 ))
[ "$warn_at" -ge 8 ] && [ "$warn_at" -le 14 ]; check "warning timing" "${warn_at} s after open (expected 10)" $?
wait_state $GARAGE closing 40 && wait_state $GARAGE closed 20
closed_at=$(( $(date +%s) - t0 ))
logbook_has "closed automatically after a remote open"
check "auto-close" "closed ${closed_at} s after open (closing starts at 40 s), logbook entry" $?
set_delay 300
echo

# --- Watchdog -----------------------------------------------------------------------
echo "== Watchdog"
appr=$(attr input_datetime.homedt_garage_approved_at timestamp)
wait_s=$(echo "16 - ($(date +%s) - $appr)" | bc | cut -d. -f1)
[ "${wait_s:-0}" -gt 0 ] 2>/dev/null && sleep "$wait_s"
p0=$(last_push_id)
call cover/open_cover "{\"entity_id\":\"$GARAGE\"}"
expect_push "opened without approval" "$p0" "Garage opened from the wall button or another app" HOMEDT_CLOSE '["Close"]' 10
wait_state $GARAGE open 20
"$PHONE" action HOMEDT_CLOSE
wait_state $GARAGE closed 20; check "Close button (notification action)" "door closed" $?

"$PHONE" away 5000
wait_state zone.warehouse 0 5; check "nobody in zone.warehouse" "fake phone 5 km away" $?
sleep 16 # let the approval from the remote opens age out of the 15 s window either way
p0=$(last_push_id)
t0=$(date +%s)
call cover/open_cover "{\"entity_id\":\"$GARAGE\"}"
expect_push "open and nobody there (2 min)" "$p0" "Garage opened and nobody is there" HOMEDT_CLOSE '["Close"]' 150
nobody_at=$(( $(date +%s) - t0 ))
[ "$nobody_at" -ge 118 ] && [ "$nobody_at" -le 135 ]; check "nobody-there timing" "${nobody_at} s after open (expected 120)" $?
"$PHONE" action HOMEDT_CLOSE
wait_state $GARAGE closed 20; check "Close button after nobody alert" "door closed" $?
"$PHONE" center
echo

# --- Hardening -------------------------------------------------------------------------
echo "== Failed login alert"
p0=$(last_push_id)
# A bad token from inside the HA container (127.0.0.1), then a good websocket login from the
# same address, which resets its failed-login count so repeated runs never ban anything.
docker exec "$HA_CT" python -c "import urllib.request as u
try: u.urlopen(u.Request('http://localhost:8123/api/', headers={'Authorization': 'Bearer not-a-token'}))
except Exception as e: print(e)" >/dev/null
ws call '[{"type":"auth/current_user"}]' >/dev/null
expect_push "failed login forwarded" "$p0" "Login attempt failed" "" '[]' 10
ws call '[{"type":"persistent_notification/dismiss","notification_id":"http-login"}]' >/dev/null 2>&1 || true
docker exec "$HA_CT" sh -c 'sed -n "/^http:/,/^[a-z]/p" /config/configuration.yaml' > "$TMP/http.yaml"
grep -q '^  ip_ban_enabled: true' "$TMP/http.yaml" && grep -q '^  login_attempts_threshold: 5' "$TMP/http.yaml"
check "ip ban configured" "ip_ban_enabled, login_attempts_threshold 5" $?
echo

# --- Relay ------------------------------------------------------------------------------
echo "== Push relay"
n=$(pushes | wc -l | tr -d ' ')
[ "$n" -ge 7 ] && pushes | jq -e -s 'all(.received_keys == ["data","message","push_token","registration_info","title"])' >/dev/null
check "mobile_app payload shape" "$n pushes, each with data, message, push_token, registration_info, title" $?
pn=$(ws call '[{"type":"persistent_notification/get"}]')
echo "$pn" | jq -e --arg t "Push: Garage opened remotely by $CALLER_NAME" '.result | any(.title == $t)' >/dev/null
check "log mode writes persistent notifications" "\"Push: Garage opened remotely by $CALLER_NAME\"" $?
ids=$(echo "$pn" | jq -c '[.result[] | select(.notification_id | startswith("homedt_push_")) | {type:"persistent_notification/dismiss", notification_id}]')
[ "$ids" = "[]" ] || ws call "$ids" >/dev/null

# APNs path: a throwaway key against Apple's sandbox. Apple must answer (403 InvalidProviderToken
# or 400 BadDeviceToken), and the relay must log the failure and return an error to HA.
apns=$(docker run --rm -e RELAY_MODE=apns -e APNS_KEY_PATH=/tmp/k.p8 -e APNS_KEY_ID=TESTKEY000 \
  -e APNS_TEAM_ID=TESTTEAM00 -e APNS_BUNDLE_ID=com.example.homedt.test --entrypoint sh dev-push -c '
python -c "from cryptography.hazmat.primitives.asymmetric import ec; from cryptography.hazmat.primitives import serialization as s
print(ec.generate_private_key(ec.SECP256R1()).private_bytes(s.Encoding.PEM, s.PrivateFormat.PKCS8, s.NoEncryption()).decode())" > /tmp/k.p8
cd / && python -c "import relay, json; print(\"RESULT\", json.dumps(relay.deliver({\"message\": \"test\", \"title\": \"test\", \"data\": {\"actions\": [{\"action\": \"HOMEDT_CLOSE\", \"title\": \"Close\"}]}, \"push_token\": \"00\" * 32, \"registration_info\": {}})))"' 2>&1)
echo "$apns" | sed -n 's/^PUSH //p' | jq -e '.status >= 400 and (.reason | length > 0) and .apns.aps.category == "HOMEDT_CLOSE"' >/dev/null \
  && echo "$apns" | grep -q 'ERROR APNs refused' && echo "$apns" | sed -n 's/^RESULT //p' | jq -e '.[0] == 500' >/dev/null
check "APNs mode against Apple sandbox" "$(echo "$apns" | sed -n 's/^PUSH //p' | jq -r '"Apple answered \(.status) \(.reason) (\(.apns_env)); relay logged it, returned 500"' 2>/dev/null)" $?
echo

# --- Restore and result ------------------------------------------------------------------
close_garage
set_delay 300
"$PHONE" center
echo "Timing: hub time max ${MAX_HUB} ms, REST round trip max ${MAX_REST} ms (budget ${BUDGET_MS} ms hub side)"
echo "Restored: garage $(state $GARAGE), fake phone at the zone center, auto-close 300 s"
echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT  PASS  ($CHECKS checks)"
else
  echo "RESULT  FAIL  ($FAILS of $CHECKS checks failed)"
  exit 1
fi
