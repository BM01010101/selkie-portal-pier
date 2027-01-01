#!/bin/sh
# The desktop session Selkies streams in the preview: the same XFCE session the owner's desktop
# server starts for each machine (scripts/entrypoint.sh there), themed as DESKTOP_FLAVOUR.
#
# The desktop is never a root session: anyone who reaches it can type into a terminal on the
# workspace. The bridge starts it as an unprivileged account; started as root, it refuses.
here=$(dirname "$0")
flavour="${DESKTOP_FLAVOUR:-tiny11}"

if [ "$(id -u)" -eq 0 ]; then
    echo "refusing to start the desktop as root: run it as an unprivileged user" >&2
    exit 1
fi

# The apps on the desktop (Firefox, GeForce NOW) are launcher files next to this script. They go
# into the session's own menu and icon theme, so the Start menu can start them.
if [ -d "$here/apps" ]; then
    icons="$HOME/.local/share/icons/hicolor/128x128/apps"
    mkdir -p "$HOME/.local/share/applications" "$icons"
    cp "$here/apps"/*.desktop "$HOME/.local/share/applications/"
    cp "$here/apps"/*.png "$icons/" 2>/dev/null || true
    # The user's own icon theme needs hicolor's index.theme before GTK looks inside it.
    if [ -f /usr/share/icons/hicolor/index.theme ]; then
        cp /usr/share/icons/hicolor/index.theme "$HOME/.local/share/icons/hicolor/" 2>/dev/null || true
    fi
fi

# A flavour may bring its own panel layout (panel-tiny11.xml: the taskbar along the bottom). The
# panel reads it when it starts, so it is installed before the session, and each taskbar launcher
# gets its own copy of the app's .desktop file.
if [ -f "$here/panel-$flavour.xml" ]; then
    conf="$HOME/.config/xfce4/xfconf/xfce-perchannel-xml"
    mkdir -p "$conf"
    cp "$here/panel-$flavour.xml" "$conf/xfce4-panel.xml"
    id=17
    for app in firefox.desktop geforcenow.desktop thunar.desktop xfce4-terminal.desktop discord.desktop; do
        dir="$HOME/.config/xfce4/panel/launcher-$id"
        id=$((id + 1))
        mkdir -p "$dir"
        src=""
        for base in "$HOME/.local/share/applications" /usr/share/applications; do
            if [ -f "$base/$app" ]; then
                src="$base/$app"
                break
            fi
        done
        if [ -n "$src" ]; then
            cp "$src" "$dir/$app"
        fi
    done
fi

# The preview bridge reads these to open programs inside this session.
env | grep -E '^(DISPLAY|XAUTHORITY|XDG_RUNTIME_DIR|DBUS_SESSION_BUS_ADDRESS|PULSE_SERVER)=' > "$SESSION_ENV_FILE"

# Selkies mixes the forwarded microphone through two silent sinks, so every input an app lists is
# named after them ("Monitor of Null Output") and a call cannot tell the microphone apart. Publish
# the forwarded microphone under its own name and make it the default input. Selkies starts
# forwarding only once a browser connects, so this keeps checking while the session runs; a sound
# server restarted with it takes the source along, and it is added again.
(
    while :; do
        sources=$(pactl list short sources 2>/dev/null | awk '{ print $2 }')
        if echo "$sources" | grep -qx input.monitor; then
            if ! echo "$sources" | grep -qx Microphone; then
                pactl load-module module-virtual-source source_name=Microphone master=input.monitor \
                    source_properties=device.description=Microphone >/dev/null 2>&1
            fi
            pactl set-default-source Microphone 2>/dev/null
        fi
        sleep 5
    done
) &

xfce4-session &
sleep 5
sh "$here/desktop-theme.sh" "$flavour"
wait
