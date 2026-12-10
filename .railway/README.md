# Railway

`railway.ts` is the website's Railway project (`localnetwork.computer`): the `localnetwork` service, which builds `apps/web/Dockerfile` from `main` once its checks pass, the `/data` volume it keeps SQLite on, and the `localnetwork-backups` bucket it backs that database up to ([apps/web/README.md](../apps/web/README.md#backups)). Railway's [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code) reads it through the Railway CLI (5.42.1 or newer) and the `railway` dev dependency at the repository root.

```bash
railway link                  # once: the localnetwork.computer project, production
railway config plan           # what applying the file would change
railway config apply          # apply it, after confirming
```

Secrets stay on Railway: variables written as `preserve()` keep whatever value Railway has. [railway-scheduled.yml](../.github/workflows/railway-scheduled.yml) plans against production daily, with a production project token in the `railway-readonly` environment's `RAILWAY_READONLY_TOKEN` secret (main only), and opens an issue with the plan when the two differ. `pnpm policy` checks that every app with a Dockerfile has a service here that builds it.

Run `railway` itself, not through `fnm exec`: the SDK finds the CLI through `$_`, which `fnm exec` sets to fnm.
