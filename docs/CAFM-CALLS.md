# Reactive calls from the CAFM

The portal can read reactive calls straight from the CAFM, list them under **Maintenance > CAFM calls**, and put a
finished call into the history of the equipment it was about.

## Switch it on

Add these to `.env` on the computer that runs the portal, then run `docker compose up -d`:

| Setting | What it is |
| --- | --- |
| `CAFM_API_URL` | Address of the CAFM's API, starting with `https://` |
| `CAFM_COMPANY_ID` | The company whose calls to read. Required, because one login can see several companies |
| `CAFM_USERNAME`, `CAFM_PASSWORD` | A CAFM login. Use one that can only view |
| `CAFM_SYNC_MINUTES` | How often to read. 60 unless you change it |

Never commit `.env` or paste the password into a chat. In `.env`, write a `$` in the password as `$$`.

An online portal (`PORTAL_ONLINE=true`) refuses to read the CAFM until `CAFM_ALLOW_ONLINE=true` is set, so client data
does not reach the internet by accident.

## What it does

- It signs in and lists work orders. It has no code that can close, change or create anything in the CAFM.
- The first read goes back 12 months. Later reads go back 30 days, or to the oldest call still open (12 months at most).
- Only work orders with the category "Reactive" are kept. PPM is ignored.
- A failed or incomplete read saves nothing. The page shows why, and the next read tries again.

## Matching

- **Place.** The CAFM's asset reference (such as `ABC/F001`) is matched to the one portal location with that code, or
  with the part after the last `/`. If none or several fit, someone who can edit locations chooses it once, on any call
  there.
- **Equipment.** The CAFM names a place, not a machine, so a person chooses the equipment. The call then becomes a past
  service record. If the equipment had stopped working, it counts as a breakdown in the lifecycle figures.
- Calls about doors, walls and the like can be marked as not about registered equipment.
- People limited to certain sites see only calls there. Calls with no portal location are shown only to people with all
  sites. Contractor staff see none.
