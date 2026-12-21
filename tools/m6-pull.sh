#!/bin/sh
# m6 上拉 anoni.net/gears 的 build 分支，由 ubuntu 的 crontab 每 5 分鐘執行一次：
#
#   */5 * * * * /home/ubuntu/gears-pull.sh
#
# 本檔是那支腳本的原始檔，改了之後要複製到 m6 的 /home/ubuntu/gears-pull.sh。
#
# build 分支由 .github/workflows/deploy.yml 推上來：site/ 是網站，onion/ 是 onion 版，server/ 是轉送服務，deploy/ 是
# 這裡要用的模型清單（models.txt）與 nginx 標頭（nginx-headers.conf、nginx-headers-onion.conf）。新的版本上線之前先做兩件事，
# 新頁面用得到的模型與標頭要先就位：
#
# 1. 模型：Whisper small、base 與 CAM++ 的單一檔案超過 GitHub 的 100 MB，不進 build 分支，
#    照清單下載到 $BASE/models/，比對 SHA-256 之後才放進去。路徑帶著模型的版本，
#    已經在的檔案不再下載
# 2. nginx 標頭：CSP 會跟著大模型的 commit 變，clearnet 與 onion 各一份。內容不同時換上、
#    nginx -t 通過才 reload，沒通過就退回原本那一份
#
# 只接受 fast-forward。build 分支的歷史被改寫時停下來寫進 log，不強制覆蓋，等人處理。
# 有更新或失敗時才寫 log。上一輪還沒跑完時這一輪直接略過（第一次下載模型要幾分鐘）。
set -eu

BASE=/srv/anoni-net-gears
REPO=$BASE/build
LOG=/home/ubuntu/gears-pull.log
SNIPPET=/etc/nginx/snippets/gears-headers.conf
ONION_SNIPPET=/etc/nginx/snippets/gears-onion-headers.conf
# 解析用的 Worker 的標頭（vite.config.ts 的 WORKER_CSP），tools/nginx-gears.conf 的 parse.worker 那兩個 location 引用
WORKER_SNIPPET=/etc/nginx/snippets/gears-worker-headers.conf
ONION_WORKER_SNIPPET=/etc/nginx/snippets/gears-onion-worker-headers.conf

log() { echo "$(date -Iseconds) $*" >>"$LOG"; }

exec 9>/tmp/gears-pull.lock
flock -n 9 || exit 0

git -C "$REPO" fetch -q origin build 2>>"$LOG"
before=$(git -C "$REPO" rev-parse HEAD)
target=$(git -C "$REPO" rev-parse FETCH_HEAD)

# 1. 模型
failed=0
git -C "$REPO" show "$target:deploy/models.txt" | while read -r url hash path; do
    [ -n "$url" ] || continue
    # 清單來自 build 分支，不直接相信：只從 HTTPS 下載，只寫進 $BASE/models/ 底下
    case "$url" in
        https://*) ;;
        *) log "模型清單的網址不是 HTTPS：$url"; exit 1 ;;
    esac
    case "/$path/" in
        */../* | */./* | *//*) log "模型清單的路徑不合格：$path"; exit 1 ;;
        /models/*) ;;
        *) log "模型清單的路徑不在 models/ 底下：$path"; exit 1 ;;
    esac
    dest="$BASE/$path"
    [ -f "$dest" ] && continue
    mkdir -p "$(dirname "$dest")"
    tmp="$dest.part"
    if curl -fsSL --retry 3 -o "$tmp" "$url" 2>>"$LOG" && [ "$(sha256sum "$tmp" | cut -d' ' -f1)" = "$hash" ]; then
        mv "$tmp" "$dest"
        log "下載 $path"
    else
        rm -f "$tmp"
        log "下載失敗或 SHA-256 不符：$path"
        exit 1
    fi
done || failed=1
if [ "$failed" = 1 ]; then
    log "模型沒有到齊，停在 $before，下一輪再試"
    exit 1
fi

# 2. nginx 標頭：clearnet 與 onion 各一份。內容不同的才換上，全部換好之後 nginx -t 通過才 reload，
#    沒通過就全部退回原本那一份
HEADER_LINE='^(#.*|add_header [A-Za-z-]+ ("[^"\\$]*"|\$gears_(onion_)?cache_control) always;)?$'
changed=""
backup=$(mktemp -d)
for pair in "nginx-headers.conf:$SNIPPET" "nginx-headers-onion.conf:$ONION_SNIPPET" "nginx-worker-headers.conf:$WORKER_SNIPPET" "nginx-worker-headers-onion.conf:$ONION_WORKER_SNIPPET"; do
    file=${pair%%:*}
    dest=${pair#*:}
    new=$(mktemp)
    # build 分支還沒有這一份（onion 版、Worker 的標頭）時略過
    if git -C "$REPO" show "$target:deploy/$file" >"$new" 2>/dev/null && ! cmp -s "$new" "$dest"; then
        # 這份檔案會用 sudo 裝進 nginx 的設定，內容來自 build 分支，不直接相信：
        # 只接受註解與 add_header，值是一段雙引號字串或快取的對照變數，其他指令一律不裝
        if grep -qvE "$HEADER_LINE" "$new"; then
            log "nginx 標頭有 add_header 以外的內容，不換上，停在 $before：$file"
            rm -f "$new"
            rm -rf "$backup"
            exit 1
        fi
        [ -f "$dest" ] && cp "$dest" "$backup/$(basename "$dest")"
        sudo install -m 644 "$new" "$dest"
        changed="$changed $dest"
    fi
    rm -f "$new"
done
if [ -n "$changed" ]; then
    # nginx -t 平常就會印出既有的 ssl_stapling 警告，只在失敗時寫進 log
    if check=$(sudo nginx -t -q 2>&1); then
        sudo systemctl reload nginx
        log "換上新的 nginx 標頭：$changed"
    else
        for dest in $changed; do
            if [ -f "$backup/$(basename "$dest")" ]; then sudo install -m 644 "$backup/$(basename "$dest")" "$dest"; else sudo rm -f "$dest"; fi
        done
        echo "$check" >>"$LOG"
        log "新的 nginx 標頭沒有通過 nginx -t，退回原本的，停在 $before"
        rm -rf "$backup"
        exit 1
    fi
fi
rm -rf "$backup"

# 3. 網站
if ! git -C "$REPO" merge --ff-only -q "$target" 2>>"$LOG"; then
    log "無法 fast-forward，停在 $before，需要人工處理"
    exit 1
fi
if [ "$before" != "$target" ]; then
    log "$before -> $target $(git -C "$REPO" log -1 --format=%s)"
fi

# 4. 轉送服務：server/ 有變才重建容器（tools/relay-compose.yml）。m6 還沒設定容器時略過
RELAY_COMPOSE=$BASE/relay-compose.yml
if [ "$before" != "$target" ] && [ -f "$RELAY_COMPOSE" ] && ! git -C "$REPO" diff --quiet "$before" "$target" -- server/; then
    if docker compose -f "$RELAY_COMPOSE" up -d --force-recreate relay >>"$LOG" 2>&1; then
        log "重建轉送服務的容器"
    else
        log "轉送服務的容器重建失敗"
    fi
fi
