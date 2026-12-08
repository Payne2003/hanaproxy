#!/usr/bin/env bash
set -euo pipefail

echo "[secret-scan] Checking repository for forbidden keys, secrets, and real proxy TXT files..."

# 1. Verify no forbidden third-party provider env keys exist in source/config
if grep -rnE "PROXY6_API_KEY|PAYOS_API_KEY" --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git --exclude="secret-scan.sh" --exclude="README.md" --exclude="*.md" . ; then
  echo "[secret-scan] FAIL: Forbidden third-party API key reference found!"
  exit 1
fi

# 2. Check for potential hardcoded private keys or live Google client secrets
if grep -rnE "BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|GOCSPX-[A-Za-z0-9_-]{10,}|AIza[0-9A-Za-z_-]{35}" --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=.git --exclude="secret-scan.sh" . ; then
  echo "[secret-scan] FAIL: Hardcoded secret material detected!"
  exit 1
fi

# 3. Verify no .env (non-example) or proxy TXT dumps are tracked by git
if git ls-files | grep -E "(^\.env$|proxy.*\.txt$|\.pem$|\.key$)"; then
  echo "[secret-scan] FAIL: Sensitive file tracked in git!"
  exit 1
fi

echo "[secret-scan] PASS: No forbidden variables, hardcoded secrets, or proxy files detected."
