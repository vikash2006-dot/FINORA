#!/usr/bin/env bash
set -euo pipefail
for url in http://localhost:3000 http://localhost:4000/api/v1/health http://localhost:4000/api/v1/health/ready http://localhost:8000/ready; do
  curl --fail --silent --show-error --max-time 10 -o /dev/null "$url"
  echo "OK $url"
done
