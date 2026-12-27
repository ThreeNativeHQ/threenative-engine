FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
  ca-certificates curl patch xz-utils cmake ninja-build g++-14 gcc-14 python3 perl ruby ruby-dev gperf unifdef pkg-config gettext patchelf file \
  libglib2.0-dev libsoup-3.0-dev libicu-dev libharfbuzz-dev libfreetype-dev libfontconfig-dev libepoxy-dev libegl-dev libgles-dev libgbm-dev libdrm-dev \
  libgstreamer1.0-dev libgstreamer-plugins-base1.0-dev libgstreamer-plugins-bad1.0-dev libsqlite3-dev libxml2-dev libxslt1-dev libpng-dev libjpeg-turbo8-dev libwebp-dev \
  libgcrypt20-dev libtasn1-6-dev libxkbcommon-dev libwayland-dev wayland-protocols libseccomp-dev libsystemd-dev liblcms2-dev libwoff-dev libhyphen-dev libatk1.0-dev libatk-bridge2.0-dev \
  libinput-dev libudev-dev zlib1g-dev bubblewrap xdg-dbus-proxy libssl-dev libexpat1-dev
RUN ln -sf gcc-14 /usr/bin/gcc && ln -sf g++-14 /usr/bin/g++ && ln -sf gcc-14 /usr/bin/cc && ln -sf g++-14 /usr/bin/c++
