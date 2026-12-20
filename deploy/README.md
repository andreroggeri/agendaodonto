# deploy

Helm chart for Agenda Odonto. Built for a homelab setup, but nothing in it depends on that.

It runs web (gunicorn), Celery worker (`celery` queue), Celery AI worker (`ai` queue), Celery beat (one pod), messaging, the webapp (nginx), Redis, two CNPG Postgres clusters, a Job for Django migrations, an optional nightly backup CronJob, and `NetworkPolicy` rules.

## Prerequisites

- The [CloudNativePG](https://cloudnative-pg.io) operator (the chart creates `Cluster` resources).
- An ingress controller. Set `ingress.className` if it is not the cluster default.
- A StorageClass for the DB volumes. `postgres.storageClass` empty means the cluster default.
- The `appSecret` in the namespace (see below).

## Install order

The migration Job must run after the in-chart app DB is up.

- **Plain `helm install`**: the Job is a `post-install` hook (the DB is created by the same install) and a `pre-upgrade` hook after that. An init container waits until the DB accepts connections.

  The first Postgres start can take longer than Helm's 5-minute hook timeout, so give the first install more time:

  ```sh
  helm install agendaodonto deploy --timeout 10m
  ```

- **Works with ArgoCD too**: DBs and Redis are sync wave -1. The Job is a `Sync` hook in wave 0. Web, worker, worker-ai and beat are wave 1, so new code starts only after migrations pass.

## Render locally

```sh
helm lint deploy
helm template agendaodonto deploy
```

Use `agendaodonto` as the release name so resource names are short (`agendaodonto-web`, `agendaodonto-messaging`, ...).

## Image tag

All images share one tag: `image.tag` in `deploy/values.yaml`. On every merge to `main`, the release workflow sets it to the release version `YYYY-MM-DD.N` (UTC date, N counts that day's releases), e.g. `2026-12-06.2`. The same version is the git tag and the GitHub Release. Images are also tagged `sha-<7 chars>` and `latest`.

## Secrets and data

Create this one yourself:

- `appSecret` (`agendaodonto-secrets`): keys `django-secret-key`, `service-token`, `messaging-token`, and optional `ai-api-key`, `card-photos-s3-access-key-id`, `card-photos-s3-secret-access-key`.

```sh
kubectl create secret generic agendaodonto-secrets \
  --from-literal=django-secret-key="$(openssl rand -hex 32)" \
  --from-literal=service-token="$(openssl rand -hex 32)" \
  --from-literal=messaging-token="$(openssl rand -hex 32)"
```

The chart creates the rest:

- CNPG cluster `app-db`: uses the CNPG operator's default image, which ships `pgvector`; `postgres.app.imageName` overrides it (on an existing cluster, use a tag with the same Postgres major or higher, because CNPG rejects a downgrade, e.g. from 18 to 16); the operator writes secret `app-db-app` (`username`, `password`) and Service `app-db-rw`.
- CNPG cluster `messaging-db`: the operator writes secret `messaging-db-app` (`uri`).
- Redis Deployment and Service `redis`: Celery broker only, no volume. Queued tasks are lost on restart. A plain Deployment, so no Redis operator is needed.

`postgres.inheritedLabels` are copied onto everything CNPG creates, the DB volumes included. Use it for storage-specific labels, e.g. Longhorn recurring backups:

```yaml
postgres:
  inheritedLabels:
    recurring-job.longhorn.io/source: enabled
    recurring-job-group.longhorn.io/backup: enabled
```

`app-db` creates the `vector` extension at bootstrap, as superuser, because the app role cannot. A cluster created before that needs it once: `kubectl cnpg psql app-db -- -d agendaodonto -c 'CREATE EXTENSION IF NOT EXISTS vector;'`. Otherwise the migration job fails.

## Lockdown

Django trusts the `Remote-Email` header from the auth proxy, so anyone who reaches it directly has full access. With `lockdown.enabled` (default `true`):

- `web` accepts traffic only from the ingress controller (`lockdown.ingressController`: namespace plus pod labels, Traefik in `kube-system` by default) and from messaging.
- `messaging` accepts traffic only from `web`, `worker` and `worker-ai`.

Kubelet probes still work: they come from the node, which the k3s NetworkPolicy controller allows. Check it from another pod: `kubectl -n agendaodonto run np-test --rm -it --image=busybox -- wget -T 3 -qO- http://agendaodonto-web:8000/health/` must time out. Same for `http://agendaodonto-messaging:3000/health`.

## Placement

`nodeSelector` and `affinity` apply to every pod. The CNPG DB pods take `nodeSelector` and `affinity.nodeAffinity` only.

## Health checks

No auth, for monitors such as Uptime Kuma:

- `/health/`: Django and its DB. 200 or 503.
- `/health/whatsapp/`: 200 only while WhatsApp is paired; 503 with the state (`qr`, `connecting`) or `messaging unavailable` / `messaging error`.

The lockdown blocks monitors inside the cluster, so check these through the ingress. If the ingress has forward auth, add a route for `/health/` that skips it and strips the identity headers (`Remote-Email`, ...). Never open `web` to the monitor's namespace: that brings back the header bypass.

## Backups

`backup.enabled: true` adds a nightly CronJob (`backup.schedule`, 02:30 São Paulo by default). It streams `pg_dump --format=custom` of both DBs into a restic repository (encrypted), then runs `restic forget` with `backup.forgetArgs` (30 daily, 12 monthly, yearly forever) and `--prune`. A dump that fails leaves no snapshot.

It needs a secret `backup.secret` (`agendaodonto-backup`) with keys `restic-repository` (e.g. `s3:https://s3.us-east-005.backblazeb2.com/<bucket>/agendaodonto`), `restic-password`, `aws-access-key-id`, `aws-secret-access-key`, and optional `kuma-push-token`. With a token, each run pushes to an Uptime Kuma push monitor: `up`, or `down` with the failed steps. Give the monitor a heartbeat of about 25 hours.

Use a repository of its own: `--prune` locks the whole repository.

Run one now:

```sh
kubectl create job backup-manual-$(date +%s) --from=cronjob/agendaodonto-backup
```

Restore a DB (here into a scratch DB; use `--clean` to overwrite):

```sh
restic snapshots --host agendaodonto --tag app-db
restic dump <snapshot> /app-db.dump > app-db.dump
pg_restore --no-owner --no-acl -d <database-url> app-db.dump
```

## AI

AI starts disabled when `ai.baseUrl` is empty. To point backend pods at an internal OpenAI-compatible service, set `ai.baseUrl` and at least `ai.models.default` (per-slot overrides: `replies`, `extraction`, `vision`, `assistant`; plus `embeddings`, which has no fallback to `default`), and optionally add key `ai-api-key` to `appSecret`. An AI service outside the cluster also needs an entry in `ai.networkPolicy.externalAi` (`cidr` and `port`), or the backend egress policy blocks it.

- **Dedicated worker**: `worker-ai` consumes only the `ai` queue (`backend.workerAi.concurrency`, default `1`); `worker` consumes only `celery` so background AI jobs never delay Reminders.
- **NetworkPolicy**: enabled by default (`ai.networkPolicy.enabled: true`). Only `web`, `worker`, and `worker-ai` may reach `ai.namespace` (default `ai`); `messaging`, `webapp`, `beat`, `migrate`, `redis`, and both Postgres clusters are restricted to their required traffic and blocked from internal AI services. CNPG DB pods also allow TCP `ai.networkPolicy.kubeApiPort` (default `6443` for k3s; `443` on some managed clusters) for the Kubernetes API server — optionally set `ai.networkPolicy.kubeApiCidrs` to scope that rule strictly to control-plane IPs.

## Card photos

Insurance card photos go to a private S3 bucket on the cluster's Garage. Card capture is off while `cardPhotos.endpoint` is empty.

To turn it on, create the bucket (`cardPhotos.bucket`, default `agendaodonto-card-photos`) and a Garage key with read/write access to it, add the key to `appSecret` as `card-photos-s3-access-key-id` and `card-photos-s3-secret-access-key`, and set `cardPhotos.endpoint` (e.g. `http://garage.garage.svc.cluster.local:3900`). Only `web`, `worker` and `beat` get these settings.

With an endpoint set, a NetworkPolicy lets `web`, `worker` and `beat` reach TCP `cardPhotos.networkPolicy.port` (default `3900`) in namespace `cardPhotos.networkPolicy.namespace` (default `garage`). A Garage outside the cluster needs an entry in `cardPhotos.networkPolicy.external` (`cidr` and `port`).
