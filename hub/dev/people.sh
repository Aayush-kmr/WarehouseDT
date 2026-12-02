#!/usr/bin/env bash
# Dev hub people (contracts/people.json): move Aayush and Sid in and out of zone.warehouse with
# their fake phones, set an activity override, toggle Ghost mode, and drive the simulated PS5.
# For the twin and iOS shots. Every command waits until Home Assistant shows the change.
#
#   HA_TOKEN=<owner token> ./people.sh setup            # once: Sid's account and person, both fake phones
#   ./people.sh in  aayush|sid|both                     # fake phone at the zone center
#   ./people.sh out aayush|sid|both                     # fake phone 500 m away
#   ./people.sh activity aayush|sid <activity id>       # override; `automatic` clears it
#   ./people.sh ghost aayush|sid on|off|toggle
#   ./people.sh ps5 off|on                              # on = online, no game
#   ./people.sh ps5 play ["Game title"]                 # default Gran Turismo 7
#   ./people.sh status [--json]                         # --json prints the bridge `people` message
#   ./people.sh reset                                   # both here, automatic, ghost off, PS5 off
#
# HA_TOKEN: a long-lived token of an admin (the owner's for setup). Store it in the Keychain:
#   export HA_TOKEN=$(security find-generic-password -s homedt-ha-token -w)
# The token goes only into request headers and docker exec's environment; never printed or saved.
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PEOPLE_JSON="$HERE/../../contracts/people.json"
PHONE_SH="$HERE/fake-phone.sh"
HA_URL=${HA_URL:-http://localhost:8123}
HA_CT=${HA_CT:-homedt-dev-ha}
PS5=media_player.ps5
PS5_TOPIC=homedt/sim/ps5/set
OUT_METERS=500   # outside the 150 m zone, inside the 1 km garage tracker rule

usage() { sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
die() { echo "$*" >&2; exit 1; }
[ -n "${HA_TOKEN:-}" ] || { [ $# -gt 0 ] && echo "Set HA_TOKEN (see ./people.sh help)." >&2; usage; }
export HA_TOKEN HA_URL
for bin in curl jq bc; do command -v "$bin" >/dev/null || die "Needs $bin"; done

api() { # METHOD PATH [JSON]
  curl -sS -m 10 -X "$1" -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") \
    -H 'Content-Type: application/json' ${3:+--data "$3"} "$HA_URL/api/$2"
}
state_obj() { api GET "states/$1"; }
state() { state_obj "$1" | jq -r '.state // "missing"'; }
call() { # DOMAIN/SERVICE JSON; fails on an HA error
  local out; out=$(api POST "services/$1" "$2") || return 1
  echo "$out" | jq -e 'type == "array"' >/dev/null || { echo "$1 failed: $out" >&2; return 1; }
}
wait_for() { # ENTITY JQ_FILTER [SECONDS]
  local deadline=$(( $(date +%s) + ${3:-10} ))
  while [ "$(date +%s)" -le "$deadline" ]; do
    state_obj "$1" | jq -e "$2" >/dev/null 2>&1 && return 0
    sleep 0.3
  done
  echo "Timed out waiting for $1 ($2); it is $(state "$1")" >&2
  return 1
}

# Home Assistant websocket, run inside the HA container (aiohttp is there). Prints one result
# per line. "__RANDOM_PASSWORD__" in a message becomes a random password nobody sees.
ws() {
  docker exec -i -e HA_TOKEN "$HA_CT" python - "$1" <<'PY'
import asyncio, json, os, secrets, sys, aiohttp

async def main():
    async with aiohttp.ClientSession() as s, s.ws_connect("http://localhost:8123/api/websocket") as w:
        await w.receive_json()
        await w.send_json({"type": "auth", "access_token": os.environ["HA_TOKEN"]})
        if (await w.receive_json())["type"] != "auth_ok":
            sys.exit("websocket auth failed")
        for i, msg in enumerate(json.loads(sys.argv[1]), 1):
            msg = {k: secrets.token_urlsafe(32) if v == "__RANDOM_PASSWORD__" else v for k, v in msg.items()}
            await w.send_json({**msg, "id": i})
            while (r := await w.receive_json()).get("id") != i:
                pass
            print(json.dumps(r))

asyncio.run(main())
PY
}

# --- People from the contract -----------------------------------------------------------------
person_ids() { jq -r '.people[].id' "$PEOPLE_JSON"; }
field() { jq -r --arg p "$1" --arg f "$2" '.people[] | select(.id == $p) | .[$f]' "$PEOPLE_JSON"; }
who() { # aayush|sid|both -> ids
  case "${1:-}" in
    both) person_ids ;;
    *) [ -n "$(field "${1:-}" id)" ] || die "Unknown person '${1:-}' (aayush, sid or both)"; echo "$1" ;;
  esac
}
zone_name() { state_obj zone.warehouse | jq -r '.attributes.friendly_name // empty'; }

move() { # in|out ID
  local p=$1 id=$2 ent zname
  ent=$(field "$id" person_entity)
  zname=$(zone_name); [ -n "$zname" ] || die "No zone.warehouse"
  if [ "$p" = in ]; then
    PHONE=$id "$PHONE_SH" center || die "Fake phone for $id failed (run ./people.sh setup)"
    wait_for "$ent" ".state == \"$zname\"" || return 1
  else
    PHONE=$id "$PHONE_SH" away "$OUT_METERS" || die "Fake phone for $id failed (run ./people.sh setup)"
    wait_for "$ent" ".state != \"$zname\" and .state != \"unknown\"" || return 1
  fi
  echo "$ent: $(state "$ent")"
}

set_activity() { # ID OPTION
  local ent; ent=$(field "$1" activity_entity)
  state_obj "$ent" | jq -e --arg o "$2" '.attributes.options | index($o)' >/dev/null \
    || die "Unknown activity '$2'. Options: $(state_obj "$ent" | jq -r '.attributes.options | join(", ")')"
  call input_select/select_option "$(jq -nc --arg e "$ent" --arg o "$2" '{entity_id:$e, option:$o}')" &&
    wait_for "$ent" ".state == \"$2\"" && echo "$ent: $2"
}

set_ghost() { # ID on|off|toggle
  local ent want; ent=$(field "$1" ghost_entity)
  case "$2" in
    on|off) want=$2 ;;
    toggle) [ "$(state "$ent")" = on ] && want=off || want=on ;;
    *) die "ghost takes on, off or toggle" ;;
  esac
  call "input_boolean/turn_$want" "{\"entity_id\":\"$ent\"}" &&
    wait_for "$ent" ".state == \"$want\"" && echo "$ent: $want"
}

ps5() { # off|on|play [title]
  local payload want
  case "${1:-}" in
    off|on) payload=$1; want=".state == \"$1\"" ;;
    play)
      local title=${2:-Gran Turismo 7}
      payload=$(jq -nc --arg t "$title" '{state:"playing", title:$t}')
      want=".state == \"playing\" and .attributes.media_title == $(jq -n --arg t "$title" '$t')" ;;
    *) die "ps5 takes off, on or play [title]" ;;
  esac
  call mqtt/publish "$(jq -nc --arg t "$PS5_TOPIC" --arg p "$payload" '{topic:$t, payload:$p}')" &&
    wait_for "$PS5" "$want" &&
    echo "$PS5: $(state_obj "$PS5" | jq -r '.state + (if .attributes.media_title then " (" + .attributes.media_title + ")" else "" end)')"
}

status() { # [--json]
  local zname states people
  zname=$(zone_name)
  states=$(api GET states)
  people=$(echo "$states" | jq -c --arg z "$zname" --slurpfile pj "$PEOPLE_JSON" '
    (map({key: .entity_id, value: .}) | from_entries) as $m
    | [$pj[0].people[] | ($m[.person_entity] // {}) as $p
       | ($p.state == $z) as $here
       | {id, present: $here,
          ghost: (($m[.ghost_entity].state // "off") == "on"),
          override: (($m[.activity_entity].state // "automatic") | if . == "automatic" then null else . end),
          since: (if $here then $p.last_changed else null end),
          state: ($p.state // "missing")}]')
  if [ "${1:-}" = --json ]; then
    echo "$people" | jq -c '{type: "people", people: map(del(.state))}'
    return
  fi
  echo "$people" | jq -r '.[] | "\(.id)\t\(if .present then "here since \(.since)" else "away (\(.state))" end)\tactivity \(.override // "automatic")\tghost \(if .ghost then "on" else "off" end)"'
  echo "$states" | jq -r --arg e "$PS5" '.[] | select(.entity_id == $e)
    | "ps5\t\(.state)\(if .attributes.media_title then " (" + .attributes.media_title + ")" else "" end)"'
}

# --- setup ------------------------------------------------------------------------------------
setup() {
  command -v docker >/dev/null || die "setup needs docker (the dev hub)"
  local r users persons owner sid_id
  r=$(ws '[{"type":"config/auth/list"},{"type":"person/list"}]') || die "websocket failed"
  users=$(echo "$r" | sed -n 1p | jq -c .result)
  owner=$(echo "$users" | jq -r '.[] | select(.is_owner) | .id')
  [ -n "$owner" ] || die "No owner account"

  # Sid's account is the one person.sid links to, whatever its username. With no linked
  # account (a new dev hub), create one: admin, username sid, a random password nobody knows
  # until Aayush sets one (he may rename it; nothing depends on the username).
  sid_id=$(echo "$r" | sed -n 2p | jq -r --argjson u "$users" '
    (.result.storage[] | select(.id == "sid") | .user_id) as $linked
    | $u[] | select(.id == $linked) | .id')
  if [ -z "$sid_id" ]; then
    r=$(ws '[{"type":"config/auth/create","name":"Sid","group_ids":["system-admin"],"local_only":false}]')
    sid_id=$(echo "$r" | jq -r '.result.user.id // empty')
    [ -n "$sid_id" ] || die "Creating Sid's user failed: $r"
    r=$(ws "$(jq -nc --arg u "$sid_id" '[{type:"config/auth_provider/homeassistant/create", user_id:$u, username:"sid", password:"__RANDOM_PASSWORD__"}]')")
    echo "$r" | jq -e .success >/dev/null || die "Creating Sid's login failed: $(echo "$r" | jq -c .error)"
    echo "Created account sid (admin). Set its password: Settings > People > Users > Sid > Change password."
  else
    echo "Sid's account exists ($(echo "$users" | jq -r --arg i "$sid_id" '.[] | select(.id == $i) | .username'))"
  fi

  # People: person.aayush on the owner account, person.sid on Sid's.
  persons=$(ws '[{"type":"person/list"}]' | jq -c .result.storage)
  ensure_person() { # ID NAME USER_ID
    local cur; cur=$(echo "$persons" | jq -c --arg i "$1" '.[] | select(.id == $i)')
    if [ -z "$cur" ]; then
      ws "$(jq -nc --arg n "$2" --arg u "$3" '[{type:"person/create", name:$n, user_id:$u, device_trackers:[]}]')" \
        | jq -e --arg i "$1" '.result.id == $i' >/dev/null || die "Creating person.$1 failed"
      echo "Created person.$1"
    elif [ "$(echo "$cur" | jq -r .user_id)" != "$3" ]; then
      ws "$(jq -nc --arg i "$1" --arg u "$3" '[{type:"person/update", person_id:$i, user_id:$u}]')" >/dev/null
      echo "Linked person.$1 to its account"
    fi
  }
  ensure_person aayush Aayush "$owner"
  ensure_person sid Sid "$sid_id"

  # Fake phones, each tracker on its own person only. Both register as the token's user (HA has
  # no way to make a token for another user), so the tracker is then moved to the right person.
  local id
  for id in $(person_ids); do PHONE=$id "$PHONE_SH" register || die "Registering $id's phone failed"; done
  persons=$(ws '[{"type":"person/list"}]' | jq -c .result.storage)
  local updates
  updates=$(echo "$persons" | jq -c '[.[]
    | (.device_trackers // []) as $d
    | ($d - ["device_tracker.homedt_aayush_phone", "device_tracker.homedt_sid_phone"]
       + (if .id == "aayush" or .id == "sid" then ["device_tracker.homedt_\(.id)_phone"] else [] end)) as $n
    | select($n != $d) | {type:"person/update", person_id:.id, device_trackers:$n}]')
  [ "$updates" = "[]" ] || ws "$updates" >/dev/null
  ws '[{"type":"person/list"}]' | jq -r '.result.storage[] | select(.id == "aayush" or .id == "sid")
    | "person.\(.id): trackers \(.device_trackers | join(", "))"'
  move in aayush && move in sid
}

cmd=${1:-help}; shift || true
case "$cmd" in
  setup) setup ;;
  in|out) [ $# -ge 1 ] || usage; ids=$(who "$1") || exit 1; for id in $ids; do move "$cmd" "$id" || exit 1; done ;;
  activity) [ $# -ge 2 ] || usage; who "$1" >/dev/null || exit 1; [ "$1" != both ] || die "One person at a time"; set_activity "$1" "$2" ;;
  ghost) [ $# -ge 2 ] || usage; ids=$(who "$1") || exit 1; for id in $ids; do set_ghost "$id" "$2" || exit 1; done ;;
  ps5) ps5 "$@" ;;
  status) status "${1:-}" ;;
  reset)
    for id in $(person_ids); do
      move in "$id" && set_activity "$id" automatic && set_ghost "$id" off || exit 1
    done
    ps5 off ;;
  *) usage ;;
esac
