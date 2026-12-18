# Backup and restore runbook

What gets backed up: the PostgreSQL database (every asset, record, user, audit row) and the documents and
photos in the `uploads` volume (`STORAGE_DRIVER=local`). With `STORAGE_DRIVER=s3` the files live in your
bucket: turn on versioning there; the backup service only covers the database.

What is NOT in a backup: your `.env` file. Keep a copy of it, above all `APP_SECRET`, somewhere safe and
separate (a password manager). If `APP_SECRET` is lost, a restored database still works, but every user's
two-factor sign-in must be switched off by an administrator and every webhook needs a new secret.

The backup files contain password hashes and all business data. Store them like the database itself.

## Automatic backups (Docker Compose)

The `backup` service starts with the rest of the stack. It takes a backup at start-up and then every
`BACKUP_INTERVAL_HOURS` (default 24), into the `backups` folder next to `docker-compose.yml`
(`BACKUP_HOST_DIR` to change it):

- `db-YYYYMMDD-HHMMSS.dump`: database, PostgreSQL custom format. Each one is read back with `pg_restore --list`
  before it is kept, so a broken dump is never counted as a backup.
- `uploads-YYYYMMDD-HHMMSS.tar.gz`: documents and photos.
- `LATEST`: time of the newest good backup (UTC).

Files older than `BACKUP_KEEP_DAYS` (default 14) are deleted, but the newest three of each kind are always
kept, whatever their age.

**A backup on the same disk as the server does not survive that disk.** Copy the `backups` folder elsewhere
every day: OneDrive/SharePoint sync of the folder, a NAS, or a scheduled `robocopy`/`rsync`.

Check it is working:

```bash
docker compose logs --tail 20 backup        # "database -> /backups/db-…dump (…)" once per interval
docker compose run --rm backup list         # what is in the folder
```

Take one now (before an upgrade, an import or any risky change):

```bash
docker compose run --rm backup once
```

## Restore

1. Stop the app so nobody changes data during the restore. Leave the database running.
   ```bash
   docker compose stop app
   ```
2. Pick the backup. `docker compose run --rm backup list`
3. Restore. Without `RESTORE_CONFIRM=yes` it only tells you what it would do.
   ```bash
   docker compose run --rm -e RESTORE_CONFIRM=yes backup restore /backups/db-20261218-020000.dump /backups/uploads-20261218-020000.tar.gz
   ```
   - It first saves the current database as `pre-restore-….dump`, so a restore can itself be undone.
   - The database is emptied and reloaded in **one transaction**: if anything fails, nothing changes.
   - Leave out the second file to restore only the database. Restored documents are unpacked over the
     existing ones; files added since the backup stay (harmless: the database no longer points to them).
4. Start the app. It applies any migrations newer than the backup on start-up (`migrate` service).
   ```bash
   docker compose up -d
   ```
5. Sign in and check: the asset count on the dashboard, the newest audit log entries, and one document.

Everyone is signed out by a restore only if their session is newer than the backup; to force it, an
administrator can deactivate and reactivate users, or you can run `docker compose exec db psql -U portal -d portal -c "delete from sessions"`.

## Without Docker

`scripts/backup.sh` is plain POSIX sh and needs the PostgreSQL 16 client tools (`pg_dump`, `pg_restore`,
`psql`). It reads the standard `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD` and `PGDATABASE` variables:

```bash
PGHOST=db.internal PGUSER=portal PGPASSWORD=… PGDATABASE=portal BACKUP_DIR=/var/backups/portal UPLOADS_DIR=/srv/portal/uploads sh scripts/backup.sh once
```

Put the `once` line in cron (e.g. `0 2 * * *`), or run `loop` under a service manager.

## Test the restore

A backup nobody has restored is a hope, not a backup. Once a quarter, and after any change to the
server, restore the newest backup into a scratch database and compare counts:

```bash
docker compose exec db createdb -U portal portal_check
docker compose run --rm -e PGDATABASE=portal_check -e RESTORE_CONFIRM=yes backup restore /backups/db-YYYYMMDD-HHMMSS.dump
docker compose exec db psql -U portal -d portal_check -c "select count(*) from assets"
docker compose exec db psql -U portal -d portal -c "select count(*) from assets"
docker compose exec db dropdb -U portal portal_check
```

## How this was tested (Phase 5)

- Backup of the development database (31 assets, 122 audit rows, 11 migrations) restored into a scratch
  database: identical counts, all 18 protective triggers present, `npm run db:migrate` afterwards had
  nothing to apply, a stray table added after the backup was removed, documents restored byte for byte.
- A truncated dump file was refused before anything was touched; the target database kept a row added
  just before the attempt.
- In Docker with `postgres:16-alpine` (the image Compose uses): four backups in a row, then retention with
  files dated 20 days back (oldest removed, newest three kept); the Compose `backup` service took a backup,
  refused to restore without `RESTORE_CONFIRM=yes`, then restored a deleted table's rows.
