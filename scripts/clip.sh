#!/bin/sh
# Usage: scripts/clip.sh JOB_ID out.mp4   Waits for a generation job and downloads it.
D=$(dirname "$0")
for i in $(seq 1 60); do
  J=$("$D/api.sh" GET "/sign/generations/$1")
  S=$(printf '%s' "$J" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("status"))')
  case "$S" in completed) break;; failed|canceled) printf '%s\n' "$J"; exit 1;; esac
  sleep 4
done
printf '%s' "$J" | python3 -c '
import json,sys
j=json.load(sys.stdin); print(j["id"],j["status"],"queued->done %ss"%((j.get("completed_at") or 0)-(j.get("created_at") or 0)),"usage",j.get("usage"),"segments",[(s["start"],s["end"],s["text"]) for s in j.get("segments",[])],{k:v for k,v in j["output"].items() if k!="url"}, file=sys.stderr); print(j["output"]["url"])' > "$2.url"
curl -sS -m 120 -o "$2" "$(cat "$2.url")"; rm -f "$2.url"; ffprobe -v error -show_entries stream=width,height,r_frame_rate,duration,codec_name -of csv=p=0 "$2"
