#!/bin/sh

LOG="${HOME}/Library/Logs/ExpenseLedger/schedule.log"
exec >>"$LOG" 2>&1 || exit 78

timestamp() {
  /bin/date -u '+%Y-%m-%dT%H:%M:%SZ'
}

printf '[%s] launchd dispatched scheduled job (pid=%s)\n' "$(timestamp)" "$$"
"$@"
status=$?
printf '[%s] scheduled process exited with code %s\n' "$(timestamp)" "$status"
exit "$status"
