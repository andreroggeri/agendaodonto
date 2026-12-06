# Backend type checking: ty, Pyright, mypy or Pyrefly?

Research for issue #292. Researched 2026-12-05 by Claude (AI agent) on André's behalf.

All numbers below come from real runs on `apps/backend` (68 Python files, about 4,200 lines without migrations) on 2026-12-05. Nothing in the repo was changed to run them: each checker ran from `uvx` or a scratch virtualenv, with config passed on the command line or from a file outside the repo.

## Short answer

- **Fit: yes.** ty is a good fit, with known gaps (below).
- **Recommended checker: ty**, with `django-types` and `celery-types` as dev dependencies. It had the fewest false positives (2 of 7 findings), runs in under 0.1 s, and was the only checker that typed `appointment.patient_id` correctly without extra code.
- **It already found a real bug.** `manage.py verify_legacy_import` crashes before doing anything, because its `check()` method overrides Django's `BaseCommand.check()`. The README tells you to run exactly that command. The tests miss it because `call_command` skips system checks. ty, Pyright, Pyrefly and mypy (with `check_untyped_defs`) all flag it.
- **Start at ty's default rules.** Fix the 7 findings in the PR that adds ty. No baseline file needed.
- **Tighten in small PRs:** turn on return type inference, then annotate one Django app per PR, then switch on stricter rules one at a time. Each step is well under 500 lines and 19 files.
- **Main gaps of ty today:** it does not know reverse relations (`patient.appointments`), it does not check field names in `filter()` / `create()`, and it treats untyped DRF code as unknown (no error). mypy + `django-stubs` covers more of the ORM, but it is slower, needs Django settings to load, and checks nothing inside our unannotated functions unless told to.

## 1. What was run

| Checker | Version | Stubs | Mode |
|---|---|---|---|
| ty | 1.2.0 (2026-12-05) | `django-types` 0.25.0 | default rules |
| Pyright | 1.1.414 | `django-types` 0.25.0 | CLI default (`standard`) |
| mypy | 2.4.1 | `django-stubs` 6.1.3 + `djangorestframework-stubs` 3.18.2, both plugins on, `django_settings_module = config.settings_test` | default, then `--check-untyped-defs`, then `--strict` |
| Pyrefly | 1.5.2 | `django-stubs` 6.1.3 (its docs require it), and `django-types` for comparison | presets `basic`, `default`, `strict` |

ty 1.2.0 is the latest release, two minor versions after 1.0.0 ([releases](https://github.com/astral-sh/ty/releases)). Versions of the others: [Pyright releases](https://github.com/microsoft/pyright/releases), [mypy on PyPI](https://pypi.org/project/mypy/), [Pyrefly releases](https://github.com/facebook/pyrefly/releases), [django-stubs](https://github.com/typeddjango/django-stubs), [django-types](https://github.com/sbdchd/django-types).

To reproduce the ty run before the rollout, point ty at an environment that has the project deps **and** `django-types`, for example a scratch venv: `uv venv /tmp/tyenv && uv pip install --python /tmp/tyenv -r <(uv export --frozen --all-groups --no-hashes) django-types celery-types`, then `uvx ty@1.2.0 check --python /tmp/tyenv`. Do not use `uv run --with django-types ty check`: ty then picks the project `.venv`, which has no `django-types`, and reports about 106 false errors on `Model.objects`. After the rollout `django-types` is a dev dependency, so plain `uv run ty check` is correct.

One fact shapes every result: **only 4 of our 90 non-test functions have type annotations.** So most checking depends on what each tool infers on its own.

## 2. Results on our code

| Checker and mode | Findings | Real bugs | Annotation gaps | False positives | Time (cold) |
|---|---|---|---|---|---|
| **ty, default** | **7** | 3 | 2 | 2 | **0.09 s** |
| ty, `return-type-inference = "always"` | 17 | 3 | 6 | 8 | 0.09 s |
| ty, every rule on (`all = "error"`) | 54 | - | - | - | 0.09 s |
| Pyright, standard | 28 | 3 | 7 | 18 | 2.1 s |
| Pyright, strict | 2,120 | - | - | - | about 2 s |
| mypy, default | 3 | 0 | 0 | 1 (+2 missing stubs) | 7.6 s (0.9 s cached) |
| mypy, `--check-untyped-defs` | 17 | 2 | 10 | 3 (+2 missing stubs) | not timed (cached run) |
| mypy, `--strict` | 794 | - | - | - | not timed (cached run) |
| Pyrefly, `basic` (its default with no config) | 0 | 0 | 0 | 0 | 0.13 s |
| Pyrefly, `default`, `django-stubs` | 28 | 2 | 7 | 19 | 0.12 s |
| Pyrefly, `default`, `django-types` | 107 | 2 | - | 100+ | 0.13 s |

"Real bug" counts the `check()` crash, the `max_length` that can be `None`, and an import that only works by accident (see section 3). Strict modes were not classified: they are almost all "add an annotation" errors (mypy: 749 of 794 are `no-untyped-def` / `no-untyped-call`; Pyright: about 2,000 `reportUnknown*` / `reportMissingParameterType`).

What the counts mean:

- **ty** checks inside unannotated functions, but treats unannotated parameters and DRF internals as unknown, so it stays quiet where it can't be sure. That is why the count is low and the false-positive rate is low.
- **mypy by default skips the body of any function without annotations** ([docs](https://mypy.readthedocs.io/en/stable/config_file.html#confval-check_untyped_defs)). With 4% of functions annotated, the default run is nearly blind. It must run with `check_untyped_defs = true` to be useful here.
- **Pyright with `django-types`** misses `<field>_id` and reverse relations. The `django-types` README says to declare those by hand ([README](https://github.com/sbdchd/django-types)). Pyright also reads DRF's untyped source and infers `NoReturn`/`Never` for `ModelViewSet.get_object()` and `get_queryset()`, which marks the code after them as unreachable and hides errors there.
- **Pyrefly** shows nothing until configured (its `basic` preset). With `django-stubs` it works; with `django-types` every `Model.objects` call fails (100 errors), so it is tied to `django-stubs`.

## 3. Error samples, classified

All distinct findings from the default runs (ty default, Pyright standard, mypy `--check-untyped-defs`, Pyrefly `default` + `django-stubs`). A tick means the checker reported it.

| # | Where | ty | Pyright | mypy | Pyrefly | Class | Why |
|---|---|---|---|---|---|---|---|
| 1 | `core/management/commands/verify_legacy_import.py:70` | ✓ | ✓ | ✓ | ✓ | **Real bug** | `check(label, expected, actual)` replaces `BaseCommand.check()`. Django calls `self.check()` before `handle()`, so `manage.py verify_legacy_import` raises `TypeError: Command.check() missing 3 required positional arguments`. Confirmed by running it. |
| 2 | `core/auth.py:40` | ✓ | ✓ | ✓ | | Real, latent | `len(email) > max_length`, and `max_length` is `int \| None`. Fine with Django's default user (150), but a `TypeError` if the username field ever has no limit. |
| 3 | `tests/test_legacy_import.py:86` | ✓ | ✓ | | ✓ | Real, minor | Uses `psycopg.conninfo` without importing it; works only because another import loads it. |
| 4 | `reminders/services.py:19, 37` | ✓ | ✓ | ✓ | ✓ | Annotation gap | Passes `list[Reminder]` where `list[ReminderLike]` is expected. `list` is invariant; `Sequence[ReminderLike]` fixes it. |
| 5 | `reminders/services.py:75` | (✓) | ✓ | | ✓ | Annotation gap | `change.before.pk`: the `ReminderLike` protocol has no `pk`, and `before` may be `None`. |
| 6 | `core/legacy_import.py:190, 201` | | | ✓ | | Annotation gap | Empty `dict` / counter needs an annotation. |
| 7 | `core/auth.py:35` | | | ✓ | ✓ | Annotation gap | `get_field()` returns `Field \| ForeignObjectRel`; only `Field` has `max_length`. |
| 8 | `tests/test_legacy_import.py:87` | | | ✓ | | Annotation gap | `settings.DATABASES[...]` values are `object`; needs a cast. |
| 9 | `tests/test_legacy_import.py:146-153` | (✓) | ✓ | | ✓ | Annotation gap (tests) | `ana.dental_plan.name` where `dental_plan` is nullable. Correct in the test, but the checker can't know. |
| 10 | `core/auth.py:71` | ✓ | ✓ | ✓ | | False positive | `authenticate(self, request, remote_user)` is the normal `RemoteUserBackend` pattern; the stubs declare `**kwargs`. |
| 11 | `core/legacy_import.py:62` | ✓ | ✓ | | | False positive | `psycopg.connect(url, row_factory=dict_row)` is psycopg's documented usage; the overload match fails. |
| 12 | `reminders/services.py:33` | | ✓ | | ✓ | False positive | `reminder.appointment_id` exists at runtime; the stubs don't create `_id` attributes. ty does. |
| 13 | `tests/test_appointments.py:96, 123`, `tests/test_reminders.py:412` | | ✓ | | ✓ | False positive | Same: `appointment.patient_id`. |
| 14 | `tests/test_legacy_import.py:147-169` | (✓) | ✓ | | ✓ | False positive | `patient.appointments` reverse relation (`related_name`) not known. Only mypy's plugin knows it. |
| 15 | `reminders/services.py:37, 63` | | ✓ | | ✓ | False positive | Model not accepted as `AppointmentLike` / `ReminderLike`, a knock-on from #12. |
| 16 | `core/auth.py:64, 109` | | ✓ | | | False positive | `authenticate_header` override: Pyright infers DRF's base returns `None` from untyped source. |
| 17 | `reminders/planning.py:121-122` | | ✓ | | | False positive | `dict.fromkeys(PREVIEW_BUCKETS, 0)` inferred with literal keys, then `counts[bucket]` with a `str` is rejected. |
| 18 | `config/urls.py:26` | | | ✓ | | False positive | A list mixing `path(..., view)` and `path(..., include(...))` is joined to `list[object]`. |
| 19 | `tests/test_auth.py:25-45` (7) | | | | ✓ | False positive | `get_user_model()` returns `AbstractBaseUser`, which has no `username`/`email`. |
| 20 | `patients/filters.py:3`, `appointments/filters.py:1` | | | ✓ | | Config | No stubs for `django-filter`; needs `ignore_missing_imports`. |
| 21 | `verify_legacy_import.py:37` | (✓) | | | | False positive | With return inference on, ty says `self.check(...)` is always `None`; a knock-on from #1. Goes away when #1 is fixed. |

(✓) = only with ty's `return-type-inference = "always"`.

Extra stubs tried with ty: `djangorestframework-types` 0.9.0 added 5 false positives (each `class Meta` in a `ModelSerializer` reported as an invalid override) and no real findings. `celery-types` 0.26.0 added no findings on our code.

## 4. How each handles Django, DRF and Celery

Checked with a probe file of `reveal_type()` calls on our own models, outside the repo.

| Case | ty + django-types | Pyright + django-types | mypy + django-stubs | Pyrefly + django-stubs |
|---|---|---|---|---|
| Field types (`start` is `datetime`, `sent_at` is `datetime \| None`) | ✓ | ✓ | ✓ | ✓ |
| Forward FK (`appointment.patient` is `Patient`) | ✓ | ✓ | ✓ | ✓ |
| `appointment.patient_id` | ✓ `int` | ✗ error | ✓ `int` | ✗ error (docs say supported; failed with django-stubs 6.1.3) |
| Reverse relation (`appointment.reminders`) | ✗ error | ✗ error | ✓ `RelatedManager[Reminder]` | same module only |
| Custom manager (`ReminderRule.objects` is `LiveRuleManager`) | ✓ | ✓ | ✓ (generic) | ✓ |
| `filter(nope=1)` field names | not checked | not checked | ✓ error | not checked |
| `create(start=1, status=None)` values | not checked | not checked | ✓ error | not checked |
| Assigning `"x"` to an int field | ✓ error | ✓ error | not reported | not reported |
| `values_list("name", flat=True)` | `QuerySet[Patient, Any]` | same | `QuerySet[Patient, str]` | same as ty |
| DRF `serializer.validated_data`, `viewset.get_object()` | unknown (silent) | odd unions, `NoReturn` | `Any` | unknown |
| Celery `@shared_task` with `celery-types` | ✓ `.delay("x")` caught | ✓ | ✓ | ✓ |
| Celery without `celery-types` | unknown (silent) | - | - | - |

Notes:

- **Celery:** the backend has no tasks yet, only the app in `config/celery.py`. The table uses a sample task. Every checker handles tasks well once `celery-types` is installed, so add it from day one.
- **DRF:** no checker gives useful serializer types. DRF has no inline types; stubs only exist for mypy (`djangorestframework-stubs`) or as the young `djangorestframework-types`. Our serializers are mostly declarative, so the loss is small. Typed code in `services.py` and `planning.py` matters more.
- **mypy's plugin** is the most Django-aware (reverse relations, lookups, `create()` arguments, `annotate()` types). The cost: it imports Django settings on every run, it is 80x slower than ty here, and it needs `check_untyped_defs` to look inside our functions.

## 5. The ty 1.0 claims in the issue

| Claim | Verdict | Source |
|---|---|---|
| ty 1.0 shipped on 2026-12-01 | **Confirmed.** Release notes: "Released on 2026-12-01", "first stable release". Current version is 1.2.0 (2026-12-05). | [ty 1.0.0 release](https://github.com/astral-sh/ty/releases/tag/1.0.0), [ty 1.0 blog post](https://astral.sh/blog/ty-1.0) |
| Built-in Django support | **Confirmed.** Listed in the 1.0 highlights. | [ty 1.0.0 release](https://github.com/astral-sh/ty/releases/tag/1.0.0) |
| It needs `django-types`, not `django-stubs` | **Confirmed.** The docs require `django-types`; `django-stubs` support is "planned"; use `django-types` only to avoid conflicting stubs. | [ty Django docs](https://docs.astral.sh/ty/features/third-party/django/) |
| (Implied) it covers the ORM fully | **Not true today.** The docs list as not supported: reverse relations, field names in queries and constructors, string model references without an explicit annotation. Matches what we saw. | [ty Django docs](https://docs.astral.sh/ty/features/third-party/django/) |
| (Not in the issue) DRF or Celery support | **Not mentioned anywhere** by Astral. Only Pydantic, Django, attrs and pytest have built-in support. | [ty 1.0.0 release](https://github.com/astral-sh/ty/releases/tag/1.0.0) |

Other facts that matter for the rollout:

- **Versioning:** "Patch releases will be limited to bug fixes. Minor releases may include changes to type-checking behavior that introduce new type errors." So pin to a minor version and bump it on purpose. [ty 1.0.0 release](https://github.com/astral-sh/ty/releases/tag/1.0.0), [versioning policy](https://docs.astral.sh/ty/reference/versioning/)
- **Warnings fail CI by default** (`terminal.error-on-warning` defaults to true). [config reference](https://docs.astral.sh/ty/reference/configuration/)
- **Baselines are preview** ("file format may change"); return type inference is off by default. [config reference](https://docs.astral.sh/ty/reference/configuration/)
- 1.1.0 added more Django work (`pk` assignment checks, `_id` with `to_field`, model completions). [ty 1.1.0 release](https://github.com/astral-sh/ty/releases/tag/1.1.0)
- Not verified: Astral's speed numbers (1.46x faster than Pyrefly, 24x median speedup at OpenAI) are their own benchmarks. On our small code base both ty and Pyrefly finish in about 0.1 s, so speed is not a deciding factor between them.

## 6. Recommendation

**ty**, because on this code base it:

1. found the same real bugs as the others,
2. had the fewest false positives (2 of 7, against 18 of 28 for Pyright and 19 of 28 for Pyrefly),
3. needs no Django settings to run, and no plugin,
4. understands `_id` fields, which our code uses (`reminder.appointment_id`, tests),
5. is fast enough to also run in the editor (VS Code extension, language server).

Why not the others:

- **mypy + django-stubs:** best ORM coverage, so it is the runner-up. But it is the slowest, the Django plugin must import settings (env vars), and its default mode ignores our unannotated code. Pick it instead only if checking `filter()` field names and reverse relations matters more than speed and noise.
- **Pyright + django-types:** most false positives on Django code (`_id`, reverse relations, DRF inferred as `NoReturn`).
- **Pyrefly:** close to ty in speed, but needs `django-stubs`, and its `_id` support did not work in our run.

Accepted gaps with ty: reverse relations need a declaration under `TYPE_CHECKING` (as the `django-types` README shows), query field names stay unchecked, and DRF stays unknown. Revisit when ty ships `django-stubs` support.

## 7. Starting config (proposal only, not applied)

In `apps/backend/pyproject.toml`:

```toml
[dependency-groups]
dev = [
    "pytest>=8.3",
    "pytest-django>=4.11",
    "responses>=0.26.3",
    "ty>=1.2,<1.3",           # minor bumps can add errors: bump on purpose
    "django-types>=0.25",
    "celery-types>=0.26",
]

[tool.ty.environment]
python-version = "3.13"

[tool.ty.src]
exclude = ["**/migrations/**"]
```

No `[tool.ty.rules]` section at first: the defaults are the right start, and warnings already fail CI. No baseline: there are only 7 findings, and baselines are preview.

CI step in `.github/workflows/backend-pull-request.yml`, after `uv sync --frozen`:

```yaml
      - name: Type check
        run: uv run ty check
```

`uv.lock` changes do not count toward the PR size limit.

## 8. Ratchet plan

Each step is one PR. Sizes are estimates from the counts above.

| Step | Change | Findings to fix | Estimated size |
|---|---|---|---|
| 1 | Add ty, stubs, config and CI step. Fix the 7 default findings: rename `check()` in `verify_legacy_import` (bug #1), guard `max_length` (#2), import `psycopg.conninfo` (#3), `Sequence` in `planning.py` (#4), plus a typed signature or one `# ty: ignore[...]` with a reason for #10 and #11. | 7 | ~40 lines, ~8 files |
| 2 | Turn on `[tool.ty.analysis] return-type-inference = "always"`. Declare reverse relations under `TYPE_CHECKING` on `Patient` and `Appointment`; add `pk` to `ReminderLike`. | 10 | ~40 lines, ~6 files |
| 3-7 | Annotate one Django app per PR (`reminders`, `appointments`, `patients`, `dental_plans`, `core`): parameters and return types of models, services, views, auth. About 90 functions in total; the biggest app is well under 200 lines of change. | new ones as found | 50-200 lines, under 10 files each |
| 8 | Turn on `missing-type-argument` (12 today, e.g. bare `list[dict]`). | 12 | ~30 lines |
| 9 | Set `[tool.ty.analysis] strict-generic-narrowing = true` (an analysis option, not a rule: putting it under `[tool.ty.rules]` gives an "Unknown rule" warning, which fails CI). Then turn on other strict rules one at a time if they find things. Leave `missing-override-decorator` (31 hits, style only) off unless André wants it. | - | small |
| Later | Tests: annotate fixtures and helpers per test file, only when touching them. Re-check DRF stubs and ty's `django-stubs` support at each ty minor bump. | - | - |

Rule of thumb for every step: if a rule or option produces more fixes than fit in one PR, enable it for some folders first with `[[tool.ty.overrides]]`, then widen it in the next PR.

## Open questions

- **Bug #1 is not fixed here** (research only). It belongs in the first ty PR, or in its own tiny PR if André wants it sooner.
- **`djangorestframework-types`:** left out because it only added false positives. Worth a re-test in a few ty releases.
- **Tests in scope:** included from the start, since they found the reverse-relation and `_id` cases. If test noise becomes a problem, an override can set test-only rules to `ignore` (not `warn`: warnings fail CI by default).
