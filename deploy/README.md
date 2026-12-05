# deploy

Helm chart for the home k3s cluster. ArgoCD syncs this folder; a merge to `main` is a release.

It runs web (gunicorn), Celery worker, Celery beat (one pod), messaging, the webapp (nginx), Redis, two CNPG Postgres clusters, and a Job for Django migrations.

## Prerequisites

- The [CloudNativePG](https://cloudnative-pg.io) operator is installed in the cluster (the chart creates `Cluster` resources).
- Longhorn, for the `postgres.storageClass` default.
- The `appSecret` exists in the namespace (see below). Create it by hand or as a sealed secret.

## Install order

The migration Job must run after the in-chart app DB is up.

- **ArgoCD**: DBs and Redis are sync wave -1. The Job is a `Sync` hook in wave 0. Web, worker and beat are wave 1, so new code starts only after migrations pass.
- **Plain `helm install`**: the Job is a `post-install` hook (the DB is created by the same install) and a `pre-upgrade` hook after that. An init container waits until the DB accepts connections.

  The first Postgres start can take longer than Helm's 5-minute hook timeout, so give the first install more time:

  ```sh
  helm install agendaodonto deploy --timeout 10m
  ```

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

Create this one yourself:

- `appSecret` (`agendaodonto-secrets`): keys `django-secret-key`, `service-token`, `messaging-token`.

```sh
kubectl create secret generic agendaodonto-secrets \
  --from-literal=django-secret-key="$(openssl rand -hex 32)" \
  --from-literal=service-token="$(openssl rand -hex 32)" \
  --from-literal=messaging-token="$(openssl rand -hex 32)"
```

The chart creates the rest:

- CNPG cluster `app-db`: the operator writes secret `app-db-app` (`username`, `password`) and Service `app-db-rw`.
- CNPG cluster `messaging-db`: the operator writes secret `messaging-db-app` (`uri`).
- Redis Deployment and Service `redis`: Celery broker only, no volume. Queued tasks are lost on restart. A plain Deployment (not the Opstree Redis operator paperless uses), so no Redis operator is needed.

DB volumes carry the Longhorn backup labels when `postgres.backup` is true.
