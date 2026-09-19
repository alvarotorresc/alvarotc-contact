# alvarotc-contact

Contact form backend for alvarotc.com. One endpoint, no database, no third party reads the message.

## Endpoint

`POST /send` with JSON `{ from, subject, body, website, t }`. `website` is a honeypot and must be empty. `t` is the epoch ms when the form was opened; submissions faster than `MIN_FILL_MS` are rejected. Answers `{ ok: true }` or `{ ok: false, error }` with errors `invalid_json`, `honeypot`, `too_fast`, `invalid_email`, `subject_length`, `body_length`, `missing_fields`, `rate_limited`, `send_failed`.

`GET /health` answers `{ ok, smtp }`; 503 when Proton Mail Bridge does not accept SMTP.

## Mail path

Service, SMTP inside the Docker network, Proton Mail Bridge, Proton API, your mailbox. Subject gets the prefix `[contact form]` and the header `X-Contact-Source: alvarotc.com` so Proton filters can label it.

## Local run

```bash
cp .env.example .env
npm install
npm run dev
curl -X POST localhost:3002/send -H 'content-type: application/json' -H 'origin: https://alvarotc.com' \
  -d '{"from":"jane@company.com","subject":"Hi","body":"Long enough body here.","website":"","t":0}'
```

## VPS runbook (first deploy)

1. DNS: in Cloudflare, `A contact.alvarotc.com` to the VPS IP, DNS only (grey cloud).
2. On the VPS, in `/opt/services/alvarotc-contact/`: copy `compose.yaml` and create `.env` from `.env.example` with the real values. `IP_HASH_SALT` is any long random string.
3. Log Bridge in once, interactively. Bridge needs a paid Proton plan and asks for the account password and 2FA:
   ```bash
   docker run --rm -it -v alvarotc-contact_protonmail-bridge:/root shenxn/protonmail-bridge init
   ```
   Inside the Bridge CLI: `login`, follow the prompts, then `info` to read the SMTP username and the Bridge password. Put them in `.env` as `SMTP_USER` and `SMTP_PASS`, and your Proton address in `MAIL_FROM`. Exit with `exit`.
4. `docker compose up -d`, then `docker compose logs -f contact` until you see `listening`.
5. Add `deploy/Caddyfile.snippet` to the VPS Caddyfile and `docker exec caddy caddy reload --config /etc/caddy/Caddyfile`.
6. `curl https://contact.alvarotc.com/health` must answer `{"ok":true,"smtp":true}`.
7. Add `https://contact.alvarotc.com/health` to Upptime.

Docker's own health status follows `/health`, so `docker ps` shows the `contact` container as `unhealthy` whenever Proton Mail Bridge is not logged in or is reconnecting (after a reboot, for example). That is expected. The JSON body of `https://contact.alvarotc.com/health` is the source of truth, and Upptime watches that.

## Updating

CI builds and pushes `ghcr.io/alvarotorresc/alvarotc-contact:latest` and `:sha-<commit>` on every push to `main`, then deploys over SSH (`.github/workflows/deploy.yml`). Rollback: `docker compose pull contact` with a pinned `sha-` tag in `compose.yaml`.
