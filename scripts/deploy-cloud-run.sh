#!/bin/sh
# Puts the web page on Google Cloud Run, from the last commit. Set it up once
# first: docs/cloud-run.md. Nothing in here is secret, and nothing is guessed.
#
# PROJECT=my-project REGION=us-central1 CONTACT=https://… \
#   [PUBLIC_URL=https://check.example.com] scripts/deploy-cloud-run.sh
set -eu
: "${PROJECT:?the ID of a Google Cloud project that holds nothing else}"
: "${REGION:?for example us-central1}"
: "${CONTACT:?how people reach you, https://… or mailto:…}"
SERVICE=mcp-connect
cd "$(git rev-parse --show-toplevel)"

if [ -z "${PUBLIC_URL:-}" ]; then
  number=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
  PUBLIC_URL="https://$SERVICE-$number.$REGION.run.app"
fi

# Only what is committed, never other files that happen to lie in the folder.
source=$(mktemp -d)
trap 'rm -rf "$source"' EXIT
git archive HEAD package.json package-lock.json tsconfig.json src Dockerfile .dockerignore | tar -x -C "$source"

echo "Commit $(git rev-parse --short HEAD) goes to $PROJECT, for $PUBLIC_URL"
# --max 1: the page keeps its limits in memory, and this caps the cost.
# --args starts with ^|^, so that commas may stand in the values.
gcloud run deploy "$SERVICE" --project "$PROJECT" --region "$REGION" --source "$source" \
  --service-account "mcp-connect-run@$PROJECT.iam.gserviceaccount.com" \
  --allow-unauthenticated --execution-environment gen2 \
  --max 1 --min 0 --cpu 1 --memory 1Gi --concurrency 40 --timeout 150 --port 8080 \
  --args "^|^web|--listen|0.0.0.0|--port|8080|--public-url|$PUBLIC_URL|--client-header|x-forwarded-for|--contact|$CONTACT"

echo "Now test it: node scripts/verify-hosted.ts $PUBLIC_URL"
