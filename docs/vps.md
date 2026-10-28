# VPS deployment example (not yet applied)

`stats.lxst.online` is a planned address. Check DNS, available ports, installed Node.js version, and existing Nginx configuration before using these examples. Keep the app in its own directory and service account; do not modify other LXST virtual hosts.

1. Create an A/AAAA record for `stats.lxst.online` pointing to the VPS. Wait for DNS resolution and confirm it externally.
2. Install Node.js 22.13+ and Nginx on the VPS. Create a dedicated unprivileged `pubg-stats` account and install this repository under `/opt/pubg-stats`. Run `npm ci --omit=dev` there.
3. Create `/etc/pubg-stats.env` owned by root with mode `0600`:

```env
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
PUBLIC_BASE_URL=https://stats.lxst.online
PUBG_API_KEY=replace_with_real_key
SQLITE_PATH=/var/lib/pubg-stats/widgets.sqlite
```

Create `/var/lib/pubg-stats` writable only by the service account. Do not put the API key into Git, Nginx config, or an OBS URL. Back up this directory securely; it holds widget IDs and edit-secret hashes.

4. Review and adapt `deploy/pubg-stats.service`, then install it as `/etc/systemd/system/pubg-stats.service`. Run `systemctl daemon-reload`, `systemctl enable --now pubg-stats`, and verify `curl http://127.0.0.1:3000/health` on the VPS. Inspect service logs without publishing secrets.
5. Add a *new* Nginx server block for the dedicated subdomain using `deploy/stats.lxst.online.nginx.conf`. Point its certificate paths at the certificate issued for that subdomain. Test with `nginx -t` before reloading. Obtain a certificate using your existing ACME process or Certbot after DNS is ready. Do not replace the existing Nginx configuration or reuse another service's certificate path blindly.
6. Verify HTTPS for the editor and a created OBS URL. Confirm the Node port is only bound to `127.0.0.1`, that `PUBG_API_KEY` is absent from responses, and that a public ID alone cannot edit a widget. Restore a copy of the SQLite database in a staging environment to test backups.

The app trusts proxy headers only from loopback. The example Nginx config replaces `X-Forwarded-For` with its actual client address for per-client HTTP limiting. If a different proxy topology is used, review Express proxy trust settings before exposing it.

For a key with the default PUBG API limit of 10 requests per minute, capacity is intentionally limited. Many active distinct players may receive a temporary unavailable state. The cache and last known good data reduce requests, but production traffic and PUBG API limits should be measured before claiming production readiness or requesting a higher PUBG quota.
