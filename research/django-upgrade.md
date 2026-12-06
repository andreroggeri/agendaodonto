# Django 3.2 → current LTS: upgrade path and dependency audit

Ticket: #193 (map #191). Researched 2026-11-28. Versions checked on PyPI and djangoproject.com that day.

## Answer

- **Target Django 5.2 LTS** (5.2.19 today). Security support until **April 2028**. Next LTS is 6.2 (April 2027, support to April 2030); plan a hop to it in 2027.
  Source: https://www.djangoproject.com/download/ (Supported Versions table).
- **Target Python 3.13.** Django 5.2 supports 3.10–3.14 ([5.2 release notes](https://docs.djangoproject.com/en/5.2/releases/5.2/)). Django 6.x requires ≥3.12 ([PyPI](https://pypi.org/pypi/Django/json)), so 3.13 carries over to 6.2. 3.14 works for Django, but several deps (django-model-utils, drf-yasg, requests-mock) do not list it yet.
- **PostgreSQL 14+ is required** by Django 5.2 ([databases docs](https://docs.djangoproject.com/en/5.2/ref/databases/)). `docker-compose.yml` uses `postgres:13.3`. Check the production DB version before upgrading.
- Of 23 runtime deps: **14 upgrade, 2 get replaced, 7 get dropped.** The code changes are small (about 10 spots, listed below).

## Dependency verdicts

"Used?" comes from grepping `backend/app` (migrations excluded unless noted).

| Package | Now | Verdict | Target | Why |
|---|---|---|---|---|
| Django | 3.2.20 | **Upgrade** | 5.2.x | 3.2 has been unsupported since April 2024. |
| djangorestframework | 3.14.0 | **Upgrade** | 3.18.x | 3.18 supports Django 5.2/6.0/6.1, Python ≥3.10. |
| djoser | 2.0.3 | **Upgrade** | 2.3.5 | Login/token endpoints (`app/urls.py`). Django 5.2 support since 2.3.2. 2.3.0 now also checks `AUTHENTICATION_BACKENDS` before issuing tokens (we use the default backend, so no impact). Single user: consider disabling the public sign-up/activation routes. [changelog](https://github.com/sunscrapers/djoser/blob/master/CHANGELOG.rst) |
| django-filter | 21.1 | **Upgrade** | 26.x | Used as default DRF filter backend. 26.x needs Django ≥5.2 and Python ≥3.11. |
| django-cors-headers | 3.13.0 | **Upgrade** | 4.9.x | Old setting names (`CORS_ORIGIN_WHITELIST`, `CORS_ORIGIN_ALLOW_ALL`) still work as aliases; rename them anyway. [changelog](https://github.com/adamchainz/django-cors-headers/blob/main/CHANGELOG.rst) |
| django-model-utils | 4.2.0 | **Upgrade** | 5.0.0 | Only `TimeStampedModel` is used (6 models). It can't be dropped cheaply because 5 migrations import `model_utils.fields`. 5.0.0 classifiers stop at Django 5.1. Formal 5.2 support is merged but unreleased ([CHANGES.rst](https://github.com/jazzband/django-model-utils/blob/master/CHANGES.rst)). `TimeStampedModel` is trivial, so the risk is low. Run the tests to confirm. |
| whitenoise | 5.0.1 | **Upgrade** | 6.12.x | Move `STATICFILES_STORAGE` to `STORAGES` (see breaking changes). |
| gunicorn | 20.0.4 | **Upgrade** | latest (27.x) | No code impact. |
| dj-database-url | 0.5.0 | **Upgrade** | 3.x | Used in all settings files. Same `config()` API. |
| requests | 2.22.0 | **Upgrade** | 2.34.x | Used by the dental plan services (Amil, Interodonto) and the WhatsApp notifier. |
| python-dateutil | 2.8.2 | **Upgrade** | latest | `relativedelta` in `views/schedule.py`. |
| celery | 5.3.1 | **Upgrade** (for now) | 5.7.x | Runs the reminder task (`send_message`, ETA one day before) and the dental plan tasks. Keep it until the notification ticket decides if reminders stay. If they go, Celery + RabbitMQ can likely be removed. Django 6.0's built-in Tasks API only ships dev/test backends ([docs](https://docs.djangoproject.com/en/6.0/topics/tasks/)), so it is not a drop-in replacement on 5.2. |
| django-celery-results | 2.5.1 | **Upgrade** (with Celery) | 2.6.0 | Lists Django 5.2. Drop it together with Celery if Celery goes. |
| psycopg2 | 2.9.6 | **Replace** with `psycopg[binary]` 3.x | 3.3.x | Django recommends psycopg 3 and says psycopg2 support "is likely to be deprecated" ([docs](https://docs.djangoproject.com/en/5.2/ref/databases/)). No `ENGINE` change needed. |
| drf-yasg | 1.21.4 | **Replace** with `drf-spectacular` | 0.30.x | drf-yasg is Swagger 2.0 only and its own README points new projects to drf-spectacular ([README](https://github.com/axnsan12/drf-yasg)). It does not list Django 6.x, which would block the 6.2 LTS hop. drf-spectacular emits OpenAPI 3, which the React app can use to generate a typed client. Only `app/urls.py` touches it. |
| pydantic | 1.10.2 | **Upgrade** | 2.14.x | 4 small response models in `service/dental_plan/response_types/`. One real break (see below). |
| pytz | 2022.6 | **Drop**, use `zoneinfo` | — | Django 5.0 removed pytz support ([5.0 notes](https://docs.djangoproject.com/en/5.0/releases/5.0/)). Used in `settings/default.py` (`TZ`), `generate_test_data.py` and tests. |
| django-guardian | 2.4.0 | **Drop** | — | Not in `INSTALLED_APPS`, not imported anywhere, no migrations. Access is already scoped in `get_queryset`. Dead dependency. |
| pyfcm | 1.4.7 | **Drop** | — | Only used by the SMS-via-FCM notifier (`service/notification/sms.py`) and its tests. pyfcm 1.x calls the legacy FCM API that Google retired in June 2024 (see the pyfcm README); it can't work today anyway. |
| django-crispy-forms | 1.14.0 | **Drop** | — | In `INSTALLED_APPS`, but no template uses it. API-only backend. |
| bcrypt | 4.0.1 | **Drop** | — | Not imported. No `PASSWORD_HASHERS` setting, so Django uses PBKDF2. |
| six | 1.12.0 | **Drop** | — | Not imported. Python 2 shim. |
| python-dotenv | 0.21.1 | **Drop** | — | Not imported. |

Test deps (`requirements-test.txt`):

| Package | Verdict | Why |
|---|---|---|
| coverage 6.5.0 | Upgrade to 7.x | No impact. |
| faker 4.1.2 | Upgrade to latest | Used in `tests/utils/data.py` and test data generation. |
| requests-mock 1.7.0 | Upgrade to 1.12.x, or drop | Only used by the 2 FCM tests in `tests/schedule.py`. If FCM goes, those tests go and so can this package. |

## Breaking changes that hit this code (confirmed by grep)

1. **`django.conf.urls.url()` was removed in Django 4.0** ([4.0 notes](https://docs.djangoproject.com/en/4.0/releases/4.0/)). Used in `app/urls.py`, `app/schedule/urls.py`, `app/finance/urls.py`. Fix: `re_path()` (mechanical), or `path()`.
2. **pytz support was removed in Django 5.0.** `settings.TZ = pytz.timezone(...)` is used in `serializers/schedule.py` (`astimezone(settings.TZ).replace(...)`) and in tests. Fix: `zoneinfo.ZoneInfo("America/Sao_Paulo")`. Side benefit: tests in `tests/dental_plan.py` pass `tzinfo=pytz.timezone(...)` into `datetime(...)`. With pytz that gives the old LMT offset (-03:06), not -03:00. zoneinfo gives the correct offset, so expected values in those tests may shift.
3. **`STATICFILES_STORAGE` was removed in Django 5.1** ([5.1 notes](https://docs.djangoproject.com/en/5.1/releases/5.1/)). In `settings/default.py`. Fix: `STORAGES = {"default": {...FileSystemStorage}, "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"}}`.
4. **`USE_L10N` was removed in Django 5.0.** In `settings/default.py`. Delete the line.
5. **`DEFAULT_AUTO_FIELD` is unset.** Since 3.2 every model emits warning W042. Set `DEFAULT_AUTO_FIELD = "django.db.models.AutoField"` to keep the current integer PKs and avoid a migration.
6. **Pydantic v2: `Optional[X]` without a default is now required.** `DentalPlanCardData.birth_date` and `.age` are `Optional[...]` with no default. `AmilFakeService` omits `age` and the Interodonto fake omits `birth_date`, so both raise `ValidationError` on v2. Fix: `birth_date: Optional[datetime.date] = None`, `age: Optional[int] = None`. `Field(..., alias=...)` with `**dict` construction from API JSON keeps working.
7. **PostgreSQL 13 is unsupported** (5.1 needs 13+, 5.2 needs 14+). Upgrade the dev compose image and check prod.
8. **Dead settings:** `JWT_AUTH` in `dev.py`/`test.py` (nothing reads it), `FIREBASE_TOKEN`, `SMS_TIMEOUT`, and `MESSAGE_CLASS` defaulting to the FCM `SMS` class. Remove them when FCM goes, and make the default notifier `Whatsapp` or `FakeSMS`.
9. **Python version is pinned in 3 places:** `backend/Dockerfile` (3.10), `dependencies/Dockerfile-worker` (3.8), `.github/workflows/backend-pull-request.yml` (3.8, `setup-python@v1`). Bump all to 3.13.

Not hit (checked): `ugettext`, `force_text`, `NullBooleanField`, postgres `JSONField`, `index_together`, `default_app_config`, `is_dst`, `assertQuerysetEqual`. The `UnaccentExtension` migration (0009) still works.

## Ordered upgrade path

Go one LTS at a time so deprecation warnings show what breaks next. Run `python -Wa manage.py test` at each step.

1. **Clean up first (still on Django 3.2 / Python 3.10).** Remove django-guardian, pyfcm (plus `sms.py` and its 2 tests), crispy-forms, bcrypt, six, python-dotenv, and the dead settings. Set `DEFAULT_AUTO_FIELD`. Switch `url()` → `re_path()`. Replace pytz with zoneinfo. Tests green.
2. **Python 3.12 + Django 4.2** with DRF 3.16+, djoser 2.3.x, django-filter 24.x, cors-headers 4.x, whitenoise 6.x, model-utils 5.0, celery 5.4+, psycopg 3. Move to `STORAGES` (works from 4.2 on). Fix all warnings. Django 4.2 doesn't support Python 3.13, which is why this step uses 3.12.
3. **PostgreSQL 14+** (dev compose and prod). Do it before step 4.
4. **Python 3.13 + Django 5.2 LTS.** Bump the rest to latest (django-filter 26, DRF 3.18, celery 5.7, gunicorn, requests, etc.). Remove `USE_L10N`.
5. **Pydantic 1 → 2.** Add the `= None` defaults. Can happen at any step.
6. **drf-yasg → drf-spectacular.** Swap the 3 schema routes in `app/urls.py`. Do this before the React client generator needs the schema.
7. **Later (2027):** hop to Django 6.2 LTS. Nothing found today blocks it once drf-yasg is gone.

## What André needs to decide or check

- **Production PostgreSQL version.** If it's below 14, a DB upgrade comes before Django 5.2.
- **Celery's fate** belongs to the notification ticket, not this one. This plan keeps it and upgrades it.
