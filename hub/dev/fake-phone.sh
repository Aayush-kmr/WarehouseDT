#!/usr/bin/env bash
# Dev hub fake phones: mobile_app registrations made like the HomeDT app makes them, so
# device_tracker.homedt_<phone>_phone and notify.mobile_app_homedt_<phone>_phone exist before a
# real phone registers. Their pushes go to the relay in log mode (hub/push).
#
#   HA_TOKEN=<token> ./fake-phone.sh register        # once; registers as the token's user
#   HA_TOKEN=<token> ./fake-phone.sh center [acc]    # report a fix at the zone.warehouse center
#   HA_TOKEN=<token> ./fake-phone.sh away <m> [acc]  # report a fix <m> meters north of it
#   ./fake-phone.sh at <lat> <lon> [acc]             # report any fix (accuracy default 10 m)
#   ./fake-phone.sh action HOMEDT_CLOSE              # tap a notification button
#
# PHONE picks the phone: test (default, HomeDT Test Phone), aayush or sid (HomeDT Aayush Phone,
# HomeDT Sid Phone; people.sh sets them up). Registration makes HA add the tracker to the
# registering user's person. Each webhook ID is kept in hub/dev/config/homedt-<phone>-phone.json
# (gitignored with the rest of the HA data).
set -uo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
PHONE=${PHONE:-test}
case "$PHONE" in test|aayush|sid) ;; *) echo "PHONE must be test, aayush or sid" >&2; exit 2 ;; esac
NAME="HomeDT $(echo "${PHONE:0:1}" | tr a-z A-Z)${PHONE:1} Phone"   # HomeDT Sid Phone
SLUG="homedt_${PHONE}_phone"
STATE="$HERE/config/homedt-$PHONE-phone.json"
HA_URL=${HA_URL:-http://localhost:8123}
PUSH_URL=${PUSH_URL:-http://local-homedt-push:8080/push}

api() { # METHOD PATH [JSON]; the token goes through a pipe, never argv or disk
  curl -sS -m 10 -X "$1" -H @<(printf 'Authorization: Bearer %s\n' "${HA_TOKEN:?Set HA_TOKEN}") \
    -H 'Content-Type: application/json' ${3:+--data "$3"} "$HA_URL/api/$2"
}
webhook_id() { jq -r '.webhook_id // empty' "$STATE" 2>/dev/null; }
hook() { # JSON body to the registration's webhook (no token: the webhook ID is the secret)
  local id; id=$(webhook_id)
  [ -n "$id" ] || { echo "Not registered: run PHONE=$PHONE ./fake-phone.sh register" >&2; return 1; }
  curl -sS -m 10 -X POST -H 'Content-Type: application/json' --data "$1" "$HA_URL/api/webhook/$id"
}
alive() { hook '{"type":"get_config"}' 2>/dev/null | jq -e .version >/dev/null 2>&1; }
fix() { # lat lon acc
  hook "$(jq -nc --argjson la "$1" --argjson lo "$2" --argjson a "$3" \
    '{type:"update_location",data:{gps:[$la,$lo],gps_accuracy:$a,battery:80}}')" >/dev/null
}
zone() { api GET states/zone.warehouse | jq -er '"\(.attributes.latitude) \(.attributes.longitude)"'; }

case "${1:-}" in
  register)
    if alive; then echo "Already registered (webhook works)"; exit 0; fi
    body=$(jq -nc --arg url "$PUSH_URL" --arg id "homedt-$PHONE-phone" --arg name "$NAME" '{
      app_id: "smarterhomes", app_name: "HomeDT", app_version: "dev",
      device_id: $id, device_name: $name,
      manufacturer: "Apple", model: "iPhone (fake)", os_name: "iOS", os_version: "26.0",
      supports_encryption: false,
      app_data: {push_token: ("dev-fake-apns-token-" + $id), push_url: $url}}')
    out=$(api POST mobile_app/registrations "$body") || exit 1
    echo "$out" | jq -e .webhook_id >/dev/null || { echo "Registration failed: $out" >&2; exit 1; }
    echo "$out" | jq '{webhook_id}' > "$STATE"
    echo "Registered $NAME: device_tracker.$SLUG, notify.mobile_app_$SLUG"
    ;;
  center)
    read -r lat lon < <(zone) || { echo "No zone.warehouse" >&2; exit 1; }
    fix "$lat" "$lon" "${2:-10}"
    ;;
  away)
    read -r lat lon < <(zone) || { echo "No zone.warehouse" >&2; exit 1; }
    fix "$(echo "$lat + ${2:?meters} / 111320" | bc -l)" "$lon" "${3:-10}"
    ;;
  at)
    fix "${2:?lat}" "${3:?lon}" "${4:-10}"
    ;;
  action)
    hook "$(jq -nc --arg a "${2:?action}" \
      '{type:"fire_event",data:{event_type:"mobile_app_notification_action",event_data:{action:$a}}}')" >/dev/null
    ;;
  *)
    sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
