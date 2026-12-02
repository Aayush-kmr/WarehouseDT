"""HomeDT dev simulator.

Reads contracts/devices.json at startup and, for every device and related entity, publishes
an MQTT discovery config with the exact production entity ID (default_entity_id), then keeps
realistic state alive and answers commands from Home Assistant.

Media players have no MQTT platform: the simulator publishes a power switch and a volume
number per player, and hub/dev/config/configuration.yaml wraps them in universal media players.

Test hooks (MQTT, also reachable from HA):
  homedt/sim/kidde/co_spike     payload = ppm (default 45); also button.kidde_simulate_co_spike
  homedt/sim/motion/trigger     any payload; fires parking motion now
  homedt/sim/ps5/set            off | on | {"state": "playing", "title": "Gran Turismo 7"}
"""

import io
import json
import logging
import os
import random
import threading
import time
from datetime import datetime

import paho.mqtt.client as mqtt
from PIL import Image, ImageDraw, ImageFont

BASE = "homedt/sim"
AVAIL = f"{BASE}/status"
DISCOVERY = "homeassistant"
CO_SPIKE_TOPIC = f"{BASE}/kidde/co_spike"
MOTION_TRIGGER_TOPIC = f"{BASE}/motion/trigger"
PS5_TOPIC = f"{BASE}/ps5/set"
EFFECTS = ["Rainbow", "Pulse", "Chase", "None"]

log = logging.getLogger("sim")
lock = threading.RLock()


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


class Entity:
    component = ""

    def __init__(self, sim, entity_id, device, name=None):
        self.sim = sim
        self.entity_id = entity_id
        self.domain, _, self.object_id = entity_id.partition(".")
        self.device = device
        self.name = name
        self.topic = f"{BASE}/{self.domain}/{self.object_id}"
        self.next_tick = 0.0

    def discovery(self):
        cfg = {
            "name": self.name,
            "unique_id": "homedt_sim_" + self.entity_id.replace(".", "_"),
            "default_entity_id": self.entity_id,
            "availability_topic": AVAIL,
            "device": {
                "identifiers": [f"homedt_sim_{self.device['id']}"],
                "name": self.device["name"],
                "manufacturer": "HomeDT simulator",
                "model": self.device["kind"],
            },
        }
        cfg.update(self.config())
        return f"{DISCOVERY}/{self.component}/homedt_sim/{self.object_id}/config", cfg

    def config(self):
        return {}

    def commands(self):
        """Map of topic -> handler(payload: bytes)."""
        return {}

    def publish_state(self):
        pass

    def tick(self, now):
        pass

    def pub(self, suffix, payload, retain=True):
        self.sim.publish(f"{self.topic}/{suffix}", payload, retain)


class Light(Entity):
    component = "light"

    def __init__(self, sim, entity_id, device, name=None, on=False, brightness=200, rgb=(255, 140, 40)):
        super().__init__(sim, entity_id, device, name)
        self.on = on
        self.brightness = brightness
        self.color_mode = "color_temp"
        self.kelvin = 3000
        self.rgb = list(rgb)
        self.effect = "None"

    def config(self):
        return {
            "schema": "json",
            "state_topic": f"{self.topic}/state",
            "command_topic": f"{self.topic}/set",
            "brightness": True,
            "supported_color_modes": ["color_temp", "rgb"],
            "color_temp_kelvin": True,
            "min_kelvin": 2200,
            "max_kelvin": 6500,
            "effect": True,
            "effect_list": EFFECTS,
        }

    def commands(self):
        return {f"{self.topic}/set": self.on_set}

    def on_set(self, payload):
        data = json.loads(payload)
        if "state" in data:
            self.on = data["state"] == "ON"
        if "brightness" in data:
            self.brightness = clamp(int(data["brightness"]), 1, 255)
        if "color_temp" in data:
            self.color_mode = "color_temp"
            self.kelvin = clamp(int(data["color_temp"]), 2200, 6500)
        if "color" in data:
            c = data["color"]
            self.color_mode = "rgb"
            self.rgb = [int(c.get(k, 0)) for k in ("r", "g", "b")]
        if "effect" in data and data["effect"] in EFFECTS:
            self.effect = data["effect"]
        self.publish_state()

    def publish_state(self):
        r, g, b = self.rgb
        self.pub("state", json.dumps({
            "state": "ON" if self.on else "OFF",
            "brightness": self.brightness,
            "color_mode": self.color_mode,
            "color_temp": self.kelvin,
            "color": {"r": r, "g": g, "b": b},
            "effect": self.effect,
        }))


class GarageDoor(Entity):
    component = "cover"
    STEP = 2           # percent per tick
    INTERVAL = 0.12    # seconds per tick

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name)
        self.position = 0
        self.target = None
        self.state = "closed"

    def config(self):
        return {
            "device_class": "garage",
            "command_topic": f"{self.topic}/set",
            "state_topic": f"{self.topic}/state",
            "position_topic": f"{self.topic}/position",
            "set_position_topic": f"{self.topic}/set_position",
            "payload_open": "OPEN",
            "payload_close": "CLOSE",
            "payload_stop": "STOP",
            "position_open": 100,
            "position_closed": 0,
        }

    def commands(self):
        return {f"{self.topic}/set": self.on_set, f"{self.topic}/set_position": self.on_set_position}

    def on_set(self, payload):
        cmd = payload.decode()
        if cmd == "OPEN":
            self.move_to(100)
        elif cmd == "CLOSE":
            self.move_to(0)
        elif cmd == "STOP":
            self.target = None
            self.state = "open" if self.position > 0 else "closed"
            self.publish_state()

    def on_set_position(self, payload):
        self.move_to(clamp(int(float(payload)), 0, 100))

    def move_to(self, target):
        if target == self.position:
            return
        self.target = target
        self.state = "opening" if target > self.position else "closing"
        self.publish_state()

    def tick(self, now):
        if self.target is None or now < self.next_tick:
            return
        self.next_tick = now + self.INTERVAL
        if self.target > self.position:
            self.position = min(self.target, self.position + self.STEP)
        else:
            self.position = max(self.target, self.position - self.STEP)
        if self.position == self.target:
            self.target = None
            self.state = "open" if self.position > 0 else "closed"
        self.publish_state()

    def publish_state(self):
        self.pub("position", str(self.position))
        self.pub("state", self.state)


class Thermostat(Entity):
    component = "climate"
    AMBIENT = 58.0  # unheated warehouse, deg F

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name)
        self.mode = "heat"
        self.target = 68.0
        self.current = 63.0
        self.heating = False

    def config(self):
        return {
            "modes": ["heat", "off"],
            "mode_command_topic": f"{self.topic}/mode/set",
            "mode_state_topic": f"{self.topic}/mode",
            "temperature_command_topic": f"{self.topic}/target/set",
            "temperature_state_topic": f"{self.topic}/target",
            "current_temperature_topic": f"{self.topic}/current",
            "action_topic": f"{self.topic}/action",
            "temperature_unit": "F",
            "min_temp": 45,
            "max_temp": 85,
            "temp_step": 1,
            "precision": 0.1,
        }

    def commands(self):
        return {f"{self.topic}/mode/set": self.on_mode, f"{self.topic}/target/set": self.on_target}

    def on_mode(self, payload):
        mode = payload.decode()
        if mode in ("heat", "off"):
            self.mode = mode
            self.update_action()
            self.publish_state()

    def on_target(self, payload):
        self.target = clamp(round(float(payload)), 45, 85)
        self.update_action()
        self.publish_state()

    def update_action(self):
        # Simple hysteresis so the action doesn't flap around the target.
        if self.mode != "heat":
            self.heating = False
        elif self.current < self.target - 0.5:
            self.heating = True
        elif self.current >= self.target + 0.3:
            self.heating = False

    def tick(self, now):
        if now < self.next_tick:
            return
        self.next_tick = now + 5
        if self.heating:
            self.current += 0.2
        else:
            self.current += (self.AMBIENT - self.current) * 0.01
        self.current += random.uniform(-0.03, 0.03)
        self.update_action()
        self.publish_state()

    def publish_state(self):
        self.pub("mode", self.mode)
        self.pub("target", f"{self.target:.0f}")
        self.pub("current", f"{self.current:.1f}")
        self.pub("action", "heating" if self.heating else "idle")


class Switch(Entity):
    component = "switch"

    def __init__(self, sim, entity_id, device, name=None, on=False):
        super().__init__(sim, entity_id, device, name)
        self.on = on

    def config(self):
        return {"command_topic": f"{self.topic}/set", "state_topic": f"{self.topic}/state"}

    def commands(self):
        return {f"{self.topic}/set": self.on_set}

    def on_set(self, payload):
        self.on = payload.decode() == "ON"
        self.publish_state()

    def publish_state(self):
        self.pub("state", "ON" if self.on else "OFF")


class Volume(Entity):
    component = "number"

    def __init__(self, sim, entity_id, device, name=None, level=0.3):
        super().__init__(sim, entity_id, device, name)
        self.level = level

    def config(self):
        return {
            "command_topic": f"{self.topic}/set",
            "state_topic": f"{self.topic}/state",
            "min": 0,
            "max": 1,
            "step": 0.01,
            "mode": "slider",
        }

    def commands(self):
        return {f"{self.topic}/set": self.on_set}

    def on_set(self, payload):
        self.level = clamp(float(payload), 0.0, 1.0)
        self.publish_state()

    def publish_state(self):
        self.pub("state", f"{self.level:.2f}")


class Sensor(Entity):
    """Numeric sensor with a slow, mean-reverting random walk."""

    component = "sensor"

    def __init__(self, sim, entity_id, device, name=None, *, unit, device_class=None,
                 mean, spread, step, decimals=0, interval=10, icon=None):
        super().__init__(sim, entity_id, device, name)
        self.unit, self.device_class, self.icon = unit, device_class, icon
        self.mean, self.spread, self.step = mean, spread, step
        self.decimals, self.interval = decimals, interval
        self.value = mean + random.uniform(-spread, spread) / 2

    def config(self):
        cfg = {
            "state_topic": f"{self.topic}/state",
            "unit_of_measurement": self.unit,
            "state_class": "measurement",
            "suggested_display_precision": self.decimals,
        }
        if self.device_class:
            cfg["device_class"] = self.device_class
        if self.icon:
            cfg["icon"] = self.icon
        return cfg

    def drift(self):
        pull = (self.mean - self.value) * 0.1
        self.value += pull + random.uniform(-self.step, self.step)
        self.value = clamp(self.value, self.mean - self.spread, self.mean + self.spread)

    def tick(self, now):
        if now < self.next_tick:
            return
        self.next_tick = now + self.interval
        self.drift()
        self.publish_state()

    def publish_state(self):
        self.pub("state", f"{max(0, self.value):.{self.decimals}f}")


class COSensor(Sensor):
    SPIKE_HOLD = 120  # seconds at the spike level before it decays

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name, unit="ppm", device_class="carbon_monoxide",
                         mean=0.5, spread=1.5, step=0.4, interval=5)
        self.spike_until = 0.0

    def commands(self):
        return {CO_SPIKE_TOPIC: self.on_spike}

    def on_spike(self, payload):
        try:
            ppm = float(payload) if payload else 45.0
        except ValueError:
            ppm = 45.0
        log.info("CO spike to %s ppm", ppm)
        self.value = ppm
        self.spike_until = time.monotonic() + self.SPIKE_HOLD
        self.publish_state()

    def drift(self):
        now = time.monotonic()
        if now < self.spike_until:
            self.value += random.uniform(-0.5, 0.5)
        elif self.value > self.mean + self.spread:
            self.value *= 0.85  # ventilating
        else:
            super().drift()


class SpikeButton(Entity):
    component = "button"

    def config(self):
        return {"command_topic": CO_SPIKE_TOPIC, "payload_press": "45", "icon": "mdi:molecule-co"}


class Motion(Entity):
    component = "binary_sensor"
    ON_SECONDS = 10

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name)
        self.on = False
        self.off_at = 0.0
        self.next_trigger = time.monotonic() + random.uniform(20, 60)

    def config(self):
        return {"device_class": "motion", "state_topic": f"{self.topic}/state"}

    def commands(self):
        return {MOTION_TRIGGER_TOPIC: lambda _p: self.trigger(time.monotonic())}

    def trigger(self, now):
        self.on = True
        self.off_at = now + self.ON_SECONDS
        self.next_trigger = now + random.uniform(50, 70)
        self.publish_state()

    def tick(self, now):
        if self.on and now >= self.off_at:
            self.on = False
            self.publish_state()
        elif not self.on and now >= self.next_trigger:
            self.trigger(now)

    def publish_state(self):
        self.pub("state", "ON" if self.on else "OFF")


class Camera(Entity):
    component = "camera"
    INTERVAL = 3
    W, H = 640, 360

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name)
        try:
            self.font = ImageFont.load_default(size=16)
        except TypeError:
            self.font = ImageFont.load_default()

    def config(self):
        return {"topic": f"{self.topic}/image"}

    def tick(self, now):
        if now < self.next_tick:
            return
        self.next_tick = now + self.INTERVAL
        self.publish_state()

    def frame(self):
        w, h = self.W, self.H
        img = Image.new("RGB", (w, h))
        d = ImageDraw.Draw(img)
        for y in range(h):  # dim ceiling-to-floor gradient
            v = 10 + int(14 * y / h)
            d.line([(0, y), (w, y)], fill=(v, v + 1, v + 4))
        # floor perspective lines
        for x in range(-w, 2 * w, 80):
            d.line([(w / 2, h * 0.55), (x, h)], fill=(30, 32, 36))
        # garage door opening; the raised part shows the outside dusk
        door = self.sim.find(GarageDoor)
        pos = door.position if door else 0
        x0, y0, x1, y1 = 150, 70, 490, 300
        d.rectangle([x0 - 8, y0 - 8, x1 + 8, y1], outline=(55, 58, 64), width=6)
        d.rectangle([x0, y0, x1, y1], fill=(46, 54, 70))
        panel_bottom = y1 - (y1 - y0) * pos / 100
        for py in range(y0, int(panel_bottom), 23):
            d.rectangle([x0, py, x1, min(py + 21, panel_bottom)], fill=(38, 40, 45), outline=(26, 27, 30))
        motion = self.sim.find(Motion)
        if motion and motion.on:
            d.ellipse([300, 210, 340, 250], fill=(70, 70, 74))
            d.rectangle([305, 245, 335, 320], fill=(70, 70, 74))
            d.text((w - 90, h - 28), "MOTION", fill=(230, 90, 80), font=self.font)
        # sensor noise
        px = img.load()
        for _ in range(2500):
            x, y = random.randrange(w), random.randrange(h)
            r, g, b = px[x, y]
            n = random.randint(-8, 8)
            px[x, y] = (clamp(r + n, 0, 255), clamp(g + n, 0, 255), clamp(b + n, 0, 255))
        stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        d.text((12, 10), f"GARAGE  {stamp}", fill=(200, 200, 200), font=self.font)
        d.text((w - 110, 10), "SIMULATED", fill=(150, 150, 150), font=self.font)
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=70)
        return buf.getvalue()

    def publish_state(self):
        self.pub("image", self.frame())


class GameConsole(Entity):
    """PS5 session as the PlayStation Network integration sees it: off, on (online, no game) or
    playing a title. Published as a sensor with the title in its attributes; a template media
    player in configuration.yaml turns it into a read-only media_player like the integration's."""

    component = "sensor"

    def __init__(self, sim, entity_id, device, name=None):
        super().__init__(sim, entity_id, device, name)
        self.state, self.title, self.title_id = "off", None, None

    def config(self):
        return {
            "state_topic": f"{self.topic}/state",
            "json_attributes_topic": f"{self.topic}/attributes",
            "device_class": "enum",
            "options": ["off", "on", "playing"],
            "icon": "mdi:sony-playstation",
        }

    def commands(self):
        return {PS5_TOPIC: self.on_set}

    def on_set(self, payload):
        text = payload.decode().strip()
        data = json.loads(text) if text.startswith("{") else {"state": text.lower()}
        state = data.get("state", "playing" if data.get("title") else "on")
        if state not in ("off", "on", "playing"):
            raise ValueError(f"unknown PS5 state {state!r}")
        title = (data.get("title") or "").strip() or None
        if state == "playing" and not title:
            title = "Gran Turismo 7"
        if state != "playing":
            title = None
        self.state, self.title = state, title
        # Real title IDs look like PPSA01234_00; the simulator makes an obviously fake one.
        self.title_id = data.get("title_id") or (
            "SIMU" + f"{sum(map(ord, title)) % 100000:05d}" + "_00" if title else None)
        log.info("PS5 %s%s", state, f" ({title})" if title else "")
        self.publish_state()

    def publish_state(self):
        self.pub("state", self.state)
        self.pub("attributes", json.dumps({"title": self.title, "title_id": self.title_id}))


def build(sim, device):
    """Entities for one contract device: the main entity plus its related entities."""
    eid, kind = device["entity_id"], device["kind"]
    obj = eid.partition(".")[2]
    out = []
    if kind in ("light", "light_strip"):
        out.append(Light(sim, eid, device, on=kind == "light_strip", rgb=(60, 90, 255) if kind == "light_strip" else (255, 140, 40)))
    elif kind == "garage_door":
        out.append(GarageDoor(sim, eid, device))
    elif kind == "thermostat":
        out.append(Thermostat(sim, eid, device))
    elif kind in ("tv", "soundbar"):
        # Wrapped by a universal media player with entity ID `eid` in configuration.yaml.
        out.append(Switch(sim, f"switch.{obj}_power", device, "Power", on=False))
        out.append(Volume(sim, f"number.{obj}_volume", device, "Volume", level=0.25 if kind == "tv" else 0.4))
    elif kind == "temp_sensor":
        out.append(Sensor(sim, eid, device, unit="°F", device_class="temperature", mean=69, spread=4, step=0.2, decimals=1))
    elif kind == "air_quality":
        out.append(COSensor(sim, eid, device))
        out.append(SpikeButton(sim, "button.kidde_simulate_co_spike", device, "Simulate CO spike"))
    elif kind == "camera":
        out.append(Camera(sim, eid, device))
    elif kind == "motion_sensor":
        out.append(Motion(sim, eid, device))
    elif kind == "game_console":
        # Wrapped by a template media player with entity ID `eid` in configuration.yaml.
        out.append(GameConsole(sim, f"sensor.{obj}_session", device, "Session"))
    else:
        log.warning("No simulator for kind %r (%s); skipping", kind, eid)

    related = {
        "humidity": dict(name="Humidity", unit="%", device_class="humidity", mean=42, spread=8, step=0.4, decimals=0),
        "iaq": dict(name="Indoor air quality", unit="IAQ", mean=45, spread=20, step=2, icon="mdi:air-filter"),
        "co2": dict(name="CO2", unit="ppm", device_class="carbon_dioxide", mean=620, spread=180, step=12),
        "temperature": dict(name="Temperature", unit="°F", device_class="temperature", mean=69, spread=4, step=0.2, decimals=1),
    }
    for key, rel_eid in (device.get("related") or {}).items():
        if key not in related:
            log.warning("No simulator for related %r (%s); skipping", key, rel_eid)
            continue
        opts = dict(related[key])
        out.append(Sensor(sim, rel_eid, device, opts.pop("name"), **opts))
    return out


class Sim:
    def __init__(self, devices):
        self.entities = []
        for device in devices:
            self.entities.extend(build(self, device))
        self.handlers = {}
        for e in self.entities:
            self.handlers.update(e.commands())

        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="homedt-sim")
        self.client.will_set(AVAIL, "offline", retain=True)
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message

    def find(self, cls):
        return next((e for e in self.entities if isinstance(e, cls)), None)

    def publish(self, topic, payload, retain=True):
        self.client.publish(topic, payload, qos=0, retain=retain)

    def announce(self):
        with lock:
            for e in self.entities:
                topic, cfg = e.discovery()
                self.publish(topic, json.dumps(cfg))
            self.publish(AVAIL, "online")
            for e in self.entities:
                e.publish_state()
        log.info("Announced %d entities", len(self.entities))

    def on_connect(self, client, _userdata, _flags, reason_code, _props):
        log.info("Connected to broker (%s)", reason_code)
        client.subscribe([(t, 0) for t in self.handlers] + [(f"{DISCOVERY}/status", 0)])
        self.announce()

    def on_message(self, _client, _userdata, msg):
        if msg.topic == f"{DISCOVERY}/status":
            if msg.payload == b"online":
                threading.Timer(2, self.announce).start()  # HA restarted: resend discovery
            return
        handler = self.handlers.get(msg.topic)
        if not handler:
            return
        try:
            with lock:
                handler(msg.payload)
        except Exception:  # bad payloads must not kill the simulator
            log.exception("Command on %s failed: %r", msg.topic, msg.payload[:200])

    def run(self, host, port=1883):
        self.client.connect_async(host, port)
        self.client.loop_start()
        while True:
            now = time.monotonic()
            with lock:
                for e in self.entities:
                    e.tick(now)
            time.sleep(0.04)


def main():
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    path = os.environ.get("DEVICES_JSON", "/contracts/devices.json")
    with open(path) as f:
        devices = json.load(f)["devices"]
    log.info("Loaded %d devices from %s", len(devices), path)
    Sim(devices).run(os.environ.get("MQTT_HOST", "localhost"))


if __name__ == "__main__":
    main()
