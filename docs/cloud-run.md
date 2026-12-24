# The web page on Google Cloud Run

Read [hosting.md](hosting.md) first: it says what the page protects against and
what it does not. We followed this guide on 2026-12-24 in a new project, and
every test at the end of it passed.

**What it costs.** Nothing while nobody uses it, because it then stops. There is
a free allowance each month, about 50 hours of checks at this size. If someone
kept it busy all month, one instance would cost about 65 US dollars, plus data
transfer ([prices](https://cloud.google.com/run/pricing)). Google can start a
second instance for a short time. A budget alert sends a message. It does not
stop the page.

## Once

1. Create a **new** Google Cloud project that holds nothing else, and turn on
   billing for it. The page connects to addresses that strangers choose, so
   nothing of value should be near it.
2. Under Billing, "Budgets & alerts", add a budget, for example 5 dollars.
3. Install the [gcloud command](https://cloud.google.com/sdk/docs/install), run
   `gcloud auth login`, then:

```sh
PROJECT=your-project-id
gcloud services enable run.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com --project "$PROJECT"

# The page runs as this account. Give it no roles at all.
gcloud iam service-accounts create mcp-connect-run --project "$PROJECT"

# The account that builds the container.
NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
  --member "serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" \
  --role roles/run.builder

# Google may have made that account an editor of the whole project. It does not
# need that. "Policy binding not found" means that it was not one.
gcloud projects remove-iam-policy-binding "$PROJECT" --condition=None \
  --member "serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" \
  --role roles/editor
```

These rights can take a few minutes to work. If the first deployment ends with
`PERMISSION_DENIED`, wait and run it again.

## Put it online

```sh
PROJECT=your-project-id REGION=us-central1 CONTACT=mailto:you@example.com \
  scripts/deploy-cloud-run.sh
```

The script sends the last commit, not your open changes, and prints the address.
Everyone can read the contact, so choose one you want to be public.

Then test it, and follow what the last lines say:

```sh
URL=https://mcp-connect-NUMBER.us-central1.run.app
node scripts/verify-hosted.ts "$URL"
```

If your connection has both IPv4 and IPv6, you do not need the phone: one of the
two is refused, and the other is another visitor.

```sh
for v in 4 6; do curl -$v -s -H "origin: $URL" -H 'content-type: application/json' \
  -d '{}' -w ' %{http_code}\n' "$URL/api/check"; done    # 429 for one, 400 for the other
```

## Your own domain

Use a subdomain for each tool, such as `mcp-connect.example.com`. The page does
not work under a path.

```sh
gcloud beta run domain-mappings create --service mcp-connect \
  --domain mcp-connect.example.com --region us-central1 --project "$PROJECT"
```

It asks you to prove that the domain is yours, and prints the DNS record to add
where your domain is managed. Google calls this a
[preview](https://docs.cloud.google.com/run/docs/mapping-custom-domains) and
offers it in some regions only; `us-central1` is one.

Then run the script again with `PUBLIC_URL=https://mcp-connect.example.com`, and
the test with that address. The page accepts checks from one address only, so
the `run.app` address opens after that but cannot check.

## Turn it off

```sh
gcloud run services delete mcp-connect --region us-central1 --project "$PROJECT"
```

## What Google keeps

Cloud Run logs each visit with the visitor's IP address. The address of the
tested server is in the request body, which the page does not log.
