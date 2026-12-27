#!/bin/bash
# Builds the WPE WebKit that a Linux game package carries (carry-wpe.mjs), in the image of the Dockerfile beside it:
# Ubuntu 24.04, the oldest system the player supports. The work folder needs 15 GB, a job 1.5 GB of memory.
#   docker build -t tn-wpe-build packages/runtime-native/scripts/wpe
#   docker run --rm -u $(id -u):$(id -g) -v <work folder>:/w -v "$PWD/packages/runtime-native/scripts/wpe":/recipe:ro tn-wpe-build /recipe/build.sh
set -eo pipefail
V=2.54.5
RELEASE=1
SHA=f9b8bad19d2873a5a433b2d69877319ad1d910cb10fce7d35e2ae8ac42f6f77c
cd /w
if [ ! -d wpewebkit-$V ]; then
  [ -f wpewebkit-$V.tar.xz ] || curl -fLo wpewebkit-$V.tar.xz https://wpewebkit.org/releases/wpewebkit-$V.tar.xz
  echo "$SHA  wpewebkit-$V.tar.xz" | sha256sum -c
  tar -xJf wpewebkit-$V.tar.xz
  patch -d wpewebkit-$V -p1 < /recipe/helper-path.patch
fi
off() { for o in "$@"; do printf -- '-D%s=OFF ' "$o"; done; }
[ -f b/build.ninja ] || cmake -S wpewebkit-$V -B b -G Ninja -DPORT=WPE -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX=/wpe -DLIB_INSTALL_DIR=/wpe/lib -DLIBEXEC_INSTALL_DIR=/wpe/libexec \
  -DCMAKE_C_FLAGS_RELEASE="-O2 -DNDEBUG -g0" -DCMAKE_CXX_FLAGS_RELEASE="-O2 -DNDEBUG -g0" \
  -DENABLE_WPE_PLATFORM=ON -DENABLE_WPE_PLATFORM_HEADLESS=ON -DENABLE_BUBBLEWRAP_SANDBOX=ON \
  $(off ENABLE_WPE_PLATFORM_DRM ENABLE_WPE_PLATFORM_WAYLAND ENABLE_WPE_LEGACY_API ENABLE_DOCUMENTATION ENABLE_INTROSPECTION \
    ENABLE_JOURNALD_LOG ENABLE_WEBDRIVER ENABLE_PDFJS ENABLE_SPELLCHECK ENABLE_SPEECH_SYNTHESIS ENABLE_GAMEPAD ENABLE_MINIBROWSER \
    USE_JPEGXL USE_AVIF USE_FLITE USE_LIBHYPHEN USE_LIBBACKTRACE USE_SYSPROF_CAPTURE)
ninja -C b -j"${J:-$(nproc)}"
rm -rf out pack
DESTDIR=/w/out ninja -C b install > install.log

mkdir -p pack/wpe/lib pack/wpe/libexec pack/wpe/licenses
cp -L out/wpe/lib/libWPEWebKit-2.0.so.1 pack/wpe/lib/
cp out/wpe/libexec/WPE*Process out/wpe/lib/wpe-webkit-2.0/injected-bundle/libWPEInjectedBundle.so pack/wpe/libexec/
# What each desktop has, and what the player's GTK or the graphics driver already holds in the process, stays the
# system's: a second copy of GLib or of the GL loader breaks both. The default GNOME and KDE of Ubuntu 24.04, Debian 13
# and Fedora have all of these. The rest has other names on other systems.
SYSTEM='^(ld-linux|lib(c|m|dl|rt|pthread|resolv|stdc\+\+|gcc_s|glib-2|gio-2|gobject-2|gmodule-2|gthread-2|gst(reamer|allocators|app|audio|base|fft|gl|pbutils|tag|video)-1|atk.*|atspi|epoxy|EGL|GL.*|gbm|drm|wayland-.*|X.*|xcb.*|xkbcommon|fontconfig|freetype|harfbuzz|cairo.*|dbus-1|systemd|udev|expat|z|mount|blkid|selinux|orc.*)[.-])'
# Only what a carried file itself needs: `ldd` would add what the system's GStreamer and GLib need.
while :; do
  count=$(ls pack/wpe/lib | wc -l)
  for name in $(readelf -d pack/wpe/lib/* pack/wpe/libexec/* | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p' | sort -u); do
    [[ $name =~ $SYSTEM && $name != libharfbuzz-icu.* ]] && continue # no desktop has that one
    [ -f "pack/wpe/lib/$name" ] && continue
    path=$(ldconfig -p | awk -v name="$name" '$1 == name && !path { path = $NF } END { print path }')
    cp -L "$path" "pack/wpe/lib/$name"
    # Debian's notice of the package that owns the file.
    owner=$(dpkg -S "$(readlink -f "$path")" 2>/dev/null || dpkg -S "${path#/usr}" 2>/dev/null || dpkg -S "$path")
    owner=${owner%%:*}
    cp -n "/usr/share/doc/$owner/copyright" "pack/wpe/licenses/$owner.txt"
    echo "$owner $(dpkg-query -W -f '${source:Package} ${source:Version}' "$owner")" >> pack/wpe/licenses/packages
  done
  [ "$(ls pack/wpe/lib | wc -l)" = "$count" ] && break
done
strip --strip-unneeded pack/wpe/lib/* pack/wpe/libexec/*
for file in pack/wpe/lib/*; do patchelf --set-rpath '$ORIGIN' "$file"; done
for file in pack/wpe/libexec/*; do patchelf --set-rpath '$ORIGIN/../lib' "$file"; done
find wpewebkit-$V/Source -maxdepth 6 \( -name 'LICENSE*' -o -name 'COPYING*' \) -type f | sort | while read -r file; do
  printf '\n===== %s =====\n' "${file#wpewebkit-$V/}"; cat "$file"
done > pack/wpe/licenses/webkit.txt
cp /usr/share/common-licenses/LGPL-2.1 /usr/share/common-licenses/LGPL-2 pack/wpe/licenses/
cp /recipe/helper-path.patch pack/wpe/licenses/
{
  echo "This folder holds WPE WebKit $V, which draws the game's menus and HUD."
  echo "WebKit is LGPL-2.1 and BSD. Its files are separate, so you can replace any of them with your own build."
  echo "Source: https://wpewebkit.org/releases/wpewebkit-$V.tar.xz (sha256 $SHA), changed by helper-path.patch in licenses/."
  echo "Build recipe: packages/runtime-native/scripts/wpe in https://github.com/ThreeNativeHQ/threenative-engine."
  echo "The other libraries come unchanged, but for their search path, from these Ubuntu 24.04 packages (package, source, version):"
  sort -u pack/wpe/licenses/packages
} > pack/wpe/NOTICE.txt
rm pack/wpe/licenses/packages
tar --sort=name --owner=0 --group=0 --mtime=@0 -C pack -cf - wpe | gzip -9n > threenative-wpe-webkit-$V-$RELEASE-linux-x64.tar.gz
du -sm pack/wpe; ls -l threenative-wpe-webkit-*.tar.gz; sha256sum threenative-wpe-webkit-*.tar.gz
