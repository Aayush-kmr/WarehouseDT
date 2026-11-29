"""HomeDT push relay: Home Assistant mobile_app notifications to Apple push (APNs).

Home Assistant's mobile_app notify posts each notification as JSON to the push_url the app
registered (http://local-homedt-push:8080/push). The body is built in
homeassistant/components/mobile_app/notify.py (_send_message):

    {"message": "...", "title": "...",            # title only if set
     "data": {"actions": [{"action": "HOMEDT_CLOSE", "title": "Close"}], "tag": "...", ...},
     "push_token": "<APNs device token>",
     "registration_info": {"app_id": "...", "app_version": "...", "webhook_id": "...",
                           "os_version": "..."}}

Home Assistant reads the response as JSON: 200/201/202 is success, anything else is logged with
the body's "message". This relay turns the body into an APNs alert: title and body, data.tag as
thread-id and collapse id, data.actions as the iOS category (the action identifiers joined with
"+", so [HOMEDT_CLOSE] is category HOMEDT_CLOSE) and data.push keys (sound, badge,
interruption-level, category) copied into aps. The actions also ride along under "homedt".

Modes:
  apns  sign an ES256 JWT with the .p8 key and send to Apple (sandbox or production; a token
        Apple calls a BadDeviceToken is retried once on the other endpoint).
  log   no Apple call: print the push and post it to LOG_WEBHOOK (the dev hub turns it into a
        persistent notification).

Settings come from /data/options.json (Home Assistant OS add-on) or the environment:
  RELAY_MODE (apns|log), APNS_ENV (sandbox|production), APNS_KEY_PATH, APNS_KEY_ID,
  APNS_TEAM_ID, APNS_BUNDLE_ID, LOG_WEBHOOK, PORT (8080).
"""

import itertools
import json
import logging
import os
import sys
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

log = logging.getLogger("homedt-push")
logging.basicConfig(stream=sys.stdout, level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

HOSTS = {"sandbox": "https://api.sandbox.push.apple.com", "production": "https://api.push.apple.com"}


def load_settings():
    opts = {}
    if os.path.exists("/data/options.json"):
        with open("/data/options.json") as f:
            opts = json.load(f)
    env = os.environ.get
    s = {
        "mode": opts.get("mode") or env("RELAY_MODE", "log"),
        "apns_env": opts.get("apns_env") or env("APNS_ENV", "sandbox"),
        "key_path": opts.get("key_path") or env("APNS_KEY_PATH", ""),
        "key_id": opts.get("key_id") or env("APNS_KEY_ID", ""),
        "team_id": opts.get("team_id") or env("APNS_TEAM_ID", ""),
        "bundle_id": opts.get("bundle_id") or env("APNS_BUNDLE_ID", ""),
        "log_webhook": opts.get("log_webhook") or env("LOG_WEBHOOK", ""),
        "port": int(opts.get("port") or env("PORT", "8080")),
    }
    if s["mode"] not in ("apns", "log") or s["apns_env"] not in HOSTS:
        sys.exit(f"bad mode {s['mode']!r} or apns_env {s['apns_env']!r}")
    if s["mode"] == "apns":
        missing = [k for k in ("key_path", "key_id", "team_id", "bundle_id") if not s[k]]
        if missing:
            sys.exit(f"apns mode needs {', '.join(missing)}")
    return s


SETTINGS = load_settings()
SEQ = itertools.count(1)


def apns_payload(body):
    """Build the APNs JSON and headers from a mobile_app notify body."""
    data = body.get("data") or {}
    actions = [a for a in data.get("actions") or [] if isinstance(a, dict) and a.get("action")]
    aps = {"alert": {"body": body.get("message", "")}, "sound": "default"}
    if body.get("title"):
        aps["alert"]["title"] = body["title"]
    if actions:
        aps["category"] = "+".join(a["action"] for a in actions)
    tag = data.get("tag")
    if tag:
        aps["thread-id"] = str(tag)
    for key in ("sound", "badge", "interruption-level", "category"):
        if key in (data.get("push") or {}):
            aps[key] = data["push"][key]
    payload = {"aps": aps, "homedt": {"actions": actions, "tag": tag}}
    headers = {"apns-push-type": "alert", "apns-priority": "10"}
    if tag:
        headers["apns-collapse-id"] = str(tag)[:64]
    return payload, headers


class Apns:
    """HTTP/2 client with a cached provider token (Apple wants it refreshed within an hour)."""

    def __init__(self, s):
        import httpx  # only needed in apns mode
        import jwt

        self.s, self.jwt = s, jwt
        with open(s["key_path"]) as f:
            self.key = f.read()
        self.client = httpx.Client(http2=True, timeout=10)
        self.lock = threading.Lock()
        self.token, self.made = "", 0.0

    def bearer(self):
        with self.lock:
            if time.time() - self.made > 40 * 60:
                self.made = time.time()
                self.token = self.jwt.encode(
                    {"iss": self.s["team_id"], "iat": int(self.made)},
                    self.key, algorithm="ES256", headers={"kid": self.s["key_id"]})
            return self.token

    def send(self, device_token, payload, headers, env):
        r = self.client.post(
            f"{HOSTS[env]}/3/device/{device_token}",
            json=payload,
            headers={**headers, "apns-topic": self.s["bundle_id"], "authorization": f"bearer {self.bearer()}"})
        reason = "" if r.status_code == 200 else (r.json().get("reason", "") if r.content else "")
        return r.status_code, reason, r.headers.get("apns-id", "")


APNS = Apns(SETTINGS) if SETTINGS["mode"] == "apns" else None


def short(token):
    return f"{token[:8]}..." if len(token) > 8 else token


def post_log_webhook(entry):
    if not SETTINGS["log_webhook"]:
        return
    req = urllib.request.Request(
        SETTINGS["log_webhook"], data=json.dumps(entry).encode(), method="POST",
        headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=5).read()
    except OSError as e:
        log.warning("log webhook failed: %s", e)


def deliver(body):
    """Returns (http status for Home Assistant, response dict)."""
    token = body.get("push_token") or ""
    if not token or "message" not in body:
        log.error("rejected: body has no push_token or message (keys %s)", sorted(body))
        return 400, {"message": "Body needs push_token and message"}
    if body["message"] == "clear_notification":
        log.info("ignored clear_notification for %s", short(token))
        return 200, {"success": True}
    payload, headers = apns_payload(body)
    reg = body.get("registration_info") or {}
    entry = {
        "id": next(SEQ), "mode": SETTINGS["mode"], "device": short(token), "app_id": reg.get("app_id"),
        "title": body.get("title", ""), "body": body.get("message", ""),
        "category": payload["aps"].get("category"),
        "actions": [a.get("title") for a in payload["homedt"]["actions"]],
        "received_keys": sorted(body), "registration_keys": sorted(reg),
        "apns": payload,
    }
    if SETTINGS["mode"] == "log":
        print("PUSH " + json.dumps(entry, separators=(",", ":")), flush=True)
        threading.Thread(target=post_log_webhook, args=(entry,), daemon=True).start()
        return 201, {"success": True}

    env = SETTINGS["apns_env"]
    try:
        status, reason, apns_id = APNS.send(token, payload, headers, env)
        if status == 400 and reason == "BadDeviceToken":
            env = "production" if env == "sandbox" else "sandbox"
            status, reason, apns_id = APNS.send(token, payload, headers, env)
    except Exception as e:  # network, TLS, bad key
        log.error("APNs send failed for %s: %s", short(token), e)
        return 502, {"message": f"Could not reach Apple: {e.__class__.__name__}"}
    entry.update(apns_env=env, status=status, reason=reason, apns_id=apns_id)
    print("PUSH " + json.dumps(entry, separators=(",", ":")), flush=True)
    if status == 200:
        return 201, {"success": True}
    log.error("APNs refused push %s for %s: %s %s", entry["id"], short(token), status, reason)
    return (429 if status == 429 else 500), {"message": f"Apple refused the push: {status} {reason}"}


class Handler(BaseHTTPRequestHandler):
    def _reply(self, status, obj):
        raw = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        if self.path == "/health":
            return self._reply(200, {"ok": True, "mode": SETTINGS["mode"], "apns_env": SETTINGS["apns_env"]})
        self._reply(404, {"message": "Not found"})

    def do_POST(self):
        if self.path != "/push":
            return self._reply(404, {"message": "Not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)))
            if not isinstance(body, dict):
                raise ValueError("not an object")
        except ValueError as e:
            log.error("rejected: invalid JSON (%s)", e)
            return self._reply(400, {"message": "Invalid JSON"})
        self._reply(*deliver(body))

    def log_message(self, fmt, *args):  # quiet access log; pushes are logged in deliver()
        pass


if __name__ == "__main__":
    log.info("HomeDT push relay on :%d, mode %s, APNs %s", SETTINGS["port"], SETTINGS["mode"], SETTINGS["apns_env"])
    ThreadingHTTPServer(("0.0.0.0", SETTINGS["port"]), Handler).serve_forever()
