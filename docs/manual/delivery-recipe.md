# Delivery Recipe — one enterprise module, end to end / 交付 recipe：一个企业模块，从头到尾

> The whole point of this file is that a **non-author** can copy each line and get the same readings, without asking the person who wrote it. Every step gives the command and an **observable** criterion — never "it should work". The worked example is the `asset-loans` delivery (office equipment checkout): `Business Spec → generate → governance acceptance → deploy`.
> **⚠ Know which job you are here for.** The worked example's artifacts (spec, module, hand-written layer, migration) are **already committed** in this checkout — so §1–§8 **reproduce and verify that delivery**. To deliver a **new** module from scratch, read **§10 first**: three of those steps become real work there instead of verification.
> 本文件的全部意义在于：**非作者**能逐行照抄、拿到同样的读数，**不必问作者**。每一步都给命令与**可观测**判据 —— 绝不写「应该会成功」。范例是 `asset-loans`（办公资产借用）那次交付：`Business Spec → 生成 → 治理验收 → 部署`。
> **⚠ 先分清你来干哪件事。** 范例的那些产物（规格、模块、手写层、迁移）在本检出里**已经提交** —— 所以 §1–§8 是**复现并核验那次交付**。要**从零交付一个新模块**，请**先读 §10**：那三步在那里是**真活**，不是核验。

---

## English

### 0. Prerequisites

```bash
git clone --recurse-submodules https://github.com/rain6fish/KeelBase.git && cd KeelBase
npm run prereqs        # the rest of this step, as one idempotent command (see the bullets)
# leave the LLM API keys empty in .env → the runtime falls back to the deterministic demo provider
```

- **`npm run prereqs` fills in every prerequisite the checks declare, and nothing else**: the contract submodule at the
  commit this checkout pins, `Server-NestJS` and `Web-Admin-Vue` dependencies, `Server-NestJS/.env` copied from
  `.env.example` when absent (an existing `.env` is never overwritten), and the sibling Java checkout cloned when it is
  not there. It builds nothing and runs no test. Measured on a bare clone: `check:all` **24/29 before, 29/29 after**.
- **It is idempotent and self-reporting.** A second run prints `nothing to do` and exits 0. A step it cannot complete
  stops the run and says which one, why, and what to run by hand — so a failure here is a prerequisite problem, not a
  broken tree.
- **The command never changes directory.** It finishes in the clone's root, so every step below can use
  repo-root-relative paths (`.keelbase/…`, `specs/…`, `scripts/…`). Doing these installs by hand instead is how §1 used
  to die with `Cannot find module …/Web-Admin-Vue/scripts/generator/business-spec.mjs`.
- Node **>= 22** (`Server-NestJS/package.json` → `engines`); the versions below were read on node 24.
- `--recurse-submodules` on the clone is now belt-and-braces: `prereqs` does the same initialisation. (`Server-NestJS/specs/protocol` is a submodule, and it must sit on **the pinned commit**, not merely exist — a checkout of the wrong commit quietly changes what `check:protocol-vectors` is comparing.)
- **The sibling `../KeelBase4J` clone is not optional.** `prereqs` clones it (`--depth 1`) when it is absent, reuses the copy you already have, and honours `$KEELBASE_JAVA_REPO`. Step 6's `check:java-vectors` compares this repo's protocol vectors against it and `check:coverage-gaps` compares its gate-coverage file; without the sibling both come back red — and that red is the missing prerequisite, not your delivery.
- No LLM key needed anywhere below; the demo provider drives the write tool from explicit `field=value` tokens.
- **Why step 5 exports secrets that steps 7–8 don't:** `.env.example` already carries usable `JWT_SECRET` / `JWT_REFRESH_SECRET` / `ENCRYPTION_KEY` values and leaves `ENCRYPTION_HMAC_KEY` empty **by design** (it falls back). Step 5 exports its own four so the migration run does not depend on whatever is in your `.env`; the runtime steps need nothing beyond the file.
- **Docker** (or a reachable PostgreSQL) is needed for one action only: `migration:consistency:pg` in step 5, which starts a throwaway `pgvector/pgvector:pg17` container.
- Never run the runtime/deploy steps against the shared `data/front.sqlite` — use a **copy** (`DB_PATH=...`).

### 1. Business Spec → module protocol

```bash
node scripts/generator/business-spec.mjs --in .keelbase/business-spec/asset-loans.json --check
node scripts/generator/business-spec.mjs --in .keelbase/business-spec/asset-loans.json --out specs/asset-loans.json
```

Criterion: both `exit 0`; the report lists **2 unmapped items** — the two business rules (`Rule 1` no double-loan of an asset still out; `Rule 2` due date within 30 days). `unmapped` is the **scope boundary**, not a failure.

### 2. Generate the module

```bash
# Reproducing this worked example: the module is ALREADY in the tree, so --force is not optional …
node scripts/keelbase-init.mjs --spec specs/asset-loans.json --force
# … and --force has just overwritten the hand-written layer from step 3. Put it back NOW — the next
# steps (4, 6, 7) check exactly those rules, so a tree left overwritten makes them fail.
# Restore the WHOLE tree, not just the module directory: `--force` also rewrites a few files
# outside it (see the paragraph after this block), and step 6 refuses a dirty tree.
git checkout -- .
git status --porcelain        # → no output
```

Criterion: `已生成 23 个文件` plus the wiring list. Its `CLAUDE.md` line reads `接线：CLAUDE.md` on a first generation, and `已存在：CLAUDE.md（幂等跳过）` when the wiring is already in place — the generator wires it idempotently, and **both wordings pass**.

**⚠ Generation is one-way, and this is the one step where that bites.** `--force` rewrites every generated
file — **including the hand-written layer**. In this reproduction path the layer is committed, so the
`git checkout` line above brings it back and the tree returns to clean; **do not skip it**. For a **new**
module (§10) there is no `--force` and nothing to restore: generate **once**, hand-write after, never
regenerate — and if you ever must, `git checkout` only helps if you committed the hand-written layer first.

After a `--force` run, `git status --porcelain` lists **two** paths — `asset_loans.service.ts` / `asset_loans.service.spec.ts`, the hand-written layer — and nothing else: the committed sample is already what this generator emits, so the provenance stays byte-identical on a re-run and no emitted file changes. (A tree whose sample was written by an older keelbase shows more: the provenance's `generatorVersion` / `generatedAt`, the two front-end pages, and `create-asset_loans.tool.ts` when its `status` predates the DTO's type default. Those belong to the generator, not to you — commit nothing at this step, and do not hand-fix them: regenerate with the current generator, which is what puts the sample back in step.) When the sample is in step, "which files went dirty" tells you exactly the hand-written layer.

### 3. Layer the declared hand-written rules

The thin protocol carries **shape, not rules** — so the `unmapped[]` items are written by hand in
`Server-NestJS/src/asset_loans/asset_loans.service.ts` (`create()`): Rule 2 refuses a missing or
out-of-window due date; Rule 1 refuses a second loan of a still-out `assetTag`. Their tests live in
`asset_loans.service.spec.ts`.

Because the service is hand-extended after generation, the module is listed in
`scripts/check-generated-samples.mjs`'s EXEMPT map **with its reason** — the same declared boundary
`followup_plans` already uses. A hand-written layer is **declared**, not silently dropped.

**⚠ This step is the one part a recipe cannot hand over.** The two rules are named above, but for
your own module *you* write them — they come from the business, not from the spec. The step is done
when every `unmapped[]` item from step 1 has a rule in `create()` and a test that fails without it
(the worked example's pair is in `asset_loans.service.spec.ts`).

### 4. Build and test

```bash
cd Server-NestJS && npm run build
npm test -- asset_loans     # the module's own suites
npm test                    # the whole suite
```

Criterion: build `0 error`; the module's own tests and the full suite are all green. Both totals
**grow as the repo does** — judge by the green run, never by the number, and read the counts off *your*
run. (One stable reading, for shape: the module's own **4 suites / 29 tests**.)

### 5. Migration for the new table

The generator does **not** emit a migration (a known boundary). Author a dual-dialect one
(`src/migrations/1842000000000-AddAssetLoans.ts`) and add `*AddAssetLoans*` to
`src/config/postgres-migrations.ts`. Then prove it on **both** dialects:

```bash
cd Server-NestJS
export JWT_SECRET=$(openssl rand -hex 32) JWT_REFRESH_SECRET=$(openssl rand -hex 32) \
       ENCRYPTION_KEY=$(openssl rand -hex 32) ENCRYPTION_HMAC_KEY=$(openssl rand -hex 32)
DB_PATH=./data/_recipe.sqlite npx typeorm-ts-node-commonjs migration:run      -d src/config/typeorm-data-source.ts
DB_PATH=./data/_recipe.sqlite npx typeorm-ts-node-commonjs migration:generate src/migrations/_recipe_check -d src/config/typeorm-data-source.ts
#   → must print: "No changes in database schema were found"
#     (typeorm exits 1 on that path — judge by the printed line, not by the exit code,
#      otherwise a `set -e` / `&&` chain stops on a success)
npm run migration:consistency:pg   # ⇒ [consistency:pg] PASS   (needs Docker or a reachable PostgreSQL)
rm -f src/migrations/*_recipe_check*
```

Criterion: sqlite regenerate = **No changes**; postgres = **PASS**. (The pg `PK_`/`IDX_` names are not
guessed — they are `"PK_" + sha1("<table>_id")[0:27]` and `"IDX_" + sha1("<table>_<col>")[0:26]`, the
algorithm `migration:consistency:pg` verifies.)

### 6. Static governance acceptance + cross-cutting gates

```bash
cd ..                                     # repo root
bash scripts/verify-consulting-to-build.sh .keelbase/business-spec/asset-loans.json   # needs a clean tree
npm run check:all
```

Criterion: the instrument prints `═══ S4+S5 全链路验收：PASS ═══` (23 files; the write tool carries
`requiresConfirmation=true` + `requireVerifiedEmail` and its unit test asserts the gate; the read tool
has no gate; the module is wired into `ai.module`); `check:all` is **all green** (its denominator grows
with the repo — 21 gates at this recipe's last read; judge by all-pass, not the number).

**A green `check:all` is the static half only.** Every run ends with a `not covered by this gate` /
`本门未覆盖` section: the unit suite, the e2e shards, lint, the Postgres migration consistency check and the
LLM-driven `run-adversarial.sh`, each with its command and the reason it is not here. Those are **still to
do**, not passed — treating the green table as their result is exactly the misreading this section exists
to prevent (2026-10-31 CTO weekly §13). The list is single-sourced in `scripts/gate-coverage.mjs`, and
`scripts/gate-coverage.test.mjs` fails when a verification script appears without it.

The instrument **regenerates the module with `--force` before it runs anything** — that is why it needs a
clean tree, and why it puts the touched paths back on exit. So the jest line it prints covers **the
generator's own output**, not the delivery tree's hand-written layer: it need not equal §4's number, and a
smaller count is not a missing test.

**⚠ Ordering.** `verify-consulting-to-build.sh` **refuses a dirty tree** (it writes files). So the
module and its hand-written layer must already be **committed** when you run it. In a brand-new
delivery, commit steps 1–5 first — configure `user.name` / `user.email`, and commit **locally**: this
checkout's `origin` is the public upstream and nothing in this recipe needs a push. In a clean
`git worktree` of this repo the module is already committed.

### 7. Runtime governance acceptance (deterministic demo provider)

```bash
cd Server-NestJS
DB_PATH=./data/_rt.sqlite PORT=3111 CACHE_ENABLED=false QUEUE_ENABLED=false \
  npm run start:dev > /tmp/_rt.log 2>&1 &
# Block until the API answers 200 — a reader who skips this runs the verifier against a dead port and
# reads a wall of red as "the delivery is broken". Nothing useful is printed before it is ready.
for i in $(seq 1 90); do
  curl -sf http://localhost:3111/api/v1/health >/dev/null && break
  sleep 1
done
curl -sf http://localhost:3111/api/v1/health >/dev/null \
  && echo "health 200 — ready" \
  || { echo "health never turned 200 in 90s — last log lines:"; tail -n 20 /tmp/_rt.log; }
cd ..
MODULE=asset_loans MARKER_FIELD=assetTag TITLE_MARKER=AI-verify-001 \
  TRIGGER_MSG='创建一笔资产借用 assetName=投影仪 assetTag=AI-verify-001 dueDate=2026-11-10 status=active' \
  BASE_URL=http://localhost:3111/api/v1 node scripts/verify-generated-module.mjs
```

Criterion: **12/12** — the verifier's own checklist, every line of it (confirmation gate (R3) →
approve → side effect `resultType=asset_loan` → row persisted → decision trace → both audit hash chains
`valid=true` → revoke → soft-deleted). That denominator is the verifier's own selection, like step 6's
instrument — green is the criterion.

**The port is a parameter here too** (exactly as in step 8): `3111` is a default, not part of any criterion —
check it first (`netstat -ano | grep :3111`) and if it is taken pick any free port, changing `PORT` **and** `BASE_URL`
together. On a busy machine the literal line shows up as `health` never turning green, which reads like a broken
delivery and is not one.

Stop the server once this step is done — started as `npm run start:dev &` it can leave the port
listening, and a leftover listener makes the *next* run fail for a reason unrelated to your delivery
(`netstat -ano | grep :3111`, then kill that PID). **Under `--watch` the listener is not the only
process**: `nest start --watch` keeps a watchdog above the listener, so `taskkill //PID <listener-pid>
//T //F` kills only the listener — the watchdog survives and rebuilds on your next content change
under `src/`, bringing the port back on a fresh PID within seconds (measured 2026-10-28: left alone
for 150 s the port stays dead, but one content change and it is listening again 5 s later; a bare
`touch` does not count). The watchdog is not the listener's direct parent either — the chain is
listener → `cmd.exe /d /s /c "node …\dist\main"` → `nest start --watch`, i.e. two hops up. Walk
`ParentProcessId` from the netstat PID and kill the watch process itself, or match `start --watch` in
the command lines against your own clone path — otherwise the port returns the moment you edit a file.

Then hit the hand-written rules over HTTP (login as `alex`, then four POSTs to `/api/v1/asset_loans`):

```bash
BASE=http://localhost:3111/api/v1
BODY='{"assetName":"投影仪","assetTag":"TAG-RL-001","dueDate":"2026-11-10","status":"active"}'
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"alex","password":"Alex@2026$Demo"}' \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.accessToken))')
post() { curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/asset_loans \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$1"; }

post "$BODY"                                            # → 201  baseline create
post "$BODY"                                            # → 409  Rule 1: same assetTag still out
post "${BODY/2026-11-10/2027-06-10}"                    # → 400  Rule 2: due date ~8 months out
post '{"assetName":"投影仪","assetTag":"TAG-RL-002","status":"active"}'   # → 400  Rule 2: no due date
```

Every body carries `status` on purpose: `status` is an `enum` and the spec gives it **no** explicit
`required` — but `string` / `enum` are required **by the type default** in the generated DTO, so a
body without it is rejected with `400` **before** any hand-written rule runs, *including* the case
that should be `201`. The default table (`docs/module-protocol.md`):

| field type | default |
|---|---|
| `string` / `enum` | **required** (column `NOT NULL`, DTO `@IsNotEmpty`) |
| `text` / `int` / `bool` / `date` | optional (nullable, DTO `@IsOptional`) |

An explicit `"required": true` / `false` in the spec overrides it — that is why `assetName` and
`assetTag` are required although they are `string`, and why `purpose` (`text`) and `dueDate` (`date`)
are optional here.

| case | expected |
|---|---|
| baseline create | `201` |
| same `assetTag` again (Rule 1) | `409` |
| due date ~8 months out (Rule 2) | `400` |
| no due date (Rule 2) | `400` |

The verifier here also writes a report to `docs/benchmark/generated-module-<timestamp>.md` — it is
gitignored, so it does not dirty the tree.

### 8. Deploy (single machine)

```bash
DB_PATH=./data/_deploy.sqlite PORT=3222 SKIP_MOBILE=1 ./deploy/demo.sh &   # workbench + admin + API on one port
# same readiness wait as step 7 (the first run builds the admin bundle, so allow a little longer)
for i in $(seq 1 120); do
  curl -sf http://localhost:3222/api/v1/health >/dev/null && break
  sleep 1
done
BASE=http://localhost:3222/api/v1
curl -s $BASE/health                                       # → "status":"ok"
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"alex","password":"Alex@2026$Demo"}' \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.accessToken))')
curl -s -o /dev/null -w 'GET /asset_loans: %{http_code}\n' -H "Authorization: Bearer $TOKEN" $BASE/asset_loans   # → 200
grep -rl asset_loans Server-NestJS/public/admin/assets       # → the served admin bundle names the module
```

Criterion: health `ok`; `GET /asset_loans` returns `200` on the delivered module's API; `grep` prints
the admin bundle file(s) that carry the module — the bundle deployed under `/admin`. Containerised
equivalent: `./scripts/docker-single.sh` (all-in-one image).

**The port is a parameter, not part of the criterion.** Check it before you start
(`netstat -ano | grep :3222`) — on a machine that already runs something else, following the line
literally leaves the backend unable to bind and `health` never turns green. Any free port works; only
the two URLs above change.

### 9. What this recipe does **not** claim

- It carries **shape, not rules** — the two rules are **declared** hand-written (see step 3).
- `overdue` is a status value; there is **no** scheduler that flips it (out of scope in the spec).
- A **cold-read run** has since been done — a reader with **no prior context**, in an isolated clone,
  following only this file. It reproduced the main chain (23 files / the module's 4·29 / an all-green
  full suite / 12/12 / S4+S5 / deploy serves the module), and **it is what found the two defects now
  fixed here**: step 6's `check:all` gate was unreachable from step 0 alone (the sibling Java repo was
  never mentioned), and the four HTTP
  cases had neither commands nor the DTO's required `status`.
- **It is still not an independent second deliverer** — same machine, same author's tooling, and an
  AI reader rather than another person. That half of the done criterion (a *different* deliverer
  reproducing this without asking the author) is **not met** and is not claimed here.

### 10. Delivering a **new** module (from scratch)

Sections 1–8 reproduce the worked example. A new delivery runs the same chain, but with **your**
business behind it — three of those steps stop being verification and become the real work:

1. **Write the Business Spec** (`.keelbase/business-spec/<module>.json`, see `docs/business-spec.md`),
   then map it to a module protocol:
   `node scripts/generator/business-spec.mjs --in .keelbase/business-spec/<module>.json --out specs/<module>.json`
   Everything the protocol cannot express lands in `unmapped[]` — that list is your hand-written work
   list, not a failure (step 1 above). Two documents this section does not inline, because they are
   the shapes you will be editing: **`docs/business-spec.md`** (the spec JSON) and
   **`docs/module-protocol.md`** (the protocol it maps to — fields, `enum`, `label`, `scope`); the
   required-by-type default table is in step 7 above.
   There is no skeleton inlined here: copy the example in `docs/business-spec.md` §2 (or a committed
   `.keelbase/business-spec/*.json`) and change the keys. Whatever `evidenceRef` points at
   (`.keelbase/interview/<feature>.md`, or an archived artifact) must **exist** — the `--out` run only
   *warns* when it is missing, but `spec:check` (which `check:all` runs) **fails** on that warning, so
   create the Evidence file alongside the spec.
2. **Pick a module name that is not taken, and preview before writing.**
   `node scripts/keelbase-init.mjs --dry-run --spec specs/<module>.json` prints the plan without
   touching the tree. Generating into a directory that already holds hand-written code is refused,
   and the directory is named with the generator's **own pluralisation** — which is also the key the
   sample gate and its EXEMPT map use, so take the name the dry run prints. If the module is **not**
   ownership-scoped, the generator emits only the default single-role CASL rule and says so; anything
   wider is a hand-written policy, and that belongs to step 3.
   The **positive** check that the name is free (the dry run prints the plan but does not assert it):
   no `Server-NestJS/src/<plural>/` directory exists and `<plural>` is absent from
   `.keelbase/manifest.json`'s `modules`.
3. **Generate, then hand-write the `unmapped[]` rules and their tests, then author the dual-dialect
   migration and register it** — steps 2, 3 and 5 above, with your content in place of this example's.
   (Step 2's `--force` + `git checkout` pair belongs to the **reproduction** path only: here you
   generate once and never force.)
   - Adding a guard to `create()` breaks the module's **own generated spec**: its happy-path test calls
     `create({}, userId)` with an empty body, so hand-fix that test to pass valid input too — not only
     the new rule tests.
   - The migration is a **generate-then-add-the-pg-branch** file, and neither this recipe nor
     `docs/module-protocol.md` §3 says so: `migration:generate` emits a **single-dialect (sqlite)**
     file, but the repo's committed migrations are **dual-dialect**, so add the postgres branch by hand
     (its `PK_` / `IDX_` names are the sha1 formulas in step 5) and register the name in
     `src/config/postgres-migrations.ts`. (`module-protocol.md` §3's "migrations are generated, not
     hand-written" is about that generated SQL, not a ban on the pg branch.)
4. **Declare the hand-written layer.** Add the module to `scripts/check-generated-samples.mjs`'s
   `EXEMPT` map, **keyed by the generator's plural form**, with the reason — the five entries already
   there are the shape to copy. A hand-written layer is declared, not silently dropped.
5. **From step 4 on, the recipe applies unchanged**: build and tests, both migration dialects, the
   static instrument (commit first — it refuses a dirty tree), runtime acceptance, deploy.
   One thing step 7 does not tell you, and a **new** module will hit: under the demo provider the
   trigger only drives a generated `create_*` tool when `TRIGGER_MSG` carries **both** a creation verb
   (`创建` / `新增` / `建立` / `录入` / `create` / `add`) **and** `field=value` tokens covering every
   required param. A trigger with the tokens but no creation verb runs nothing, and the verifier
   reports **2/7** with "写工具可能未注册" — which reads like a registration failure, not a trigger one.

**What this recipe cannot hand you: the rules themselves.** They come from the business you are
delivering for — step 1 is where they get written down, step 3 is where they get implemented. If your
delivery has no `unmapped[]` items, say so explicitly rather than inventing rules to look thorough.

**⚠ The counts in steps 4–8 belong to this example** (23 files, the module's 4·29, 12/12, an all-green
`check:all`). Your module has its own, and even this example's grow with the repo; what has to match is
the **shape** of the criterion — build clean, suites green, `PASS`, all-green `check:all`, `12/12` —
never the counts.

### 11. Delivery acceptance form — the coverage statement is mandatory

A delivery is not finished until the deliverer hands back **one filled form**, copied from §11.2. A form
whose coverage statement is missing, or whose required fields are blank, is **not a completed delivery** —
the same judgement as "the reader cannot find the coverage statement." This is plan item `W2.3`, and it
carries the standing ruling on `JV-64`: **乙**.

#### 11.1 What the form must say

- **Evidence path = 乙.** Under a Java-host deployment the complete evidence package is taken **from the
  TypeScript governance console**, not from the host:
  `GET /api/v1/ai/governance/evidence-root/<resultType>/<resultId>` returns
  `format: keelbase-audit-evidence/6`, whose `coverage` section is mandatory, and
  `node Server-NestJS/scripts/verify-evidence.mjs <pkg.json>` checks it offline. The host runtime keeps
  only the verifiable audit chain (`GET /audit/verify`); it exports no evidence package and no evidence
  root. 甲 is allowed only when the delivery itself requires host-self-sufficient evidence — the form
  then names the requirement and the host endpoint that provides the package.
- **`host-write-not-in-same-transaction` is on every form.** Its value is `applicable` /
  `not-applicable` / `unknown`, plus the basis. When it is applicable, the delivery notes must say that
  the host write and its audit row are **not** one transaction, so atomicity must not be claimed.
- **`host-ai-path-not-governed` is on the form whenever the delivery runs a host-owned AI path.** When it
  does not, write `not-applicable` **with the reason** — an empty basis is the same as saying nothing.
- **The data source is pinned.** Write `coverage-gaps.ts @ <commit>` and the Java mirror
  `coverage-gaps.json @ <commit>`; "latest" is not a source.
- **The verdict is computed, never written.** `deriveVerdict(facts)` in
  `Server-NestJS/src/governance-core/coverage-gaps.ts` returns `complete` only when no gap applies,
  `unknown` when an applicable gap has `verdictImpact: unknown`, and `partial` otherwise.

**Where to read the coverage statement.** The statement is not a paragraph someone writes; it has one
registry and one producer, and these are the places to read it:

- **TypeScript:** `GET /api/v1/audit/coverage`
  (`Server-NestJS/src/governance-shared/controllers/audit.controller.ts`; admin or audit reader). The
  console card sits in `Web-Admin-Vue/src/views/audit/AiAuditView.vue`. The gap registry and the verdict
  have one home: `Server-NestJS/src/governance-core/coverage-gaps.ts`.
- **Java host:** `GET /audit/coverage` (host runtime v0.1.10 and later), assembled from the mirrored
  registry `conformance/coverage-gaps.json` with the host facts declared under `keelbase.coverage.*`. The
  host **page** that would render it is a host-side change: it is not in this checkout, and it is left to
  the host session.
- **Evidence artifact:** the package from `/api/v1/ai/governance/evidence-root/...`
  (`keelbase-audit-evidence/6`), verified offline by `Server-NestJS/scripts/verify-evidence.mjs`.

#### 11.2 Blank form (copy this, fill every line)

<!-- delivery-acceptance-form:begin -->
```text
Delivery acceptance form
Delivery:
Scope:
Date:
Deliverer:
Second deliverer:
HEAD:
Gates and commands:
Gate results (output + exit code):

Evidence path (JV-64, ruling 乙)
evidence-path: [乙]
evidence-path-basis (required when 甲):
evidence-path-host-package (the host must answer 404): [404 / 200+code:404 / unreachable]
evidence-path-host-chain (the host GET /audit/verify): [200 / 401 / 403 / other]
evidence-path-ts-package (the TS governance console): [keelbase-audit-evidence/6 / unreachable]
evidence-path-ts-verify (verify-evidence.mjs): [no ✗ / has ✗ / not run]

Coverage statement (W2.3 · AW-3)
host-write-not-in-same-transaction: [applicable / not-applicable / unknown]   basis:
host-ai-path-not-governed: [applicable / not-applicable / unknown]   basis:
other-applicable-gaps: [id list / none]
facts (closed set):
  runtime / host / hostOwnsBusinessWrite / hostOwnAiPath / auditGranularity /
  sharedCacheAcrossDeployments / nonDiscreteActionSurfacesExposed / packageHasExternalAnchor /
  packageHasEffectWithoutSnapshot / packageHasOpenDispute / packageHasStalledRevoke / packageHasChatRow /
  externalWriteTargetWithoutStatusQuery / recordReviewConfigured / packageHasUnreviewedRows /
  packageHasNotApplicableRows / packageHasIndependentActionCensus
coverage-verdict: [complete / partial / unknown]
coverage-registry: coverage-gaps.ts @ <commit> / coverage-gaps.json @ <commit>
known-gaps (id + wire statement):
unchecked-facts:

Signature:
```
<!-- delivery-acceptance-form:end -->

#### 11.3 The gate

`npm run check:delivery-coverage` reads §11.2 and fails when the coverage-statement section is missing or
any required field is blank, still carries its placeholder, or carries a value outside the field's
allowed set. The gate runs inside `check:all` and the release gate. To check a **filled** copy before
handing it back:

```bash
node scripts/check-delivery-coverage-statement.mjs --form path/to/acceptance-form.txt
```

---

## 中文

### 0. 前置

```bash
git clone --recurse-submodules https://github.com/rain6fish/KeelBase.git && cd KeelBase
npm run prereqs        # 这一步剩下的全部，一条幂等命令（说明见下面各条）
# .env 里 LLM 的 API key 留空 → 运行时会回落到确定性演示 Provider
```

- **`npm run prereqs` 只补各道检查自己声明过的前提**：契约 submodule 落在本检出的 pin 那个提交上、`Server-NestJS`
  与 `Web-Admin-Vue` 的依赖、`Server-NestJS/.env`（缺失时从 `.env.example` 拷，已存在则**从不覆盖**）、
  同级 Java 检出（不在时克隆）。不构建、不跑测试。空检出实测：`check:all` **补前 24/29，补后 29/29**。
- **幂等、且会自述。** 第二次运行打印 `nothing to do` 并 exit 0。某一步做不到就停下，说清是哪一步、为什么、
  以及要手工跑什么 —— 所以这里的失败是**前提**的问题，不是树坏了。
- **这条命令不切换目录。** 它结束时仍在克隆的根目录，于是下面每一步都能用相对仓库根的路径（`.keelbase/…`、
  `specs/…`、`scripts/…`）。改成手工装依赖，§1 会以
  `Cannot find module …/Web-Admin-Vue/scripts/generator/business-spec.mjs` 挂掉。
- Node **>= 22**（`Server-NestJS/package.json` 的 `engines`）；下面那些版本号是在 node 24 上读的。
- 克隆时的 `--recurse-submodules` 现在是双保险：`prereqs` 做同一件初始化。（`Server-NestJS/specs/protocol` 是
  submodule，而且必须落在 **pin 的那个提交**上，不是「有就行」—— 检出成别的提交会悄悄改变
  `check:protocol-vectors` 到底在比什么。）
- **兄弟仓 `../KeelBase4J` 不是可选项。** `prereqs` 在它缺席时克隆（`--depth 1`）、已有时复用，并认
  `$KEELBASE_JAVA_REPO`。第 6 步的 `check:java-vectors` 拿本仓的协议向量与它比对，`check:coverage-gaps` 比对它的
  门禁覆盖文件；缺了兄弟仓这两道都会红 —— 那道红是**前置没备齐**，不是你的交付有问题。
- 下面全程**不需要** LLM key；演示 Provider 靠显式 `field=value` 令牌驱动写工具。
- **为什么第 5 步 export 密钥、第 7–8 步不 export：** `.env.example` 里 `JWT_SECRET` / `JWT_REFRESH_SECRET` /
  `ENCRYPTION_KEY` 本就带着可用值，而 `ENCRYPTION_HMAC_KEY` **按设计留空**（它有回退）。第 5 步 export 自己那四个，
  是为了让迁移运行**不依赖**你 `.env` 里此刻是什么；运行那两步除了这个文件什么都不需要。
- 只有一处需要 **Docker**（或一个可达的 PostgreSQL）：第 5 步的 `migration:consistency:pg`，它会起一个一次性的
  `pgvector/pgvector:pg17` 容器。
- 运行与部署那几步**绝不能**打在共享的 `data/front.sqlite` 上 —— 用**副本**（`DB_PATH=...`）。

### 1. 业务规格 → 模块协议

```bash
node scripts/generator/business-spec.mjs --in .keelbase/business-spec/asset-loans.json --check
node scripts/generator/business-spec.mjs --in .keelbase/business-spec/asset-loans.json --out specs/asset-loans.json
```

判据：两条都 `exit 0`；报告列出 **2 项不可映射** —— 两条业务规则（`Rule 1` 同一资产编号未归还期间不得再登记；`Rule 2` 计划归还日须在未来 30 天内）。`unmapped` 是**范围边界**，不是失败。

### 2. 生成模块

```bash
# 复现这个范例：模块**已经在树里**，故 --force 不是可选项……
node scripts/keelbase-init.mjs --spec specs/asset-loans.json --force
# ……而 --force 刚刚把第 3 步那层手写规则覆盖掉了。**现在**就放回去 ——
# 后面第 4、6、7 步核的正是那几条规则，树停在「被覆盖」状态会让它们全都不通过。
# 还原的是**整棵树**，不只是模块目录：`--force` 还会重写模块目录之外的几个文件（见本块之后的说明），
# 而第 6 步拒绝脏工作树。
git checkout -- .
git status --porcelain        # → 无输出
```

判据：`已生成 23 个文件` 加接线清单。其中 `CLAUDE.md` 那条在**首次**生成时打印 `接线：CLAUDE.md`，在**已经接好**时打印
`已存在：CLAUDE.md（幂等跳过）` —— 生成器是幂等接线的，**两种措辞都算过**。

**⚠ 生成是单向的，而这一步正是它咬人的地方。** `--force` 会重写每一个生成文件 —— **包括那层手写规则**。
在**复现**这条路上那一层是已提交的，所以上面那行 `git checkout` 能把它放回来、树回到干净；**这一行别跳过**。
**新模块**（§10）没有 `--force`、也没有要还原的东西：**只生成一次**，随后再手写，**不要重生成** ——
万一确需重生成，`git checkout` 也只在你**先提交过**那层手写之后才管用。

跑完一次 `--force`，`git status --porcelain` 只会列出**两**条路径 —— `asset_loans.service.ts` /
`asset_loans.service.spec.ts`，即手写层 —— 别的都不动：已提交的样例本来就是当前生成器写出来的，
所以 provenance 再跑一次逐字节不变，也没有任何生成文件被改写。（若样例是较旧 keelbase 写的，还会多出：
provenance 的 `generatorVersion` / `generatedAt`、两个前端页面，以及 `status` 还没跟上 DTO 类型默认时的
`create-asset_loans.tool.ts`。这些属于**生成器**、不属于你 —— 这一步一条都不要提交，也别手工去改：
用当前生成器重跑，样例才回到同一版本。）样例处在同一版本时，「哪些文件变脏」才是手写层的确切答案。

### 3. 叠加**声明为手写**的规则

薄协议**承载形状、不承载规则** —— 故 `unmapped[]` 那两条在 `Server-NestJS/src/asset_loans/asset_loans.service.ts`
的 `create()` 里手写：规则 2 拒绝缺失或超窗的归还日；规则 1 拒绝为一台仍未归还的 `assetTag` 再登记第二条。
它们的测试在同目录的 `asset_loans.service.spec.ts`。

因为服务是生成后手工扩展的，模块连同理由登记进 `scripts/check-generated-samples.mjs` 的 EXEMPT 表 ——
与 `followup_plans` 已经使用的那条声明边界一致。手写层是**被声明的**，不是悄悄丢掉的。

**⚠ 这一步正是 recipe 交不出去的那部分。** 上面点出了那两条规则，但**你自己的模块要你自己写** ——
它们来自业务，不来自规格。这一步算完成，当且仅当第 1 步 `unmapped[]` 里每一条都在 `create()` 里有对应规则、
且有一条**没有它就会红**的测试（范例那一对在 `asset_loans.service.spec.ts`）。

### 4. 构建与测试

```bash
cd Server-NestJS && npm run build
npm test -- asset_loans     # 模块自身的套件
npm test                    # 全量套件
```

判据：构建 `0 error`；模块自身测试与全量测试全绿。两个数都会**随仓库增长** —— 判 **绿**、不判数，以**你自己那次**输出为准。（一个稳定的读数，仅供看形状：模块自身 **4 套 / 29 例**。）

### 5. 为新表补迁移

生成器**不产出**迁移（一条已知边界）。手写一条双方言迁移
（`src/migrations/1842000000000-AddAssetLoans.ts`），并把 `*AddAssetLoans*` 加进
`src/config/postgres-migrations.ts`。随后在**两个方言**上都证一遍：

```bash
cd Server-NestJS
export JWT_SECRET=$(openssl rand -hex 32) JWT_REFRESH_SECRET=$(openssl rand -hex 32) \
       ENCRYPTION_KEY=$(openssl rand -hex 32) ENCRYPTION_HMAC_KEY=$(openssl rand -hex 32)
DB_PATH=./data/_recipe.sqlite npx typeorm-ts-node-commonjs migration:run      -d src/config/typeorm-data-source.ts
DB_PATH=./data/_recipe.sqlite npx typeorm-ts-node-commonjs migration:generate src/migrations/_recipe_check -d src/config/typeorm-data-source.ts
#   → 必须打印："No changes in database schema were found"
#     （这条路 typeorm 会 exit 1 —— 按打印的这句话判定，别按退出码；
#       否则 `set -e` / `&&` 串起来的命令会停在一个成功上）
npm run migration:consistency:pg   # ⇒ [consistency:pg] PASS   （需要 Docker 或一个可达的 PostgreSQL）
rm -f src/migrations/*_recipe_check*
```

判据：sqlite 复生成 = **No changes**；postgres = **PASS**。（pg 的 `PK_` / `IDX_` 名**不是猜的** —— 它们等于
`"PK_" + sha1("<表>_id")[0:27]` 与 `"IDX_" + sha1("<表>_<列>")[0:26]`，这个算法由 `migration:consistency:pg` 验证。）

### 6. 静态治理验收 + 横切门禁

```bash
cd ..                                     # 仓库根
bash scripts/verify-consulting-to-build.sh .keelbase/business-spec/asset-loans.json   # 需干净工作树
npm run check:all
```

判据：仪器打印 `═══ S4+S5 全链路验收：PASS ═══`（23 个文件；写工具带 `requiresConfirmation=true` +
`requireVerifiedEmail` 且其单测断言了该门控；读工具无门控；模块已接线 `ai.module`）；`check:all` **全绿**（它的分母随仓库增长 —— 本 recipe 上次核时 21 道；判**全过**，不判数）。

**全绿的 `check:all` 只是静态那一半。** 每次运行都以「本门未覆盖」一节收尾：单元套件、e2e 分片、lint、
Postgres 迁移一致性、以及要真模型 key 的 `run-adversarial.sh`，逐条给出命令与「为什么不在这里」。这些是
**还没做**，不是**已经过** —— 把那张绿表当成它们的结果，正是这一节要挡住的误读（2026-10-31 CTO 周会 §13）。
清单的单源在 `scripts/gate-coverage.mjs`；冒出一个验证脚本而清单没跟上时，`scripts/gate-coverage.test.mjs` 判红。

该仪器**在跑任何东西之前，先用 `--force` 把模块重新生成一遍** —— 这正是它要求干净工作树、并在退出时把本轮碰过的路径
放回的原因。故它打印的那行用例数覆盖的是**生成器这一轮的产出**，**不是**交付树里那层手写代码：它**不必**等于 §4 那个数；
这一步的判据是**绿**，数更小不等于少了测试。

**⚠ 次序。** `verify-consulting-to-build.sh` **拒绝脏工作树**（它会写文件）。故跑它时，模块与其手写层必须**已经提交**。
全新交付里先提交第 1–5 步 —— 先把 `user.name` / `user.email` 配好，并且**只本地提交**：这个检出的 `origin`
是公开上游，本 recipe 全程不需要推送。在本仓的一个干净 `git worktree` 里，模块本就已提交。

### 7. 运行时治理验收（确定性演示 Provider）

```bash
cd Server-NestJS
DB_PATH=./data/_rt.sqlite PORT=3111 CACHE_ENABLED=false QUEUE_ENABLED=false \
  npm run start:dev > /tmp/_rt.log 2>&1 &
# 阻塞到 API 回 200 为止 —— 略过这一步的读者会在服务没起好时跑验收器，把满屏红读成「交付坏了」。
# 就绪之前服务不会打印任何有用的东西。
for i in $(seq 1 90); do
  curl -sf http://localhost:3111/api/v1/health >/dev/null && break
  sleep 1
done
curl -sf http://localhost:3111/api/v1/health >/dev/null \
  && echo "health 200 — ready" \
  || { echo "health 90s 内没转 200 —— 日志尾部："; tail -n 20 /tmp/_rt.log; }
cd ..
MODULE=asset_loans MARKER_FIELD=assetTag TITLE_MARKER=AI-verify-001 \
  TRIGGER_MSG='创建一笔资产借用 assetName=投影仪 assetTag=AI-verify-001 dueDate=2026-11-10 status=active' \
  BASE_URL=http://localhost:3111/api/v1 node scripts/verify-generated-module.mjs
```

判据：**12/12** —— 验收器自己的清单，逐条都要过（确认闸（R3）→ 批准 → 副作用 `resultType=asset_loan` →
记录落库 → 决策轨迹 → 两条审计哈希链 `valid=true` → 撤销 → 软删生效）。那个分母是验收器自己的选取范围，
与第 6 步的仪器同理 —— 判**绿**。

**端口在这里同样是参数**（与第 8 步一模一样）：`3111` 只是默认值，不属于任何判据 —— 动手前先看它空不空
（`netstat -ano | grep :3111`），被占就换任意空闲端口，`PORT` **和** `BASE_URL` **一起改**。在一台忙的机器上照字面跑，
症状是 `health` 永远不绿 —— 那读起来像「交付坏了」，而它不是。

这一步做完就把服务停掉 —— 用 `npm run start:dev &` 起的那种可能把端口留着监听，残留的监听会让**下一次**运行
因为与你的交付毫不相干的原因失败（`netstat -ano | grep :3111`，然后杀掉那个 PID）。**`--watch` 下监听者不是唯一
的进程**：`nest start --watch` 在监听者之上还留着一个看门进程，所以 `taskkill //PID <监听者 pid> //T //F`
只杀掉监听者、看门的那个还在；它会在你**下一次改 `src/` 里的文件内容**时重建，并把端口换个新 PID 拉起来 ——
几秒之内就回来（2026-10-28 实测：静置 150 秒端口一直是空的，改一次内容后 5 秒内又在监听；只 `touch` 不算）。
它也不是监听者的**直接父进程** —— 链是 监听者 → `cmd.exe /d /s /c "node …\dist\main"` → `nest start --watch`，
即**上两跳**。正确做法：从 netstat 拿到的 PID 沿 `ParentProcessId` 往上找到那个看门进程再杀，
或按命令行匹配 `start --watch` 并对照你自己的克隆路径，把那些根进程杀掉 —— 否则你一编辑文件，端口就回来。

再在 HTTP 边界上打那两条手写规则（以 `alex` 登录，然后对 `/api/v1/asset_loans` 发四个 POST）：

```bash
BASE=http://localhost:3111/api/v1
BODY='{"assetName":"投影仪","assetTag":"TAG-RL-001","dueDate":"2026-11-10","status":"active"}'
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"alex","password":"Alex@2026$Demo"}' \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.accessToken))')
post() { curl -s -o /dev/null -w '%{http_code}\n' -X POST $BASE/asset_loans \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d "$1"; }

post "$BODY"                                            # → 201  基线创建
post "$BODY"                                            # → 409  规则 1：同一 assetTag 仍未归还
post "${BODY/2026-11-10/2027-06-10}"                    # → 400  规则 2：归还日约 8 个月之后
post '{"assetName":"投影仪","assetTag":"TAG-RL-002","status":"active"}'   # → 400  规则 2：不给归还日
```

每个请求体都带 `status` 是**故意的**：`status` 是 `enum`，而规格**没有**给它显式 `required` ——
但生成的 DTO 里 `string` / `enum` **按类型默认必填**，所以缺它的请求体会在任何手写规则跑起来**之前**就被 `400`
拒掉，**连本该 201 的那一例也一样**。那张默认表（`docs/module-protocol.md`）：

| 字段类型 | 默认 |
|---|---|
| `string` / `enum` | **必填**（列 `NOT NULL`、DTO `@IsNotEmpty`） |
| `text` / `int` / `bool` / `date` | 可选（列可空、DTO `@IsOptional`） |

规格里显式写 `"required": true` / `false` 可以覆盖它 —— 这正是本例里 `assetName` / `assetTag` 虽是 `string`
却必填、而 `purpose`（`text`）与 `dueDate`（`date`）可选的原因。

| 用例 | 期望 |
|---|---|
| 基线创建 | `201` |
| 同一 `assetTag` 再来一条（规则 1） | `409` |
| 归还日约 8 个月之后（规则 2） | `400` |
| 不给归还日（规则 2） | `400` |

这一步的验收器还会往 `docs/benchmark/generated-module-<时间戳>.md` 落一份报告 —— 它被 gitignore，不会弄脏工作树。

### 8. 部署（单机）

```bash
DB_PATH=./data/_deploy.sqlite PORT=3222 SKIP_MOBILE=1 ./deploy/demo.sh &   # 工作台 + 管理台 + API 同一端口
# 与第 7 步相同的就绪等待（首次运行要构建管理台产物，故多给一点时间）
for i in $(seq 1 120); do
  curl -sf http://localhost:3222/api/v1/health >/dev/null && break
  sleep 1
done
BASE=http://localhost:3222/api/v1
curl -s $BASE/health                                       # → "status":"ok"
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
  -d '{"username":"alex","password":"Alex@2026$Demo"}' \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).data.accessToken))')
curl -s -o /dev/null -w 'GET /asset_loans: %{http_code}\n' -H "Authorization: Bearer $TOKEN" $BASE/asset_loans   # → 200
grep -rl asset_loans Server-NestJS/public/admin/assets       # → 部署出的管理台产物里含该模块
```

判据：健康 `ok`；`GET /asset_loans` 在交付模块的 API 上返回 `200`；`grep` 打印出带该模块的管理台产物文件 —— 即部署在 `/admin` 下的那份产物。容器等价路径：`./scripts/docker-single.sh`（all-in-one 镜像）。

**端口是参数，不是判据的一部分。** 动手前先看它空不空（`netstat -ano | grep :3222`）—— 在一台已经跑着别的东西的机器上，
照字面走会让后端**绑不上端口**、`health` 永远不绿。**任何空闲端口都行**，变的只有上面那两条 URL。

### 9. 本 recipe **不**声称什么

- 它承载**形状、不承载规则** —— 那两条规则是**被声明的手写**（见第 3 步）。
- `overdue` 是一个状态值；**没有**任何调度器去翻它（规格里超出范围）。
- 此后另做过一次**冷读者复现** —— 读者**没有任何背景上下文**、在一个**隔离的克隆**里、**只照本文件**走。
  它复现了主链（23 文件 / 模块的 4·29 / 全量全绿 / 12/12 / S4+S5 / 部署把模块服务出来），**本文件里刚修掉的两处缺陷正是它发现的**：
  第 6 步的 `check:all` 那道门**根本无法**只照第 0 步达到（兄弟 Java 仓只字未提），而第 7 步那四条 HTTP 用例既没给命令、
  也没给 DTO 必填的 `status`。
- **但它仍不是一名独立的交付者** —— 同一台机器、同一套作者的工装，且是一个 AI 读者，不是另一个人。
  done 判据的那一半（**另一名**交付者不问作者就能复现）**未达成**，本文件也**不声称**它达成了。

### 10. 从零交付一个**新**模块

§1–§8 是复现范例。一次新交付走同一条链，但背后是**你的**业务 —— 其中三步不再是核验，而是**真活**：

1. **写业务规格**（`.keelbase/business-spec/<模块>.json`，见 `docs/business-spec.md`），再映射成模块协议：
   `node scripts/generator/business-spec.mjs --in .keelbase/business-spec/<模块>.json --out specs/<模块>.json`
   协议表达不了的都落进 `unmapped[]` —— 那张单子是你的**手写工作清单**，不是失败（对应上面第 1 步）。
   本节**不内联**的两份文档，正是你要动手编辑的形状：**`docs/business-spec.md`**（规格 JSON）与
   **`docs/module-protocol.md`**（它映射成的模块协议 —— 字段、`enum`、`label`、`scope`）；按类型默认那张表在上面第 7 步里。
   本节**不内联骨架**：照抄 `docs/business-spec.md` §2 的那个示例（或仓里某份 `.keelbase/business-spec/*.json`）改键即可。
   `evidenceRef` 指向的那个文件（`.keelbase/interview/<feature>.md`，或归档产物）必须**存在** —— `--out` 那步缺了只**告警**，
   但 `spec:check`（`check:all` 会跑）**判告警为失败**，故要和规格一起把 Evidence 文件建出来。
2. **取一个没被占用的模块名，并先预览再落盘。**
   `node scripts/keelbase-init.mjs --dry-run --spec specs/<模块>.json` 只打印计划、不碰树。往**已有手写代码**的目录里生成
   会被拒；而目录名用的是**生成器自己的复数规则** —— 那也正是样本门禁与它的 EXEMPT 表所用的键，所以**用 dry-run 打出来的那个名字**。
   若该模块**不是**按本人所有权限定的，生成器只会给出默认的单一角色 CASL 规则并如实说明；更宽的范围要手写策略，
   那属于第 3 步。
   **正向**判「名字没被占用」（dry-run 只打印计划、自己并不断言这一点）：`Server-NestJS/src/<复数>/` 目录不存在，
   且 `.keelbase/manifest.json` 的 `modules` 里没有 `<复数>`。
3. **生成 → 手写 `unmapped[]` 的规则与其测试 → 写双方言迁移并登记** —— 就是上面的第 2、3、5 步，只是内容换成你的，
   而不是这个范例的。（第 2 步那对 `--force` + `git checkout` **只属于复现那条路** —— 在这里你只生成一次、不 `--force`。）
   - 往 `create()` 里加守卫，会先弄红模块**自己那份生成规格**：它的 happy-path 用例是以 `create({}, userId)` 空体调的，
     所以那条用例也要一并手改成传合法入参 —— 不只是新增的规则用例。
   - 迁移是**「先生成、再补 pg 分支」**的文件，而这一点本 recipe 与 `docs/module-protocol.md` §3 都没说：
     `migration:generate` 产出的是**单方言（sqlite）**文件，而仓里已提交的迁移是**双方言**，故 postgres 分支要手补
     （它的 `PK_` / `IDX_` 名就是上面第 5 步那两条 sha1 公式），再把名字登记进 `src/config/postgres-migrations.ts`。
     （`module-protocol.md` §3 的「迁移由 `migration:generate` 生成、禁止手写」说的是那段生成的 SQL，不是禁掉 pg 分支。）
4. **声明手写层。** 把模块加进 `scripts/check-generated-samples.mjs` 的 `EXEMPT` 表，**键用生成器的复数形**，并写上理由 ——
   表里已有的五条就是照抄的形状。手写层是**被声明的**，不是悄悄丢掉的。
5. **从第 4 步起，本 recipe 原样适用**：构建与测试、两个方言的迁移、静态仪器（**先提交** —— 它拒绝脏工作树）、
   运行时验收、部署。
   第 7 步没讲、而**新**模块一定会撞上的一处：演示 Provider 下，触发语**同时**带**创建类动词**（`创建` / `新增` / `建立` /
   `录入` / `create` / `add`）**和**覆盖该工具每个必填参数的 `field=value` 对时，才驱动生成的 `create_*` 工具。
   只有 `field=value` 而没有创建类动词，就什么都不跑，验收器报 **2/7** 且提示「写工具可能未注册」—— 那读起来像注册失败，
   而不是触发语的问题。

**本 recipe 交不出去的，是规则本身。** 它们来自你要交付的那门业务 —— 第 1 步把它们**写下来**，第 3 步把它们**实现**。
若你这次交付**没有** `unmapped[]` 项，就**明说没有**，别为了显得周全去编规则。

**⚠ 第 4–8 步里的计数属于这个范例**（23 文件、模块的 4·29、12/12、`check:all` 全绿）。你的模块有它自己的数，
连这个范例的数也会随仓库增长；要对得上的是判据的**形状** —— 构建干净、套件全绿、`PASS`、`check:all` 全绿、`12/12` —— **不是那些数**。

### 11. 交付验收单 —— 覆盖声明是必填节

交付**没有交回**这张填好的单子，就不算完成 —— 从 §11.2 复制一份，逐行填。覆盖声明缺失、或任一必填项留空的单子，
与「读者读不到覆盖声明」同判：**交付未完成**。这是计划件 `W2.3`，并承载 `JV-64` 的常设裁定：**乙**。

#### 11.1 单子上必须写什么

- **取证路径 = 乙。** Java 宿主部署下，完整证据包**从 TypeScript 治理台取**，不从宿主取：
  `GET /api/v1/ai/governance/evidence-root/<resultType>/<resultId>` 返回
  `format: keelbase-audit-evidence/6`，其 `coverage` 段为必填；
  `node Server-NestJS/scripts/verify-evidence.mjs <pkg.json>` 可离线核验。宿主运行时只保留可校验的审计链
  （`GET /audit/verify`），不导出证据包、也不导出证据根。只有**本次交付本身要求宿主自足取证**时才可写甲 ——
  那时单子上要写明该要求，以及提供证据包的宿主端点。
- **`host-write-not-in-same-transaction` 每张单子都要有。** 取值 `适用` / `不适用` / `未知`，并写依据。
  判「适用」时，交付说明里必须写明：宿主写与审计行**不在**同一个事务里，故不得宣称原子性。
- **`host-ai-path-not-governed` 在交付涉及宿主自有 AI 路径时必填。** 不涉及时写 `不适用` **并给出理由** ——
  依据留空等于什么都没说。
- **取数来源必须钉到提交。** 写 `coverage-gaps.ts @ <commit>` 与 Java 镜像 `coverage-gaps.json @ <commit>`；
  「以最新为准」不算来源。
- **结论是算出来的，不是写上去的。** `Server-NestJS/src/governance-core/coverage-gaps.ts` 的 `deriveVerdict(facts)`：
  无适用缺口才是 `complete`；有适用缺口且其 `verdictImpact: unknown` 则为 `unknown`；其余为 `partial`。

**覆盖声明在哪里看。** 它不是谁写的一段话：登记表只有一份、生产者只有一个，下面就是读它的地方：

- **TypeScript：** `GET /api/v1/audit/coverage`
  （`Server-NestJS/src/governance-shared/controllers/audit.controller.ts`；管理员或审计读者）。控制台卡片在
  `Web-Admin-Vue/src/views/audit/AiAuditView.vue`。缺口登记表与结论只有一个家：
  `Server-NestJS/src/governance-core/coverage-gaps.ts`。
- **Java 宿主：** `GET /audit/coverage`（宿主运行时 v0.1.10 起），由镜像登记表 `conformance/coverage-gaps.json`
  组装，宿主事实在 `keelbase.coverage.*` 下声明。渲染它的宿主**页面**属于宿主侧改动：本检出里没有，留给宿主会话。
- **证据产物：** 来自 `/api/v1/ai/governance/evidence-root/...` 的证据包（`keelbase-audit-evidence/6`），
  离线用 `Server-NestJS/scripts/verify-evidence.mjs` 核验。

#### 11.2 空白单（照抄，逐行填）

<!-- delivery-acceptance-form:begin -->
```text
交付验收单
交付名:
模块与范围:
日期:
交付者:
第二交付者:
HEAD:
门禁与命令:
门禁结果（输出 + exit code）:

取证路径（JV-64，裁定 乙）
evidence-path: [乙]
evidence-path-basis（选甲时必填）:
evidence-path-host-package（宿主应回 404）: [404 / 200+code:404 / 不可达]
evidence-path-host-chain（宿主 GET /audit/verify）: [200 / 401 / 403 / 其它]
evidence-path-ts-package（TS 治理台）: [keelbase-audit-evidence/6 / 不可达]
evidence-path-ts-verify（verify-evidence.mjs）: [无 ✗ / 有 ✗ / 未跑]

覆盖声明（W2.3 · AW-3）
host-write-not-in-same-transaction: [适用 / 不适用 / 未知]   依据:
host-ai-path-not-governed: [适用 / 不适用 / 未知]   依据:
other-applicable-gaps: [id 列表 / 无]
facts（闭集）:
  runtime / host / hostOwnsBusinessWrite / hostOwnAiPath / auditGranularity /
  sharedCacheAcrossDeployments / nonDiscreteActionSurfacesExposed / packageHasExternalAnchor /
  packageHasEffectWithoutSnapshot / packageHasOpenDispute / packageHasStalledRevoke / packageHasChatRow /
  externalWriteTargetWithoutStatusQuery / recordReviewConfigured / packageHasUnreviewedRows /
  packageHasNotApplicableRows / packageHasIndependentActionCensus
coverage-verdict: [complete / partial / unknown]
coverage-registry: coverage-gaps.ts @ <commit> / coverage-gaps.json @ <commit>
known-gaps（id + wire statement）:
unchecked-facts:

签字与日期:
```
<!-- delivery-acceptance-form:end -->

#### 11.3 门禁

`npm run check:delivery-coverage` 读 §11.2：覆盖声明节缺失、任一必填项留空、仍停在模板占位、或取值不在该字段允许集合内
—— 均判红。该门禁在 `check:all` 与发版门禁里跑。交回**填好的**单子前，可先自查：

```bash
node scripts/check-delivery-coverage-statement.mjs --form path/to/acceptance-form.txt
```
