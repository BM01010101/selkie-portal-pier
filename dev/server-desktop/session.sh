#!/bin/sh
# The desktop session Selkies streams in the preview: the same XFCE session the owner's desktop
# server starts for each machine (scripts/entrypoint.sh there), themed as DESKTOP_FLAVOUR.
#
# The desktop is never a root session: anyone who reaches it can type into a terminal on the
# workspace. The bridge starts it as an unprivileged account; started as root, it refuses.
here=$(dirname "$0")

if [ "$(id -u)" -eq 0 ]; then
    echo "refusing to start the desktop as root: run it as an unprivileged user" >&2
    exit 1
fi

# The preview bridge reads these to open programs inside this session.
env | grep -E '^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER)=' > "$SESSION_ENV_FILE"

xfce4-session &
sleep 5
sh "$here/desktop-theme.sh" "${DESKTOP_FLAVOUR:-mint}"
wait
