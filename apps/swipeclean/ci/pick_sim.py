# Lee `xcrun simctl list devices available -j` por stdin e imprime el UDID del iPhone con el iOS más nuevo.
import json, re, sys
best = None
for rt, devs in json.load(sys.stdin)["devices"].items():
    m = re.search(r"iOS-(\d+)-(\d+)", rt)
    if not m:
        continue
    v = (int(m[1]), int(m[2]))
    for d in devs:
        if d["name"].startswith("iPhone") and (best is None or v > best[0]):
            best = (v, d["udid"], d["name"])
assert best, "no iPhone simulator available"
print(best, file=sys.stderr)
print(best[1])
