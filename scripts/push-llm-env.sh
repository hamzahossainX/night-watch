#!/usr/bin/env bash
# Copy the LLM key lists from .env.local into the Vercel production environment.
# Keys are read from the local file and piped to the Vercel CLI; nothing is printed.
set -euo pipefail
cd "$(dirname "$0")/.."
for name in GROQ_API_KEYS GEMINI_API_KEYS; do
  value=$(grep "^${name}=" .env.local | cut -d= -f2- | tr -d '"\n')
  if [ -z "$value" ]; then echo "$name missing in .env.local" >&2; exit 1; fi
  vercel env rm "$name" production --yes >/dev/null 2>&1 || true
  printf '%s' "$value" | vercel env add "$name" production >/dev/null
  echo "$name: $(printf '%s' "$value" | tr ',' '\n' | grep -c .) keys set in Vercel production"
done
vercel env ls production | grep -E 'GROQ|GEMINI'
