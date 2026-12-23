#!/bin/bash
# 만들어 둔 앱(archive.sh의 .xcarchive)을 서명해서 App Store Connect에 올려요. 맥에서만 돼요.
# 쓰는 곳: .github/workflows/ios-release.yml
#
#   APPLE_TEAM_ID=… ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_P8=… bash app/scripts/upload.sh 앱.xcarchive
#
# 서명은 애플이 맡아 두는 인증서(클라우드 서명)로 해요. 그래서 API 키가 관리자(Admin) 권한이어야 해요.
# 실패하면 왜 안 됐는지와 고칠 곳을 깃허브 실행 화면의 Annotations 칸에 적어요.
# 저장소가 공개라 실행 기록을 누구나 봐요. 애플이 보낸 글에 섞일 수 있는 사람 이름과 메일은 가려요.
set -euo pipefail
archive="$1"
trim() { printf %s "$1" | tr -d '[:space:]'; }
team="$(trim "$APPLE_TEAM_ID")"

tmp="$(mktemp -d)"            # 키 파일은 여기에 잠깐만 두고, 끝나면 폴더째 지워요
trap 'rm -rf "$tmp"' EXIT
umask 077
node "$(dirname "$0")/asc-key.mjs" > "$tmp/AuthKey.p8"
cat > "$tmp/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>$team</string>
  <key>uploadSymbols</key><true/>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
PLIST

clean() {
  sed -E -e 's/(Distribution|Development|Developer): [^"()]+ \(/\1: (이름 가림) (/g' \
    -e 's/Account Holder, [^,]+,/Account Holder, (이름 가림),/g' \
    -e 's/[[:alnum:]._%+-]+@[[:alnum:].-]+/(메일 가림)/g'
}
has() { grep -qiE "$1" "$tmp/log"; }

if xcodebuild -exportArchive -archivePath "$archive" -exportPath "$tmp/out" -exportOptionsPlist "$tmp/export.plist" \
  -allowProvisioningUpdates -authenticationKeyPath "$tmp/AuthKey.p8" \
  -authenticationKeyID "$(trim "$ASC_KEY_ID")" -authenticationKeyIssuerID "$(trim "$ASC_ISSUER_ID")" > "$tmp/log" 2>&1; then
  tail -5 "$tmp/log" | clean
  exit 0
fi

if has 'status code: 401|NOT_AUTHORIZED|credentials are missing or invalid|Failed to log in'; then
  why='애플이 키를 받아 주지 않았어요. ASC_KEY_ID, ASC_ISSUER_ID, ASC_KEY_P8이 같은 키의 값인지 봐요'
elif has 'License Agreement|PLA Update|AGREEMENTS_MISSING'; then
  why='애플의 새 약관에 동의해야 해요. developer.apple.com/account 에 로그인해 위쪽 안내에서 동의한 뒤 다시 눌러요'
elif has 'cloud signing permission|cloud-managed distribution|FORBIDDEN|status code: 403'; then
  why='API 키 권한이 모자라요. 권한이 관리자(Admin)인 팀 키를 새로 만들어 ASC_ 값 세 개를 바꿔요'
elif has 'No suitable application record'; then
  why='App Store Connect에 앱이 아직 없어요. App Store Connect > 앱 > + > 신규 앱에서 먼저 만들어요'
elif has 'Redundant Binary|bundle version must be higher|already been used'; then
  why='같은 번호의 앱이 이미 올라가 있어요. Re-run 말고 Run workflow를 새로 눌러요'
elif has 'App Store Connect access for|No Account for Team'; then
  why='APPLE_TEAM_ID가 이 키를 만든 계정의 팀 ID인지 봐요'
else
  why='애플이 보낸 이유가 아래에 있어요'
fi
echo "::error title=올리지 못했어요::$why"
{ grep -E 'error:|ITMS-' "$tmp/log" || tail -3 "$tmp/log"; } | clean | awk '!seen[$0]++' | sed -e 's/%/%25/g' -e 's/^/::error::/' | head -6
tail -60 "$tmp/log" | clean
exit 1
