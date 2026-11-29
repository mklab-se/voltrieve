#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
eval "$(azd env get-values)"
# Public values only: the SPA is a public client, so no secret belongs in this file.
for v in API_URL TENANT_ID DASHBOARD_CLIENT_ID API_CLIENT_ID; do
  eval "[ -n \"\${$v:-}\" ]" || { echo "prepackage: $v is not set in the azd environment" >&2; exit 1; }
done
cat > clients/dashboard/.env.production <<ENV
VITE_API_URL=$API_URL
VITE_ENTRA_TENANT_ID=$TENANT_ID
VITE_ENTRA_CLIENT_ID=$DASHBOARD_CLIENT_ID
VITE_API_SCOPE=api://$API_CLIENT_ID/access_as_user
ENV
# Optional portal links (empty before the first provision). Quoted, because # starts a comment
# in a .env file and portal links contain one.
# The flow map also reads the dealer's live log, with a token for the dealer's own scope.
if [ -n "${DEALER_URL:-}" ] && [ -n "${DEALER_CLIENT_ID:-}" ]; then
  echo "VITE_DEALER_URL=$DEALER_URL" >> clients/dashboard/.env.production
  echo "VITE_DEALER_SCOPE=api://$DEALER_CLIENT_ID/manage_as_user" >> clients/dashboard/.env.production
fi
if [ -n "${APPLICATIONINSIGHTS_ID:-}" ]; then
  echo "VITE_LIVE_METRICS_URL=\"https://portal.azure.com/#@$TENANT_ID/resource$APPLICATIONINSIGHTS_ID/quickPulse\"" >> clients/dashboard/.env.production
fi
if [ -n "${DASHBOARD_WORKBOOK_ID:-}" ]; then
  echo "VITE_WORKBOOK_URL=\"https://portal.azure.com/#@$TENANT_ID/resource$DASHBOARD_WORKBOOK_ID/workbook\"" >> clients/dashboard/.env.production
fi
