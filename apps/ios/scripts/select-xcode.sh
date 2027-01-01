#!/usr/bin/env bash
# Selects the newest release (or release candidate) Xcode 27.1+ on a CI
# runner image, never a beta or an older one. Used by .github/workflows/ios.yml
# and ios-screenshots.yml.
#
# Built with the iOS 27.1 SDK so the app fills iPhone Duo's screens and gets
# its side-mounted bars (docs/IOS-DUO-PLAN.md). The app still runs on iOS 26.
set -euo pipefail

# Every Xcode on the image with its version; a release beats a release
# candidate, betas are never used.
XCODE=$(for app in /Applications/Xcode*.app; do
    v=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$app/Contents/Info.plist" 2>/dev/null) || continue
    echo "$v $app"
  done | tee /dev/stderr | python3 -c 'import sys
found=[]
for line in sys.stdin:
    v,p=line.split(" ",1); p=p.strip()
    if "beta" in p.lower(): continue
    n=tuple(int(x) for x in (v.split(".")+["0","0"])[:3])
    if n >= (27,1,0): found.append(("candidate" not in p.lower(), n, p))
print(max(found)[2] if found else "")')
if [ -z "$XCODE" ]; then echo "::error::No Xcode 27.1 or newer on this runner image"; exit 1; fi
case "$XCODE" in *[Cc]andidate*) echo "::warning::Using a release candidate: $XCODE" ;; esac
echo "Using $XCODE"
sudo xcode-select -s "$XCODE/Contents/Developer"
xcodebuild -version
