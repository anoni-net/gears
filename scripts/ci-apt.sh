#!/usr/bin/env bash
# CI 用：安裝瀏覽器測試需要的系統套件（Playwright 列的瀏覽器相依套件，加上 ffmpeg），.deb 存在
# $APT_DIR，由 workflow 的 actions/cache 保存。用法：scripts/ci-apt.sh <chromium|firefox|webkit>
#
# GitHub 機器的 Ubuntu 鏡像站時好時壞，慢的時候每秒只有約 120 KB，WebKit 的約 150 MB 要 21 分鐘，
# 整台機器被 30 分鐘的上限中止（2026-12-03 起四次有三次）。這裡做兩件事：
# - 快取完全命中（APT_HIT=true）時，直接安裝快取裡的 .deb，不執行 apt-get update，不連鏡像站。
#   快取的 key 帶著 runner 映像的版本，存下的 .deb 正好是那個映像缺的套件。裝不起來就改走下面的連線
# - 連線時只替下載計時（update 加 --download-only），超過 APT_TIMEOUTS 的秒數就中止重試，下載到一半
#   的檔案下一次接著下載。解開與設定不計時，中止時不會打斷 dpkg。重試只在新的連線比較快時有幫助，
#   鏡像站一直很慢時，最多在三次的秒數加總之後失敗，不必等到整台機器的上限
set -euo pipefail

browser=${1:?browser}
dir=${APT_DIR:-$HOME/apt-archives}
timeouts=(${APT_TIMEOUTS:-360 360 360})
apt=(apt-get -y --no-install-recommends -o "Dir::Cache::Archives=$dir" -o APT::Sandbox::User=root
  -o Acquire::Retries=3 -o DPkg::Lock::Timeout=120)

# Playwright 要裝哪些套件：用假的 sudo 攔下 install-deps 準備執行的指令，不必解析它的內部清單
shim=$(mktemp -d)
printf '#!/bin/sh\nprintf "%%s\\n" "$@" > "%s/args"\n' "$shim" > "$shim/sudo"
chmod +x "$shim/sudo"
PATH="$shim:$PATH" npx playwright install-deps "$browser" > /dev/null
pkgs=$(tail -n 1 "$shim/args" | sed -n 's/.*apt-get install -y --no-install-recommends //p')
[ -n "$pkgs" ] || { echo "拿不到 Playwright 的套件清單"; cat "$shim/args"; exit 1; }
pkgs="$pkgs ffmpeg"
echo "套件：$(wc -w <<< "$pkgs") 個"

mkdir -p "$dir/partial"
shopt -s nullglob

installed=false
debs=("$dir"/*.deb)
if [ "${APT_HIT:-}" = true ] && [ ${#debs[@]} -gt 0 ]; then
  echo "從快取安裝 ${#debs[@]} 個 .deb，不連鏡像站"
  if sudo "${apt[@]}" --no-download install "${debs[@]}"; then
    installed=true
  else
    echo "快取裡的 .deb 裝不起來，改成連線安裝"
  fi
fi

if [ "$installed" = false ]; then
  downloaded=false
  for t in "${timeouts[@]}"; do
    echo "下載（上限 ${t} 秒）"
    # update 與下載共用一個期限。timeout 用 root 執行，中止時連同 apt-get 與它的下載程序一起結束，
    # 不會留著佔住鎖
    if sudo timeout --kill-after=15 "$t" sh -c '"$@" update && "$@" --download-only install '"$pkgs" \
      sh "${apt[@]}"; then
      downloaded=true
      break
    fi
    echo "下載沒有完成，重試"
  done
  [ "$downloaded" = true ] || { echo "重試 ${#timeouts[@]} 次都沒有下載完"; exit 1; }
  sudo "${apt[@]}" --no-download install $pkgs
fi

# 只留跟這次裝上的版本相同的 .deb：從前綴命中的舊快取帶進來、已經被新版取代的拿掉，
# 下次完全命中時同一個套件才不會有兩個版本
for f in "$dir"/*.deb; do
  p=$(dpkg-deb -f "$f" Package); v=$(dpkg-deb -f "$f" Version); a=$(dpkg-deb -f "$f" Architecture)
  [ "$(dpkg-query -W -f='${Version}' "$p:$a" 2>/dev/null || true)" = "$v" ] || rm -f "$f"
done
sudo rm -rf "$dir/partial" "$dir/lock"
sudo chown -R "$(id -u):$(id -g)" "$dir"
debs=("$dir"/*.deb)
echo "快取裡有 ${#debs[@]} 個 .deb（$(du -sh "$dir" | cut -f1)）"
[ -n "${GITHUB_OUTPUT:-}" ] && echo "debs=${#debs[@]}" >> "$GITHUB_OUTPUT"
exit 0
