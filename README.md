# alvarotc-contact

Contact form backend for alvarotc.com. One endpoint, no database, no third party reads the message.

## Endpoint

`POST /send` with JSON `{ from, subject, body, website, elapsed }`. `website` is a honeypot and must be empty. `elapsed` is the number of ms the form was open before submit; submissions faster than `MIN_FILL_MS` are rejected. `t` (the epoch ms when the form was opened) is also supported for older callers, but `elapsed` is preferred: it does not depend on the visitor's clock agreeing with the server's. When only `t` is sent and it lands more than 5 seconds in the future, the request is rejected as `clock_skew` instead of the misleading `too_fast`. Answers `{ ok: true }` or `{ ok: false, error }` with errors `invalid_json`, `honeypot`, `too_fast`, `clock_skew`, `invalid_email`, `subject_length`, `body_length`, `missing_fields`, `rate_limited`, `send_failed`, `too_large`.

`GET /health` answers `{ ok, smtp }`; 503 when Proton Mail Bridge does not accept SMTP, 500 if the check itself throws unexpectedly.

## Mail path

Service, SMTP inside the Docker network, Proton Mail Bridge, Proton API, your mailbox. Subject gets the prefix `[contact form]` and the header `X-Contact-Source: alvarotc.com` so Proton filters can label it.

## Environment

| Variable          | Default                                         | Notes                                                                              |
| ----------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `PORT`            | `3002`                                          | HTTP port the service listens on.                                                  |
| `SMTP_HOST`       | required                                        | Hostname of Proton Mail Bridge.                                                    |
| `SMTP_PORT`       | `25`                                            | Bridge SMTP port inside the Docker network.                                        |
| `SMTP_USER`       | required                                        | Bridge-generated SMTP username.                                                    |
| `SMTP_PASS`       | required                                        | Bridge-generated SMTP password.                                                    |
| `MAIL_FROM`       | required                                        | Your Proton address; the sender of every outgoing mail.                            |
| `MAIL_TO`         | required                                        | Where messages land, `hello@alvarotc.com`.                                         |
| `ALLOWED_ORIGINS` | `https://alvarotc.com,https://www.alvarotc.com` | Comma-separated origins allowed to call `/send`.                                   |
| `IP_HASH_SALT`    | required                                        | Salt for the per-IP hash used in logs and rate limiting.                           |
| `RATE_GUARD`      | `60`                                            | Cheap per-IP cap checked before the body is parsed, to protect the request itself. |
| `RATE_LIMIT`      | `5`                                             | Per-IP send budget, checked only right before a message is actually sent.          |
| `RATE_WINDOW_MS`  | `3600000`                                       | Window, in ms, shared by `RATE_GUARD` and `RATE_LIMIT`.                            |
| `MIN_FILL_MS`     | `3000`                                          | Minimum time, in ms, the form must stay open before submit.                        |

## Local run

```bash
cp .env.example .env
npm install
npm run dev
curl -X POST localhost:3002/send -H 'content-type: application/json' -H 'origin: https://alvarotc.com' \
  -d '{"from":"jane@company.com","subject":"Hi","body":"Long enough body here.","website":"","t":0}'
```

## VPS runbook (first deploy)

1. **Prerequisites on the VPS**: Docker with the Compose plugin; Caddy running in a container attached to the external Docker network `proxy` (`docker network ls` must show it; create it with `docker network create proxy` if it is missing, and make sure Caddy's own compose file is attached to it too); a container named `caddy` (adjust the reload command in step 7 if yours is named differently).
2. **DNS**: in Cloudflare, `A contact.alvarotc.com` to the VPS IP, DNS only (grey cloud). Keep it grey: behind the orange cloud every visitor would share a handful of Cloudflare edge IPs, and the per-IP rate limit would collapse everyone into those same buckets.
3. **Directory and secrets**: create `/opt/services/alvarotc-contact/` on the VPS, copy `compose.yaml` into it, and create `.env` from `.env.example`:
   ```bash
   mkdir -p /opt/services/alvarotc-contact && cd /opt/services/alvarotc-contact
   cp .env.example .env
   sed -i "s/^IP_HASH_SALT=.*/IP_HASH_SALT=$(openssl rand -hex 32)/" .env
   chmod 600 .env
   ```
   Fill in the rest of `.env` with the real values. The Compose project name must stay `alvarotc-contact` (the name of this directory): the Bridge volume name in the next step depends on it.
4. **Bridge login**: Bridge needs a paid Proton plan and asks for the account password and 2FA. Create the named volume first, then log in interactively:
   ```bash
   docker compose up -d protonmail-bridge
   docker compose stop protonmail-bridge
   docker run --rm -it -v alvarotc-contact_protonmail-bridge:/root \
     --tmpfs /root/.local/share/protonmail/bridge-v3/updates:ro \
     shenxn/protonmail-bridge:3.19.0-build init
   ```
   The read-only `updates` tmpfs (also in `compose.yaml`) stops Bridge from auto-updating itself
   into a binary that the 3.19.0 image cannot run (it needs `libfido2`). Inside the Bridge CLI: `login`, follow the prompts through 2FA, then `info` to read the SMTP username and the Bridge password. Put them in `.env` as `SMTP_USER` and `SMTP_PASS`, and your Proton address in `MAIL_FROM`. Exit with `exit`.
5. **Image access**: after the first CI run on `main` publishes the package, either make `ghcr.io/alvarotorresc/alvarotc-contact` public (GitHub, Packages -> package settings -> Change visibility) or run `docker login ghcr.io` on the VPS with a PAT that has `read:packages`. The image owner `alvarotorresc` in `compose.yaml` must equal the GitHub repository owner.
6. **GitHub**: create the repo `alvarotorresc/alvarotc-contact`, add the secrets `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (private key of a deploy user that can run `docker compose` in that directory) and `VPS_SSH_FINGERPRINT` (`ssh-keyscan -t ed25519 <host> | ssh-keygen -lf -` on your own machine, use the SHA256 value). Push `main`. CI builds the image; the Deploy job pulls and starts it on the VPS.
7. **Caddy**: append `deploy/Caddyfile.snippet` to the VPS Caddyfile and `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.
8. **Health**: `curl -s https://contact.alvarotc.com/health` must answer `{"ok":true,"smtp":true}`.
9. **End-to-end test, do not skip it**: send a real message with the curl from "Local run" pointed at `https://contact.alvarotc.com/send` (with `-H 'origin: https://alvarotc.com'`, a real `from` you control, and `"elapsed": 5000` instead of `t`), and confirm it lands in your Proton inbox with the `[contact form]` prefix and your address as reply-to. If it does not arrive, check `docker compose logs contact` and `docker compose logs protonmail-bridge`.
10. **Upptime**: add `https://contact.alvarotc.com/health`.

Docker's own health status follows `/health`, so `docker ps` shows the `contact` container as `unhealthy` whenever Proton Mail Bridge is not logged in or is reconnecting (after a reboot, for example). That is expected. The JSON body of `https://contact.alvarotc.com/health` is the source of truth, and Upptime watches that.

## Updating

CI builds and pushes `ghcr.io/alvarotorresc/alvarotc-contact:latest` and `:sha-<commit>` on every push to `main`, then deploys over SSH (`.github/workflows/deploy.yml`). Rollback: pin the wanted `sha-<commit>` tag on the `contact` image in `compose.yaml`, then `docker compose pull contact && docker compose up -d contact`. Remove that pin once you are done: if it stays in `compose.yaml`, the next normal deploy's digest gate compares the freshly built image against the old pinned digest and fails.
