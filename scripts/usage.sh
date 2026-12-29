#!/bin/sh
# Credits used in the last 30 days, per usage line.
D=$(dirname "$0")
"$D/api.sh" GET "/usage?start_time=$(( $(date +%s) - 2591000 ))&group_by=modality&group_by=model" | python3 -c '
import json,sys
d=json.load(sys.stdin); t=0
for r in d.get("data",[]):
    t+=r.get("credits") or 0
    print(r.get("line"), r.get("model"), "input_s=%s requests=%s credits=%s"%(r.get("input_seconds"),r.get("requests"),r.get("credits")))
print("TOTAL credits: %.3f"%t); print("input seconds quota:", d.get("quota",{}).get("input_seconds"))
if "error" in d: print(d["error"])'
