#!/bin/bash
# 실제 아이폰용 앱을 만들어요(아카이브). 맥에서만 돼요.
# 쓰는 곳: .github/workflows/ios-release.yml(올리기), ios.yml(만들어지는지만 확인)
#
#   APPLE_TEAM_ID=팀번호 bash app/scripts/archive.sh 저장할곳.xcarchive
#
# 여기서는 진짜 인증서 없이 만들고, 올릴 때 애플이 맡아 두는 인증서로 다시 서명해요.
set -euo pipefail
cd "$(dirname "$0")/../.."
out="$1"
log="$(mktemp)"

xcodebuild archive -project app/ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$out" -derivedDataPath "$(mktemp -d)" \
  CODE_SIGN_STYLE=Automatic CODE_SIGN_IDENTITY=- AD_HOC_CODE_SIGNING_ALLOWED=YES \
  DEVELOPMENT_TEAM="$APPLE_TEAM_ID" CURRENT_PROJECT_VERSION="${GITHUB_RUN_NUMBER:-1}" \
  COMPILER_INDEX_STORE_ENABLE=NO > "$log" 2>&1 \
  || { grep -nE "error:|FAILED" "$log" | head -40; tail -40 "$log"; exit 1; }

app="$out/Products/Applications/App.app"
case "$(codesign -d --entitlements - "$app" 2>/dev/null || true)" in
  *applesignin*) ;;
  *) echo "::error::Apple 로그인 권한이 앱에서 빠졌어요"; exit 1 ;;
esac
echo "버전 $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Info.plist") ($(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$app/Info.plist")), 크기 $(du -sh "$app" | cut -f1)"
echo "앱 번호 $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$app/Info.plist"), 애드몹 앱 ID $(/usr/libexec/PlistBuddy -c 'Print :GADApplicationIdentifier' "$app/Info.plist")"
