# Hosting the web page

`npx mcp-connect-check web` is for your own computer. With `--public-url` the
same page is made for strangers: it connects to public addresses only, uses
ports 80, 443, 8080 and 8443 only, and has limits. This page says what to run
and what is left for you to take care of.

For Google Cloud Run there is a [guide with a script](cloud-run.md).

## What to run

```sh
npx mcp-connect-check web --port 8788 \
  --public-url https://check.example.com \
  --client-header x-real-ip \
  --contact mailto:you@example.com
```

- Put a reverse proxy with HTTPS in front. The page itself speaks plain HTTP.
- Keep the default `--listen 127.0.0.1`. If the proxy is on another machine or
  in another container, use `--listen` and let only the proxy reach the port.
  Anyone else who reaches it can write the client header themselves.
- `--public-url` must be exactly what people see in the address bar. The page
  accepts checks only from that origin.
- Turn off response buffering for `/api/check` in the proxy, or the steps
  arrive all at once at the end. The page sends `X-Accel-Buffering: no`, which
  some proxies follow. Allow a response to take 130 seconds.
- `--contact` is shown at the bottom of the page: an `https://` or `mailto:`
  address for visitors, and for owners of servers that got requests from it.
- Restart it when it exits. Nothing is stored, so nothing is lost, but the
  limits start again.

## The visitor's address

The limits count per visitor, so the page has to know the visitor's address.
Name the header with `--client-header`. The proxy must **set** the header, not
pass on what the visitor sent.

- A header with one address, such as `X-Real-IP`, is the simplest.
- With a list, such as `X-Forwarded-For`, the page takes the last entry, which
  the nearest proxy added. With two proxies in a row that is the first proxy,
  so all visitors count as one. Use a header with one address there.
- Without the option, or when the header is missing, all visitors share the
  limits of one.

## Limits

| What | Limit |
|---|---|
| Checks at once | 8 in all, 2 per visitor, 4 per IPv6 /48 |
| Checks started in ten minutes | 30 per visitor, 120 per IPv6 /48 |
| Requests to one hostname in ten minutes, all visitors together | 500 |
| Requests to one address (IPv4, or IPv6 /64), the same way | 1500 |
| Tests from Google Cloud in one hour | 20 in all, 5 per visitor |
| One check | 60 seconds, 120 with the test from Google Cloud |
| One answer | 2 MB, 256 kB for a sign-in document |

A visitor is one IPv4 address or one IPv6 /64. The limits are kept in memory,
so two copies of the page each have their own. A full check sends about ten
requests.

When a name has several addresses, only the one a request goes to is counted.
An address at its limit is left out, and the check uses the others. Checks that
run at the same moment can go over an address's limit by a few requests.

## Size of the machine

Measured on 2026-12-24 with Node.js 24 on an Apple Silicon Mac, with a test
server on the same machine. Expect other numbers elsewhere.

| | Memory of the process |
|---|---|
| Idle | about 100 MB |
| 8 checks at once, small answers | up to 380 MB |
| 8 checks at once, every answer 1.9 MB | up to 630 MB |

Each check runs in a thread that may use 128 MB of JavaScript memory, and is
ended when it wants more. Give the process 1 GB, and set a memory limit so that
it is restarted and does not slow down the machine. After a busy time it keeps
much of the memory it used.

## What it sends, and where

- **To the tested server**, and to the addresses that server names: the
  requests listed in [reference.md](reference.md#what-it-checks-in-order), up
  to the sign-in. It never registers a client or signs in. The server sees your
  machine's address, not the visitor's.
- **To the DNS servers your system is set up with**: the hostnames.
- **To globalping.io**, only when the visitor ticks the test from Google Cloud:
  the hostname and port of the tested server.
- **To you**: nothing. The page keeps no log and stores no addresses. Your
  proxy probably logs visitors. The tested address is in the request body, which
  proxies do not log by default.

## What it does not protect against

- **Your machine's place in the network.** The page refuses private addresses,
  the machine's own addresses, and every address in the subnet of one of its
  network interfaces. It cannot see:
  - a public address that the provider translates to a private one, which is
    common in clouds. A service on this machine that is open at that address
    can be reached, as from the internet;
  - neighbours, when the provider gives the machine a /32 or a /128;
  - other public addresses of yours that trust this machine.

  So run it on a machine that nothing else trusts, and have a firewall block
  connections from it to your other systems.
- **Servers of others in your subnet.** They cannot be checked. If the provider
  puts customers in a shared /20, that is 4096 addresses. The page says that it
  found no public address.
- **Names in your internal DNS.** A name with a private address gets the same
  answer, after the same time, as one that does not exist. A name in internal
  DNS with a *public* address is still checked. Use DNS servers that know no
  internal names, and there is nothing to find.
- **Many visitors at once.** Eight visitors with slow servers fill the page, and
  others are asked to wait. Someone with many addresses can keep it full. Rate
  limits in the proxy help.
- **Someone using up the limit of a server.** Then others cannot check that
  server here for up to ten minutes. The page gives them the command instead.
- **A flood spread over many targets.** The limit is per hostname and address,
  not per company or network.
- **Complaints.** The requests come from your address. Use `--contact`, so that
  people can reach you.

## Test it

```sh
node scripts/verify-hosted.ts https://check.example.com
```

Run it from a clone of this repository after every change. It checks one public
server, tries addresses that must be refused, such as the cloud's credential
service, and finds out if a visitor can get around the limits by making up an
address. It uses up the limit for your own address for ten minutes.

## In a container

The [Dockerfile](../Dockerfile) holds the page and Node.js, without npm, and
runs as a user without rights. Give it the options from above, with
`--listen 0.0.0.0`:

```sh
docker build -t mcp-connect-check .
docker run --memory 1g --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 \
  mcp-connect-check web --listen 0.0.0.0 --port 8080 \
  --public-url https://check.example.com --client-header x-real-ip
```
