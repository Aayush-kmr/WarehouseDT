#!/bin/zsh
# Performance on a connected iPhone (unlocked, Developer Mode on). Builds the app (Release by default) with your
# team, runs HomeDTUITests/PerfTests on the phone (idle, orbit, sheet drag, party egg, in demo mode with -perf) and
# records Instruments alongside (Core Animation FPS, Hitches, Activity Monitor, Thermal State, Time Profiler).
# Writes shots/device/perf-<label>.log (per-phase summary) and perf-<label>.jsonl (the app's per-second samples).
#
#   DEVELOPMENT_TEAM=<team id> ./scripts/device-perf.sh [label] [Release|Debug]
#   DEVICE=<udid>   pick the phone (default: the first connected physical iPhone)
#   DERIVED=<dir>   build folder (default build/device); SKIP_BUILD=1 reuses what is there
#   NO_TRACE=1      the app's own samples only, no Instruments (the system-wide instruments cost the twin about
#                   half its frames, so frame rates are compared without them)
#   PROFILE=1       Time Profiler instead: Instruments launches the app (Release, demo, no party egg) and the test
#                   drives that process; the summary lists the heaviest main-thread symbols per phase
#   TWIN_JS=<file>  JavaScript run in the twin once the model shows (Debug builds); runs PerfTests/testTwinVariants,
#                   which reports per variant the script names in `window.__perf.variant`
# The team ID comes from the environment and is never written to the project.
set -euo pipefail
cd "${0:A:h}/.."
label=${1:-release}
config=${2:-Release}
DERIVED=${DERIVED:-build/device}
out=shots/device
mkdir -p "$out" build
log=build/perf-$label.xcodebuild.log
trace=build/perf-$label.trace

udid=${DEVICE:-$(xcrun devicectl list devices --json-output /dev/stdout 2>/dev/null | python3 -c '
import json,sys
raw=sys.stdin.read(); d=json.loads(raw[raw.index("{"):])
for dev in d["result"]["devices"]:
    hw=dev.get("hardwareProperties",{}); cp=dev.get("connectionProperties",{})
    if hw.get("platform")=="iOS" and hw.get("reality")=="physical" and cp.get("tunnelState")=="connected":
        print(hw["udid"]); break')}
[[ -n "$udid" ]] || { echo "no connected iPhone (plug it in, unlock it)"; exit 1; }

if [[ -z "${SKIP_BUILD:-}" ]]; then
  : ${DEVELOPMENT_TEAM:?set DEVELOPMENT_TEAM to your team ID}
  echo "building $config for the phone..."
  # ENABLE_TESTABILITY only because the scheme's unit test target uses @testable import.
  xcodebuild build-for-testing -project HomeDT.xcodeproj -scheme HomeDT -configuration "$config" -destination "id=$udid" \
    -derivedDataPath "$DERIVED" DEVELOPMENT_TEAM="$DEVELOPMENT_TEAM" ENABLE_TESTABILITY=YES \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration > build/perf-$label.build.log 2>&1 \
    || { grep -E "error:" build/perf-$label.build.log | head; exit 1; }
fi
xctestrun=$(ls "$DERIVED"/Build/Products/*.xctestrun | head -1)

rm -rf "$trace" build/perf-$label.tp.trace
if [[ -n "${PROFILE:-}" ]]; then
  # The test must not reinstall the app (that would end the profiled process): a copy of the run file without it.
  python3 - "$xctestrun" build/perf-attached.xctestrun <<'PY'
import plistlib, sys
d = plistlib.load(open(sys.argv[1], "rb"))
for k, v in d.items():
    if isinstance(v, dict) and v.get("IsUITestBundle"):
        v["DependentProductPaths"] = [p for p in v.get("DependentProductPaths", []) if not p.endswith("/HomeDT.app")]
plistlib.dump(d, open(sys.argv[2], "wb"))
PY
  cp build/perf-attached.xctestrun "$(dirname "$xctestrun")/perf-attached.xctestrun"
  xcrun xctrace record --device "$udid" --template 'Time Profiler' --time-limit 600s --output build/perf-$label.tp.trace --no-prompt \
    --launch -- com.aayushkumar.homedt -demo -perf > build/perf-$label.tp.log 2>&1 &
  tp=$!
  sleep 15
  echo "running PerfTests on the profiled app..."
  TEST_RUNNER_HOMEDT_PERF=1 TEST_RUNNER_HOMEDT_PERF_ATTACHED=1 xcodebuild test-without-building \
    -xctestrun "$(dirname "$xctestrun")/perf-attached.xctestrun" -destination "id=$udid" \
    -only-testing:HomeDTUITests/PerfTests/testDevicePhases > "$log" 2>&1 || true
  kill -INT $tp 2>/dev/null || true; wait $tp 2>/dev/null || true
  # The app's own frames need its dSYM (system frames come from Xcode's device support).
  dsym=$(ls -d "$DERIVED"/Build/Products/*-iphoneos/HomeDT.app.dSYM | head -1)
  xcrun xctrace symbolicate --input build/perf-$label.tp.trace --output build/perf-$label.tp.sym.trace --dsym "$dsym" > /dev/null 2>&1 \
    && { rm -rf build/perf-$label.tp.trace; mv build/perf-$label.tp.sym.trace build/perf-$label.tp.trace; }
  grep -E "Test Case .*(passed|failed)|error:" "$log" | sed 's/^/  /' || true
else
# System-wide: frame rate, hitches, every process's CPU and memory (the app, WebContent, the GPU process), thermal.
[[ -n "${NO_TRACE:-}" ]] || xcrun xctrace record --device "$udid" --template 'Activity Monitor' --instrument 'Core Animation FPS' --instrument 'Hitches' \
  --instrument 'Thermal State' --all-processes --time-limit 150s --output "$trace" --no-prompt \
  > build/perf-$label.xctrace.log 2>&1 &
xct=$!
[[ -n "${NO_TRACE:-}" ]] && xct=""

sleep 6
echo "running PerfTests on the phone..."
TEST_RUNNER_HOMEDT_PERF=1 TEST_RUNNER_HOMEDT_TWIN_JS="$( [[ -n "${TWIN_JS:-}" ]] && cat "$TWIN_JS" || true )" \
  xcodebuild test-without-building -xctestrun "$xctestrun" -destination "id=$udid" \
  -only-testing:HomeDTUITests/PerfTests/$( [[ -n "${TWIN_JS:-}" ]] && echo testTwinVariants || echo testDevicePhases ) > "$log" 2>&1 &
test_pid=$!
wait $test_pid || true
[[ -n "$xct" ]] && { kill -INT $xct 2>/dev/null || true; wait $xct 2>/dev/null || true; }
grep -E "Test Case .*(passed|failed)|error:" "$log" | sed 's/^/  /' || true
fi

xcrun devicectl device copy from --device "$udid" --domain-type appDataContainer --domain-identifier com.aayushkumar.homedt \
  --source Documents/perf.jsonl --destination "$out/perf-$label.jsonl" > /dev/null
for s in core-animation-fps-estimate activity-monitor-process-live hitches device-thermal-state-intervals; do
  xcrun xctrace export --input "$trace" --xpath "/trace-toc/run[@number=\"1\"]/data/table[@schema=\"$s\"]" > "build/perf-$label.$s.xml" 2>/dev/null || true
done
xcrun xctrace export --input "$trace" --toc > "build/perf-$label.toc.xml" 2>/dev/null || true
xcrun xctrace export --input build/perf-$label.tp.trace --xpath '/trace-toc/run[@number="1"]/data/table[@schema="time-profile"]' > "build/perf-$label.time-profile.xml" 2>/dev/null || true
xcrun xctrace export --input build/perf-$label.tp.trace --toc > "build/perf-$label.tp-toc.xml" 2>/dev/null || true

DSYM=$(ls -d "$DERIVED"/Build/Products/*-iphoneos/HomeDT.app.dSYM/Contents/Resources/DWARF/HomeDT 2>/dev/null | head -1) \
python3 - "$label" "$config" "$log" "$out/perf-$label.jsonl" build <<'PY' | tee "$out/perf-$label.log"
import json, os, re, subprocess, sys, statistics as st, xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import datetime
label, config, log, jsonl, bdir = sys.argv[1:6]
base = f"{bdir}/perf-{label}"

phases = [(m[1], float(m[2]), float(m[3])) for m in re.finditer(r"HOMEDT_PHASE (\S+) ([\d.]+) ([\d.]+)", open(log).read())]
samples = [json.loads(l) for l in open(jsonl) if l.strip()]
toc = re.search(r"<start-date>([^<]+)</start-date>", open(f"{base}.toc.xml").read())
t0 = datetime.fromisoformat(toc[1]).timestamp() if toc else 0  # no system-wide trace with PROFILE=1

def rows(schema):
    """Rows of an exported xctrace table as dicts of mnemonic -> (fmt, text), resolving id/ref."""
    try: root = ET.parse(f"{base}.{schema}.xml").getroot()
    except Exception: return []
    cols = [c.findtext("mnemonic") for c in root.iter("col")]
    ids, out = {}, []
    def val(e):
        if "ref" in e.attrib: return ids.get(e.attrib["ref"], (None, None))
        v = (e.attrib.get("fmt"), e.text)
        if "id" in e.attrib: ids[e.attrib["id"]] = v
        for c in e: val(c)
        return v
    for r in root.iter("row"):
        out.append(dict(zip(cols, [val(c) for c in r])))
    return out

def at(ns): return t0 + int(ns) / 1e9
fps_rows = [(at(r["interval"][1]), int(r["period"][1]) / 1e9, float(r["fps"][1] or 0), float((r.get("device-utilization") or (0, 0))[1] or 0)) for r in rows("core-animation-fps-estimate")]
am = defaultdict(list)
for r in rows("activity-monitor-process-live"):
    name = (r.get("process") or ("?", ""))[0] or "?"
    key = "app" if name.startswith(("HomeDT", "SmarterHomes")) else "webcontent" if "WebContent" in name else "gpu" if "WebKit.GPU" in name else None
    if key:
        mem = r.get("memory-physical-footprint") or (None, None)
        am[key].append((at(r["start"][1]), float((r.get("cpu-percent") or (0, 0))[1] or 0), int(mem[1] or 0) / 1048576))
hitch_rows = [(at(r["start"][1]), int(r["duration"][1]) / 1e6, (r.get("process") or ("", ""))[0] or "") for r in rows("hitches")]
thermal = [(at(r["start"][1]), at(r["end"][1]), r["thermal-state"][0]) for r in rows("device-thermal-state-intervals")]

def mean(xs): return round(st.mean(xs), 1) if xs else None
def mx(xs): return round(max(xs), 1) if xs else None

print(f"device-perf  {label}  {config}  {datetime.now().isoformat(timespec='seconds')}")
heads = ["phase", "display fps", "GPU %", "app fps", "app hitch/s", "twin fps", "twin drawn/s", "twin GPU ms", "twin worst ms",
         "anchors/s", "pin layouts/s", "charts/s", "app CPU%", "WebContent CPU%", "GPU proc CPU%", "app MB", "WebContent MB",
         "GPU proc MB", "thermal"]
# Frames the twin actually drew in each sample (render on demand: requestAnimationFrame keeps ticking while it rests).
THERMAL = ["Nominal", "Fair", "Serious", "Critical"]
prev = None
for s in samples:
    f = (s.get("twin") or {}).get("s", {}).get("frames")
    s["drawn"] = f - prev if f is not None and prev is not None and f >= prev else None
    prev = f
print("  " + " | ".join(heads))
summary = {}
for name, a, b in phases:
    a2 = a + 0.5  # skip the ramp into the phase
    win = [s for s in samples if a2 <= s["t"] - 0.5 <= b]
    f = [r for r in fps_rows if a2 <= r[0] + r[1] / 2 <= b]
    def proc(k, i): return [x[i] for x in am[k] if a2 <= x[0] <= b]
    tw = [s.get("twin", {}) for s in win]
    th = [t[2] for t in thermal if t[0] <= (a + b) / 2 <= t[1]]
    row = dict(
        display=mean([r[2] for r in f]), gpu=mean([r[3] for r in f]),
        app=mean([s["fps"] for s in win]), hitch=mean([s["hitches"] for s in win]),
        twin=mean([t.get("n", 0) for t in tw]), drawn=mean([s["drawn"] for s in win if s.get("drawn") is not None]),
        gpums=mean([t["s"]["gpuMs"] for t in tw if t.get("s", {}).get("gpuMs")]), worst=mx([t.get("worst", 0) for t in tw]),
        anchors=mean([s["counts"].get("anchors", 0) for s in win]), pins=mean([s["counts"].get("pins.layout", 0) for s in win]),
        charts=mean([s["counts"].get("sparkline.chart", 0) for s in win]),
        cpu=mean(proc("app", 1)), wcpu=mean(proc("webcontent", 1)), gcpu=mean(proc("gpu", 1)),
        mem=mx([s["memMB"] for s in win] or proc("app", 2)), wmem=mx(proc("webcontent", 2)), gmem=mx(proc("gpu", 2)),
        thermal=th[0] if th else (THERMAL[max(x["thermal"] for x in win)] if win else "?"))
    summary[name] = row
    print("  " + " | ".join(str(v) for v in [name, *row.values()]))
stats = [s["twin"]["s"] for s in samples if s.get("twin", {}).get("s")]
if stats:
    last = stats[-1]
    print(f"  twin renderer: tier {last.get('tier')}, dpr {last.get('dpr')}, reflections {last.get('reflections')}, draw calls {last.get('calls')} "
          f"(reflection {last.get('reflectionCalls')}), triangles {last.get('triangles')}, textures {last.get('textures')}, "
          f"programs {last.get('programs')}, frame ms {last.get('frameMs')}")
    print(f"  twin pixel ratio over the run: {sorted({s.get('dpr') for s in stats})}; reflections: {sorted({str(s.get('reflections')) for s in stats})}")
exp = [s["experiment"] for s in samples if "experiment" in s]
if exp: print(f"  twin experiment: {exp[0]}")
app_hitches = [h for h in hitch_rows if h[2].startswith("HomeDT")]
print(f"  Instruments hitches in HomeDT: {len(app_hitches)}, longest {mx([h[1] for h in app_hitches])} ms")
avail = [s["availMB"] for s in samples]
print(f"  app memory max {mx([s['memMB'] for s in samples])} MB; least headroom before the jetsam limit {round(min(avail)) if avail else None} MB")

# Time Profiler (PROFILE=1): how busy the main thread is per phase, and the app's own functions found anywhere in
# its stacks (inclusive), resolved with atos against the build's dSYM.
try:
    tpm = re.search(r"<start-date>([^<]+)</start-date>", open(f"{base}.tp-toc.xml").read())
    if not tpm: raise LookupError("none in this run (PROFILE=1 records it)")
    tp0 = datetime.fromisoformat(tpm[1]).timestamp()
    ids, incl, tot, addrs, load = {}, defaultdict(Counter), Counter(), set(), None
    def r(x): return ids.get(x.attrib["ref"], x) if x is not None and "ref" in x.attrib else x
    for ev, e in ET.iterparse(f"{base}.time-profile.xml", events=("end",)):
        if "id" in e.attrib: ids[e.attrib["id"]] = e
        if e.tag != "row": continue
        th = r(e.find("thread")); t = r(e.find("sample-time"))
        if th is None or t is None or not th.attrib.get("fmt", "").startswith("Main Thread"): continue
        ts = tp0 + int(t.text) / 1e9
        ph = next((n for n, a, b in phases if a <= ts <= b), None)
        bt = r(e.find("tagged-backtrace"))
        if ph is None or bt is None: continue
        tot[ph] += 1
        seen = set()
        for f in bt.iter("frame"):
            f = r(f); b_ = r(f.find("binary")) if f is not None else None
            if b_ is not None and b_.attrib.get("name") in ("HomeDT", "SmarterHomes"):
                load = b_.attrib.get("load-addr"); seen.add(f.attrib["addr"])
        for a in seen: incl[ph][a] += 1
        addrs |= seen
    dsym = os.environ.get("DSYM", "")
    names = {}
    if addrs and load and dsym:
        al = sorted(addrs)
        res = subprocess.run(["atos", "-o", dsym, "-arch", "arm64", "-l", load] + al, capture_output=True, text=True).stdout.splitlines()
        names = {a: re.sub(r" \(in [^)]*\).*", "", n) for a, n in zip(al, res)}
    for n, a, b in phases:
        if not tot[n]: continue
        agg = Counter()
        for ad, c in incl[n].items(): agg[names.get(ad, ad)] += c
        top = [(k, v) for k, v in agg.most_common(40) if not re.search(r"^main$|HomeDTApp|^0x|deduplicated", k)][:6]
        print(f"  main thread, {n}: busy {tot[n] / max(b - a, 0.1) / 10:.0f}% ({tot[n]} samples at 1 kHz); app functions in the stacks: "
              + "; ".join(f"{k[:70]} {v * 100 / tot[n]:.1f}%" for k, v in top))
except Exception as ex:
    print(f"  time profile: {ex}")
# Twin experiments: one row per variant, at rest (cycle 0) and orbiting (cycle 1). The first 2 s of each 8 s slot
# are dropped (resize, shader recompiles).
variants = [s for s in samples if s.get("twin", {}).get("v")]
if variants:
    print("  twin variants: phase | variant | twin fps | twin frame ms | GPU % | GPU proc CPU% | WebContent CPU% | draw calls | canvas dpr")
    order = []
    for s in variants:
        k = (s["twin"]["c"], s["twin"]["v"])
        if k not in order: order.append(k)
    for c, v in order:
        group = [s for s in variants if (s["twin"]["c"], s["twin"]["v"]) == (c, v)]
        group = group[2:]  # settle
        if not group: continue
        a, b = group[0]["t"] - 1, group[-1]["t"]
        f = [r[3] for r in fps_rows if a <= r[0] + r[1] / 2 <= b]
        def proc(k, i): return [x[i] for x in am[k] if a <= x[0] <= b]
        st_ = [g["twin"].get("s", {}) for g in group]
        summary[f"{['rest', 'orbit'][min(c, 1)]}:{v}"] = row = dict(
            fps=mean([g["twin"]["n"] for g in group]), frameMs=mean([x.get("frameMs", 0) for x in st_]), gpu=mean(f),
            gcpu=mean(proc("gpu", 1)), wcpu=mean(proc("webcontent", 1)), calls=mx([x.get("calls", 0) for x in st_]),
            dpr=st_[-1].get("dpr"))
        print("  " + " | ".join(str(x) for x in [["rest", "orbit"][min(c, 1)], v, *row.values()]))
json.dump(summary, open(f"{base}.summary.json", "w"), indent=1)
PY
