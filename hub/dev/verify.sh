#!/usr/bin/env bash
# Proves the hub exposes every entity in contracts/devices.json with its key attributes,
# and that services change state. Works against the dev hub or the real one.
#
#   HA_TOKEN=<long-lived token> ./verify.sh          # HA_URL defaults to http://localhost:8123
#
# Prints PASS or FAIL per check, writes the same to verify.log, exits 1 on any failure.
# The token is only sent as a request header; it is never printed or written to disk.
# Leaves devices as it found them (strip, garage, thermostat, media players).
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
DEVICES="$HERE/../../contracts/devices.json"
LOG="$HERE/verify.log"
HA_URL=${HA_URL:-http://localhost:8123}
TIMEOUT=10

if [ -z "${HA_TOKEN:-}" ]; then
  echo "Set HA_TOKEN to a long-lived access token (HA profile > Security)." >&2
  exit 2
fi
for bin in curl jq; do
  command -v "$bin" >/dev/null || { echo "Needs $bin" >&2; exit 2; }
done

exec > >(tee "$LOG") 2>&1

FAILS=0
CHECKS=0
pass() { CHECKS=$((CHECKS + 1)); printf 'PASS  %-38s %s\n' "$1" "$2"; }
fail() { CHECKS=$((CHECKS + 1)); FAILS=$((FAILS + 1)); printf 'FAIL  %-38s %s\n' "$1" "$2"; }
check() { # entity, description, condition-exit-code
  if [ "$3" -eq 0 ]; then pass "$1" "$2"; else fail "$1" "$2"; fi
}

# api METHOD PATH [JSON]: the auth header goes through a pipe, so the token stays out of argv and disk.
api() {
  curl -sS -m 10 -X "$1" \
    -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") \
    -H 'Content-Type: application/json' \
    ${3:+--data "$3"} "$HA_URL/api/$2"
}
state() { api GET "states/$1"; }
call() { api POST "services/$1" "$2" >/dev/null; }

# wait_for ENTITY JQ_FILTER [SECONDS]: polls until the filter is true on the entity's state object.
wait_for() {
  local deadline=$(( $(date +%s) + ${3:-$TIMEOUT} ))
  while [ "$(date +%s)" -le "$deadline" ]; do
    state "$1" | jq -e "$2" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  return 1
}

# --- Header -------------------------------------------------------------------
config=$(api GET config) || { echo "FAIL  cannot reach $HA_URL"; exit 1; }
if ! echo "$config" | jq -e .version >/dev/null 2>&1; then
  echo "FAIL  $HA_URL rejected the token or is not Home Assistant: $(echo "$config" | head -c 200)"
  exit 1
fi
echo "HomeDT hub verify  $(date '+%Y-%m-%d %H:%M:%S %Z')"
echo "Hub: $HA_URL  ($(echo "$config" | jq -r '.location_name + ", Home Assistant " + .version'))"
echo "Devices: contracts/devices.json ($(jq '.devices | length' "$DEVICES") devices)"
echo

# --- Entity checks ------------------------------------------------------------
echo "== Entities"
# One line per entity: entity_id <tab> device kind <tab> role (main or the related key)
entities=$(jq -r '.devices[] | ([.entity_id, .kind, "main"] | @tsv),
  ((.related // {}) | to_entries[] | [.value, "related", .key] | @tsv)' "$DEVICES")

while IFS=$'\t' read -r eid kind role; do
  s=$(state "$eid")
  if ! echo "$s" | jq -e --arg e "$eid" '.entity_id == $e' >/dev/null 2>&1; then
    fail "$eid" "exists (not found)"
    continue
  fi
  st=$(echo "$s" | jq -r .state)
  if [ "$st" = "unavailable" ] || [ "$st" = "unknown" ]; then
    fail "$eid" "available (state is $st)"
    continue
  fi
  pass "$eid" "exists, state $st"

  has() { echo "$s" | jq -e "$1" >/dev/null 2>&1; echo $?; }
  case "$kind:$eid" in
    game_console:media_player.*) # read-only like the PlayStation Network player; verify-people.sh plays it
      check "$eid" "$(echo "$s" | jq -r '.attributes | "device class \(.device_class), features \(.supported_features)"'), state $st" \
        "$(has '.attributes.device_class == "receiver" and .attributes.supported_features == 0 and (.state | IN("off", "on", "playing"))')" ;;
    *:light.*)
      check "$eid" "supported_color_modes $(echo "$s" | jq -c .attributes.supported_color_modes)" \
        "$(has '.attributes.supported_color_modes | length > 0')"
      if [ "$kind" = "light_strip" ]; then
        check "$eid" "effect_list $(echo "$s" | jq -c .attributes.effect_list)" \
          "$(has '.attributes.effect_list | length > 0')"
      fi ;;
    *:cover.*)
      check "$eid" "current_position $(echo "$s" | jq .attributes.current_position)" \
        "$(has '.attributes.current_position | type == "number"')" ;;
    *:climate.*)
      check "$eid" "$(echo "$s" | jq -r '.attributes | "hvac_action \(.hvac_action), temperature \(.temperature), current_temperature \(.current_temperature)"')" \
        "$(has '.attributes | (.hvac_action != null) and (.temperature | type == "number") and (.current_temperature | type == "number")')" ;;
    *:media_player.*)
      was_off=0
      if [ "$st" = "off" ]; then
        was_off=1
        call media_player/turn_on "{\"entity_id\":\"$eid\"}"
        wait_for "$eid" '.state != "off"'
      fi
      s=$(state "$eid")
      check "$eid" "volume_level when on ($(echo "$s" | jq -r '"\(.state), \(.attributes.volume_level)"'))" \
        "$(has '.state != "off" and (.attributes.volume_level | type == "number")')"
      if [ "$was_off" = 1 ]; then
        call media_player/turn_off "{\"entity_id\":\"$eid\"}"
        wait_for "$eid" '.state == "off"' >/dev/null
      fi ;;
    *:sensor.*)
      check "$eid" "numeric with unit ($st $(echo "$s" | jq -r '.attributes.unit_of_measurement // "no unit"'))" \
        "$(has '(.state | tonumber? != null) and (.attributes.unit_of_measurement // "" | length > 0)')" ;;
    *:binary_sensor.*)
      check "$eid" "on/off state ($st)" "$( [ "$st" = on ] || [ "$st" = off ]; echo $?)" ;;
    *:camera.*)
      ctype=$(curl -sS -m 10 -o /dev/null -w '%{content_type} %{size_download}' \
        -H @<(printf 'Authorization: Bearer %s\n' "$HA_TOKEN") "$HA_URL/api/camera_proxy/$eid")
      [[ $ctype =~ ^image/.*\ [1-9][0-9]*$ ]]; rc=$?
      check "$eid" "snapshot ($ctype bytes)" $rc ;;
  esac
done <<< "$entities"

# --- Service checks -----------------------------------------------------------
echo
echo "== Services (state must change within ${TIMEOUT}s)"

# 1. Toggle the TV stand strip, then toggle it back.
eid=light.mancave_tv_light
before=$(state $eid | jq -r .state)
call light/toggle "{\"entity_id\":\"$eid\"}"
wait_for $eid ".state != \"$before\" and .state != \"unavailable\""; rc=$?
check $eid "light.toggle: $before -> $(state $eid | jq -r .state)" $rc
call light/toggle "{\"entity_id\":\"$eid\"}"
wait_for $eid ".state == \"$before\"" >/dev/null

# 2. Open the garage from closed, then close it again so the open alert doesn't fire.
eid=cover.garage_door
if [ "$(state $eid | jq -r .state)" != closed ]; then
  call cover/close_cover "{\"entity_id\":\"$eid\"}"
  wait_for $eid '.state == "closed"' 20 >/dev/null
fi
before=$(state $eid | jq -r .state)
call cover/open_cover "{\"entity_id\":\"$eid\"}"
wait_for $eid '.state == "opening" or .state == "open"'; rc=$?
check $eid "cover.open_cover: $before -> $(state $eid | jq -r '"\(.state) at \(.attributes.current_position)%"')" $rc
wait_for $eid '.state == "open"' 20; rc=$?
check $eid "reaches open ($(state $eid | jq -r '.attributes.current_position')%)" $rc
call cover/close_cover "{\"entity_id\":\"$eid\"}"
wait_for $eid '.state == "closed"' 20 >/dev/null

# 3. Set the thermostat target one degree away, then restore it.
eid=climate.vine_thermostat
s=$(state $eid)
mode=$(echo "$s" | jq -r .state)
before=$(echo "$s" | jq -r '.attributes.temperature // 68')
target=$(echo "$s" | jq -r '(.attributes.temperature // 68) as $t | if $t + 1 > (.attributes.max_temp // 85) then $t - 1 else $t + 1 end')
call climate/set_temperature "{\"entity_id\":\"$eid\",\"temperature\":$target,\"hvac_mode\":\"heat\"}"
wait_for $eid ".attributes.temperature == $target and .state == \"heat\""; rc=$?
check $eid "climate.set_temperature: $before -> $(state $eid | jq -r .attributes.temperature)" $rc
call climate/set_temperature "{\"entity_id\":\"$eid\",\"temperature\":$before}"
[ "$mode" != heat ] && call climate/set_hvac_mode "{\"entity_id\":\"$eid\",\"hvac_mode\":\"$mode\"}"

# --- Result -------------------------------------------------------------------
echo
if [ "$FAILS" -eq 0 ]; then
  echo "RESULT  PASS  ($CHECKS checks)"
else
  echo "RESULT  FAIL  ($FAILS of $CHECKS checks failed)"
fi
sleep 0.2  # let tee flush
[ "$FAILS" -eq 0 ]
