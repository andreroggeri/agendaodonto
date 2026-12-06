# deploy

Helm chart for the home k3s cluster. ArgoCD syncs this folder; a merge to `main` is a release.

It runs web (gunicorn), Celery worker, Celery beat (one pod), messaging, and Django migrations as a pre-install/pre-upgrade hook Job. The webapp (nginx) comes with its image build.

## Render locally

```sh
helm lint deploy
helm template agendaodonto deploy
```

Use `agendaodonto` as the release name so resource names match the cluster (`agendaodonto-web`, `agendaodonto-messaging`, ...).

## Image tag

All images share one tag: `image.tag` in `deploy/values.yaml`. CI rewrites that key on every merge to `main`, e.g.:

```sh
yq -i '.image.tag = "sha-abc1234"' deploy/values.yaml
```

## Secrets and data

The chart reads these; it does not create them yet:

- `appSecret` (`agendaodonto-secrets`): keys `django-secret-key`, `service-token`, `messaging-token`.
- `database.app.secret` (`app-db-app`): keys `username`, `password`. Host `database.app.host`.
- `database.messaging.secret` (`messaging-db-app`): key `uri`.
- `redisUrl`: Celery broker.
