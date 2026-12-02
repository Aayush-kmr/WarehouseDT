#!/usr/bin/env bash
# Proves the dev hub is ready for people (Round 6): the sid account next to the owner and
# homedt-test, person.aayush and person.sid with fake phones that move in and out of
# zone.warehouse, the activity and Ghost helpers matching contracts/people.json, the simulated
# PS5 (contracts/devices.json), and every people.sh command.
#
#   HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w) ./verify-people.sh
#
# Run ./people.sh setup once first. Output goes to the terminal and verify-people.log; exits 1
# on any failure. The token is only sent as a header or through docker exec's environment.
# Leaves presence, activities and Ghost mode as it found them, and the PS5 off.
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PEOPLE_JSON="$HERE/../../contracts/people.json"
DEVICES_JSON="$HERE/../../contracts/devices.json"
LOG="$HERE/verify-people.log"
P="$HERE/people.sh"
HA_URL=${HA_URL:-http://localhost:8123}
HA_CT=homedt-dev-ha

[ -n "${HA_TOKEN:-}" ] || { echo "Set HA_TOKEN to the owner's long-lived token." >&2; exit 2; }
export HA_TOKEN HA_URL
for bin in curl jq bc docker; do command -v "$bin" >/dev/null || { echo "Needs $bin" >&2; exit 2; }; done

exec > >(tee "$LOG") 2>&1

FAILS=0
CHECKS=0
pass() { CHECKS=$((CHECKS + 1)); printf 'PASS  %-40s %s\n' "$1" "$2"; }
fail() { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); printf 'FAIL  %-40s %s\n' "$1" "$2"; }
check() { if [ "$3" -eq 0 ]; then pass "$1" "$2"; else fail "$1" "$2"; fi; }

api() { # METHOD PATH [JSON]
  curl -sS -m 10 -X "$1" -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") \
    -H 'Content-Type: application/json' ${3:+--data "$3"} "$HA_URL/api/$2"
}
obj() { api GET "states/$1"; }
state() { obj "$1" | jq -r '.state // "missing"'; }
is() { obj "$1" | jq -e "$2" >/dev/null 2>&1; echo $?; } # ENTITY JQ_FILTER -> 0 when true
ws() { # one result per line
  docker exec -i -e HA_TOKEN "$HA_CT" python - "$1" <<'PY'
import asyncio, json, os, sys, aiohttp

async def main():
    async with aiohttp.ClientSession() as s, s.ws_connect("http://localhost:8123/api/websocket") as w:
        await w.receive_json()
        await w.send_json({"type": "auth", "access_token": os.environ["HA_TOKEN"]})
        if (await w.receive_json())["type"] != "auth_ok":
            sys.exit("websocket auth failed")
        for i, msg in enumerate(json.loads(sys.argv[1]), 1):
            await w.send_json({**msg, "id": i})
            while (r := await w.receive_json()).get("id") != i:
                pass
            print(json.dumps(r))

asyncio.run(main())
PY
}
field() { jq -r --arg p "$1" --arg f "$2" '.people[] | select(.id == $p) | .[$f]' "$PEOPLE_JSON"; }

config=$(api GET config) || { echo "FAIL  cannot reach $HA_URL"; exit 1; }
echo "$config" | jq -e .version >/dev/null 2>&1 || { echo "FAIL  $HA_URL rejected the token"; exit 1; }
echo "HomeDT people verify  $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "Hub: $HA_URL  ($(echo "$config" | jq -r '.location_name + ", Home Assistant " + .version'))"
echo "Contract: contracts/people.json ($(jq '.people | length' "$PEOPLE_JSON") people, $(jq '.activities | length' "$PEOPLE_JSON") activities)"
ZONE=$(obj zone.warehouse | jq -r '.attributes.friendly_name')
IDS=$(jq -r '.people[].id' "$PEOPLE_JSON")

# What to put back at the end.
RESTORE=$("$P" status --json)
PS5_BEFORE=$(state media_player.ps5)

# --- Accounts -------------------------------------------------------------------------------
echo
echo "== Accounts"
r=$(ws '[{"type":"config/auth/list"},{"type":"person/list"}]')
USERS=$(echo "$r" | sed -n 1p | jq -c .result)
PERSONS=$(echo "$r" | sed -n 2p | jq -c .result.storage)
user() { echo "$USERS" | jq -c --arg u "$1" '.[] | select(.username == $u)'; }
OWNER=$(echo "$USERS" | jq -c '.[] | select(.is_owner)')
# Sid's account is the one person.sid links to (Aayush picks the username).
SID_ID=$(echo "$PERSONS" | jq -r '.[] | select(.id == "sid") | .user_id // empty')
SID=$(echo "$USERS" | jq -c --arg i "$SID_ID" '.[] | select(.id == $i)')

[ -n "$OWNER" ] && [ -n "$SID_ID" ] && [ "$SID_ID" != "$(echo "$OWNER" | jq -r .id)" ]
check "two accounts" "owner and Sid's are different users" $?
[ -n "$OWNER" ]; check "owner account" "$(echo "$OWNER" | jq -r '"\(.name) (\(.username)), owner"')" $?
[ -n "$SID" ] && echo "$SID" | jq -e '.is_active and (.group_ids | index("system-admin")) and (.credentials | map(.type) | index("homeassistant"))' >/dev/null
check "Sid's account" "$(echo "$SID" | jq -r '"\(.name) (\(.username)), admin, active, password login"' 2>/dev/null)" $?
[ -n "$(user homedt-test)" ] && user homedt-test | jq -e ".is_active" >/dev/null; check "homedt-test account" "still there" $?
for u in "$SID_ID" "$(user homedt-test | jq -r .id)"; do
  name=$(echo "$USERS" | jq -r --arg u "$u" '.[] | select(.id == $u) | .username')
  # Reads only whether the user is enrolled; the TOTP secret is never printed.
  enrolled=$(docker exec "$HA_CT" python -c 'import json, sys
d = json.load(open("/config/.storage/auth_module.totp"))["data"]["users"]
print("yes" if sys.argv[1] in d else "no")' "${u:-none}" 2>/dev/null)
  [ "$enrolled" = yes ]; check "${name:-unknown} two-factor" "authenticator app enrolled: ${enrolled:-unknown}" $?
done

# --- People ---------------------------------------------------------------------------------
echo
echo "== People"
for id in $IDS; do
  ent=$(field "$id" person_entity)
  tracker="device_tracker.homedt_${id}_phone"
  want_user=$([ "$id" = aayush ] && echo "$OWNER" | jq -r .id || echo "$SID_ID")
  p=$(obj "$ent")
  echo "$p" | jq -e --arg u "$want_user" '.attributes.user_id == $u' >/dev/null
  check "$ent" "linked to $([ "$id" = aayush ] && echo "the owner account" || echo "Sid's account")" $?
  echo "$p" | jq -e --arg t "$tracker" '.attributes.device_trackers == [$t]' >/dev/null
  check "$ent" "tracker $(echo "$p" | jq -c .attributes.device_trackers)" $?
  echo "$PERSONS" | jq -e --arg t "$tracker" --arg i "$id" '[.[] | select((.device_trackers // []) | index($t)) | .id] == [$i]' >/dev/null
  check "$tracker" "on $ent only" $?
done

for id in $IDS; do
  ent=$(field "$id" person_entity)
  "$P" out "$id" >/dev/null; rc=$?
  [ $rc -eq 0 ] && [ "$(state "$ent")" = not_home ]
  check "people.sh out $id" "$ent $(state "$ent"); zone.warehouse $(state zone.warehouse)" $?
  "$P" in "$id" >/dev/null; rc=$?
  [ $rc -eq 0 ] && [ "$(is zone.warehouse ".attributes.persons | index(\"$ent\")")" = 0 ]
  check "people.sh in $id" "$ent $(state "$ent"); zone.warehouse $(state zone.warehouse) $(obj zone.warehouse | jq -c .attributes.persons)" $?
done
"$P" out both >/dev/null
[ "$(state zone.warehouse)" = 0 ]; check "people.sh out both" "zone.warehouse $(state zone.warehouse)" $?
"$P" in both >/dev/null
[ "$(state zone.warehouse)" -ge 2 ]; check "people.sh in both" "zone.warehouse $(state zone.warehouse)" $?

# --- Helpers --------------------------------------------------------------------------------
echo
echo "== Helpers"
WANT_OPTIONS=$(jq -c '["automatic"] + [.activities[].id]' "$PEOPLE_JSON")
for id in $IDS; do
  act=$(field "$id" activity_entity)
  ghost=$(field "$id" ghost_entity)
  [ "$(is "$act" ".attributes.options == $WANT_OPTIONS")" = 0 ]
  check "$act" "options = automatic + people.json activities" $?
  [ "$(state "$ghost")" = on ] || [ "$(state "$ghost")" = off ]
  check "$ghost" "exists, $(state "$ghost")" $?
done

for id in $IDS; do
  pick=$(jq -r --arg p "$id" '[.activities[] | select(.who | index($p)) | .id] | last' "$PEOPLE_JSON")
  "$P" activity "$id" "$pick" >/dev/null
  "$P" status --json | jq -e --arg i "$id" --arg a "$pick" '.people[] | select(.id == $i) | .override == $a' >/dev/null
  check "people.sh activity $id $pick" "override $pick in status" $?
  "$P" out "$id" >/dev/null
  for _ in 1 2 3 4 5 6 7 8 9 10; do [ "$(state "$(field "$id" activity_entity)")" = automatic ] && break; sleep 0.5; done
  [ "$(state "$(field "$id" activity_entity)")" = automatic ]
  check "override clears on leaving" "$id left, activity $(state "$(field "$id" activity_entity)")" $?
  "$P" in "$id" >/dev/null
  "$P" ghost "$id" toggle >/dev/null; a=$(state "$(field "$id" ghost_entity)")
  "$P" ghost "$id" toggle >/dev/null; b=$(state "$(field "$id" ghost_entity)")
  [ "$a" != "$b" ]; check "people.sh ghost $id toggle" "$a, then $b" $?
done
"$P" ghost sid on >/dev/null
"$P" status --json | jq -e '.people[] | select(.id == "sid") | .ghost == true' >/dev/null
check "people.sh ghost sid on" "ghost true in status" $?
"$P" ghost sid off >/dev/null
"$P" activity aayush nope >/dev/null 2>&1; [ $? -ne 0 ]; check "people.sh activity aayush nope" "refused" $?
"$P" in nobody >/dev/null 2>&1; [ $? -ne 0 ]; check "people.sh in nobody" "refused" $?

# --- PS5 --------------------------------------------------------------------------------------
echo
echo "== PS5"
PS5=$(jq -r '.devices[] | select(.kind == "game_console") | .entity_id' "$DEVICES_JSON")
[ "$(is "$PS5" '.attributes.device_class == "receiver" and .attributes.supported_features == 0')" = 0 ]
check "$PS5" "read-only receiver (features 0), like the PlayStation Network player" $?
"$P" ps5 on >/dev/null
[ "$(is "$PS5" '.state == "on" and .attributes.media_title == null')" = 0 ]
check "people.sh ps5 on" "$(state "$PS5"), no title" $?
"$P" ps5 play "Forza Horizon 6" >/dev/null
[ "$(is "$PS5" '.state == "playing" and .attributes.media_title == "Forza Horizon 6" and .attributes.media_content_type == "game" and (.attributes.media_content_id | length > 0)')" = 0 ]
check "people.sh ps5 play \"Forza Horizon 6\"" "$(obj "$PS5" | jq -r '"\(.state): \(.attributes.media_title), \(.attributes.media_content_type) \(.attributes.media_content_id)"')" $?
"$P" ps5 play >/dev/null
[ "$(is "$PS5" '.attributes.media_title == "Gran Turismo 7"')" = 0 ]
check "people.sh ps5 play" "default title $(obj "$PS5" | jq -r .attributes.media_title)" $?
"$P" ps5 off >/dev/null
[ "$(state "$PS5")" = off ]; check "people.sh ps5 off" "$(state "$PS5")" $?

# --- Status message ---------------------------------------------------------------------------
echo
echo "== people.sh status --json (bridge protocol 1.4 people message)"
"$P" reset >/dev/null; check "people.sh reset" "both here, automatic, ghost off, PS5 off" $?
s=$("$P" status --json)
echo "$s"
echo "$s" | jq -e --argjson ids "$(jq -c '[.people[].id]' "$PEOPLE_JSON")" '
  .type == "people" and ([.people[].id] == $ids)
  and all(.people[]; (keys == ["ghost", "id", "override", "present", "since"])
      and .present == true and .ghost == false and .override == null
      and (.since | test("^\\d{4}-\\d\\d-\\d\\dT")))' >/dev/null
check "status --json" "{id, present, ghost, override, since} per person" $?

# --- Restore ----------------------------------------------------------------------------------
for id in $IDS; do
  was=$(echo "$RESTORE" | jq -c --arg i "$id" '.people[] | select(.id == $i)')
  [ "$(echo "$was" | jq -r .present)" = true ] || "$P" out "$id" >/dev/null
  "$P" activity "$id" "$(echo "$was" | jq -r '.override // "automatic"')" >/dev/null
  "$P" ghost "$id" "$(echo "$was" | jq -r 'if .ghost then "on" else "off" end')" >/dev/null
done
[ "$PS5_BEFORE" = off ] || "$P" ps5 "$([ "$PS5_BEFORE" = playing ] && echo play || echo on)" >/dev/null

echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT  PASS  ($CHECKS checks)"
else
  echo "RESULT  FAIL  ($FAILS of $CHECKS checks failed)"
fi
sleep 0.2
[ "$FAILS" -eq 0 ]
