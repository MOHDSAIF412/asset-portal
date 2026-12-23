# Put the portal online

Result: technicians open `https://your-name` on their phones from anywhere. One small server runs the same
containers as your PC, plus Caddy, which gets and renews the HTTPS certificate by itself.

You need: a server (Ubuntu 24.04, 2 CPUs, 4 GB memory, 40 GB disk or more), a domain name you control, and
about an hour. To pay nothing, start with the free version below. Don't use a server smaller than 4 GB: building the portal is the heavy part.

## Free version: Oracle Cloud + DuckDNS

This costs nothing if you stay inside the free limits, and the data can stay in the UAE. Limits as of December 2026.

1. Sign up at oracle.com/cloud/free. A real credit or debit card is needed to prove who you are (prepaid and
   virtual cards are refused); a temporary hold may appear. **Choose a UAE home region: UAE East (Dubai) or UAE Central (Abu Dhabi).**
   Free servers only exist in the home region.
2. Create an instance: image Ubuntu 24.04, shape `VM.Standard.A1.Flex` with 2 OCPUs and 12 GB memory (the whole
   free allowance), your SSH key, a public IPv4 address. If Oracle answers "Out of host capacity", the free
   servers in that region are taken for now: try again later.
3. In the instance's subnet > Security list, add ingress rules from `0.0.0.0/0` for TCP 80 and TCP 443.
4. At duckdns.org sign in, create a name and enter the server's public IP. Your address is `your-name.duckdns.org`.
   Use it as `portal.example.com` below, and continue at step 3.

What free costs you:

- **Oracle may take the server back.** A free server counts as idle when CPU, network and memory all stay under
  20% for 7 days, and a small portal probably does. Treat the server as something that can vanish, and keep
  backups elsewhere. There is no support and no uptime promise.
- **So copy the backups to your PC every day.** In PowerShell:
  `scp -r ubuntu@SERVER-IP:asset-portal/backups/* C:\PortalBackups\` (put it in Task Scheduler). Create that folder first.
  Keep a copy of `.env` too. With both you can rebuild on any server.
- DuckDNS is a free service run by volunteers. If it is down, the address stops working even though the server is fine.

Not used, and why (December 2026): Tailscale's free plan is for non-commercial use only; ngrok's free plan stops
at 1 GB and 20,000 requests a month; Cloudflare's no-domain tunnel is for testing only and changes its address.

## 1. Create the server

Choose an SSH key, not a password, when the provider asks. In the provider's own firewall (Azure calls it a
network security group) allow incoming TCP 22, 80 and 443. If you can, limit 22 to your office address.
Give the server a fixed ("static") public IP address.

## 2. Point the name at it

At your domain provider add an `A` record, for example `portal` → the server's IP address. Check from your PC:
`nslookup portal.example.com` must show that IP before step 4, or the certificate can't be issued.

## 3. Prepare the server

The repository is private, so the server needs its own read-only key:

```bash
ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub
```

Paste that line in GitHub: repository > Settings > Deploy keys > Add. Leave "Allow write access" off. Then:

```bash
git clone git@github.com:MOHDSAIF412/asset-portal.git && cd asset-portal
sudo bash scripts/server-setup.sh portal.example.com
```

The script installs Docker, switches on the firewall and automatic security updates, and writes `.env` with
random secrets. It prints the first password once. Save `.env` in a password manager.

Set `SEED_ORG_NAME` in `.env` now if you are starting with an empty register. If you are moving your PC's
data (step 5), replace `APP_SECRET` with the one from your PC's `.env`, or everyone must set up two-factor
again and every webhook needs a new secret.

## 4. Start it

```bash
sudo docker compose up -d --build
sudo docker compose logs migrate      # "Migrations applied", or a plain-language reason why not
```

Open `https://portal.example.com`. If the browser shows a certificate error, wait a minute, then look at
`sudo docker compose logs caddy`: nearly always the name doesn't point at the server yet or port 80 is closed.

## 5. Move your data from the PC (optional)

From the moment of the backup until you finish, **nobody may enter anything on the PC**. Two registers can't
be merged afterwards.

On the PC, in the project folder:

```bash
docker compose stop app
docker compose run --rm backup once
docker compose run --rm backup list          # note the newest db-….dump and uploads-….tar.gz
scp backups/db-….dump backups/uploads-….tar.gz you@SERVER-IP:/tmp/
```

On the server, in the project folder:

```bash
sudo mkdir -p backups && sudo mv /tmp/db-….dump /tmp/uploads-….tar.gz backups/
sudo docker compose stop app
sudo docker compose run --rm -e RESTORE_CONFIRM=yes backup restore /backups/db-….dump /backups/uploads-….tar.gz
sudo docker compose up -d
```

Type the exact file names you noted on the PC. The new server makes its own (empty) backup when it first starts,
and that one is newer, so "the latest file" is the wrong one here.

Sign in online with your **PC** user ID and password (the one the setup script printed no longer works).
Compare the asset count with the PC and open one document. Leave the PC's portal stopped, and keep its data
until you have worked online for a few weeks.

## 6. Before you give anyone the address

- Your own password is not one you use anywhere else, and two-factor is on: your name > Security and notifications.
  Ask every administrator to do the same.
- Each technician has their own account with the Technician or Contractor role, limited to their sites. No shared logins.
- `SEED_ADMIN_PASSWORD` is removed from `.env` (it is only used when there are no users).
- Backups leave the server. The nightly backup is on the same disk as the data, so also switch on the provider's
  own server backups, or copy the `backups` folder somewhere else every day. See [BACKUP-RESTORE.md](BACKUP-RESTORE.md).
- Optional: SMTP settings in `.env`, so invitations and "forgot password" arrive by email. Without them you
  copy the invitation link from the user's page and send it yourself.

## Updating later

```bash
cd asset-portal && sudo docker compose run --rm backup once
git pull && sudo docker compose up -d --build
```

The portal is unavailable for a short time while it restarts.

## What protects it

- Only ports 22, 80 and 443 are open. The database and the app itself can't be reached from outside.
- HTTPS only; session cookies are never sent over plain http; browsers remember to use https for a year.
- 5 wrong passwords lock an account for 15 minutes. 30 failed sign-ins from one network address block sign-in
  from that address for up to 15 minutes. Correct sign-ins don't count towards it.
- The portal refuses to start online with a missing or short `APP_SECRET`, a wrong address, or demo data on.
- Search engines are told not to list it.

Not covered: there is one server, so if it fails the portal is down until you restore a backup.
