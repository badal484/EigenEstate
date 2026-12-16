# Production server (Vultr)

Reference copies of the production server's own configuration. The live files sit at the root of
the server's checkout and are used with `docker compose -f docker-compose.vultr.yml --env-file
.env.prod ...` (always with `--env-file`, or the storage and database settings come out empty).

- `docker-compose.vultr.yml`: the services as they run in production (no secrets: values come from
  `.env.prod`, which is never committed).
- `Caddyfile.example`: the web server; the live file has the real contact email and host names.

Keep these in step with the server when its setup changes.
