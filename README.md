# Sheet2Tonic web

The browser uploads scores directly to FastAPI. The static site contains no server or credentials.

## Vercel

1. Import the standalone Sheet2Tonic_Web repository and leave Root Directory at the repository root (`.`). Select Other and leave build overrides off. The included vercel.json runs `node build.mjs` and publishes `dist`.
2. Set `API_ORIGIN` to the actual public backend origin, for example `https://api.example.com`. Omit `/api/v1`. This value is public and is embedded at build time. Redeploy after changing it.
3. Deploy the site. Set `WEB_ORIGINS` on the Render API service to the site's exact origin, for example `https://your-project.vercel.app`. Redeploy the API with the new code and setting. Multiple domains, including specific previews, can be separated with commas. No worker changes are needed.
4. Check the backend's `/api/v1/healthz`, then upload `../sheet2tonic/tests/fixtures/sample.musicxml` from the backend in the deployed site and try PDF export. Check browser network requests for the configured API domain.

## Local preview

Start FastAPI on port 8001 using the sibling sheet2tonic repository README. From this directory with Node 20+ installed, run

```sh
node build.mjs --local
python3 -m http.server 3000 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:3000. Rebuild after editing. The API defaults to allowing localhost and 127.0.0.1 on port 3000 when WEB_ORIGINS is unset.


## Piano rehearsal in the MusicXML workspace

Convert a score and open **Review your score**. Choose **Solo** beside one
line, check multiple lines or uncheck your own to sing with the others.
**All parts** restores the full mix. Choose speed before pressing **Play**.
Switch parts while playing. Editing the XML or leaving the workspace stops
playback. The browser synthesizes piano-style tones locally from the MusicXML
in the editor. No microphone, external audio provider or extra upload is used.

This preview plays written measures once using the opening tempo (default
96 quarter notes per minute). It uses written pitches and separate MusicXML
part/staff/voice identifiers. A chord without separate voices remains one
track. Check the extracted XML if a part is missing. Repeats, jumps, tempo
changes, transposing instruments and unpitched percussion are outside this
preview. The native mobile app and server audio export are separate work.

After the local build, run `node tests/rehearsal_smoke.cjs` with Chrome and
`playwright-core` available. The test intercepts requests locally and uses
synthetic input and a simulated conversion service.

## Experimental tonic-to-staff workspace

On the research branch, open `/tonic-to-sheet.html` or follow the link on
the existing converter. The web page uses the matching backend research
branch and its versioned normalize, render, export-pdf and recognize-image
routes. No keys belong in this static project. Typed conversion, staff
preview and download do not consume AI credits.

Enter one measure per line in each selected voice, including any declared opening pickup or shortened complementary closing bar. In explicit mode,
append ~ to a duration to tie it to the next identical written pitch in that
voice (e.g. `d:2~ d:2`). In traditional mode, a leading dash in a subsequent
measure continues the prior sounded note. Unmarked repeated notes are distinct
attacks; rests and changed pitches cannot be tied. Set key, time
signature and traditional or explicit rhythm format. Use **Review explicit
events** to inspect normalized tokens, or **Engrave staff score** to preview
and download vector PDF or MusicXML. Edits invalidate outdated previews.
The optional AI image flow requires the backend's opt-in flag, server-side
key, quota, and explicit user consent. Review the original image and the draft
before copying candidate events into the editor; unresolved drafts require
manual entry. No live recognition calls are needed for ordinary conversion.

After building with `node build.mjs --local` and starting both the matching
backend and static server, run the optional browser smoke test:

```sh
python -m pip install playwright
python -m playwright install chromium
WEB_BASE_URL=http://127.0.0.1:3000 python tests/reverse_smoke.py
```

The smoke test exercises typed input, normalization, staff preview, downloads,
invalidation, responsive width and page zoom. It intercepts the AI recognition
request with a synthetic review draft to verify the consent and confirmation
workflow without a live provider call or charges.

### Exact MusicXML import (research beta)

From the original converter, follow **Exact MusicXML import or tonic-to-staff
conversion**. In the score editor expand **Import MusicXML (exact tonic events)**.
Choose one UTF-8 `.musicxml`/`.xml` file (2 MiB maximum), inspect vocal line labels, and
assign a distinct SATB role to each line. Shared-staff lines have explicit staff and
voice labels and must be assigned manually. The backend suggests only unique,
explicit Soprano/Alto/Tenor/Bass labels. Inspection calls
`/api/v1/sheet-to-tonic/inspect`; review calls `/api/v1/sheet-to-tonic/structured`
with the explicit part mapping. These are deterministic backend requests, not
OpenAI requests. The existing editor and exported preview are untouched until
**Replace editor with imported events**. Changing a file or part mapping clears
its previous review. Applying events invalidates the old score; engrave again
to preview and download. The browser smoke test also checks real round-trip
MusicXML equality for separate and shared-staff SATB inputs, including valid
cross-bar ties, and rejection of an unmatched tie without overwriting output.

The strict interchange subset supports up to four independently timed vocal lines,
including two voices per staff with explicit MusicXML voice/staff identities. Each
line must have complete aligned measures, explicit aligned key and meter schedules and supported
durations. Same-pitch start/stop ties are preserved. Re-engraving uses separate
vocal staves. MXL, ambiguous chord notation, complex lyric elisions, complex jumps and unsupported tuplet structures
remain unsupported. The original display/OMR converter is unchanged.

### Opening pickups

Set the optional pickup duration and (only if needed) complementary closing
duration in quarter-note lengths: for example, 1/2 and 7/2 in 4/4. Leave both
blank for full bars. All voices must have the same explicitly declared bar
lengths. Traditional input requires integral denominator-defined grid slots;
use explicit durations for fractional slots. Exact MusicXML import accepts
a marked first partial measure and a marked complementary closing measure.
The review, editor, preview, and MusicXML export retain these fields. AI image
recognition still requires full bars and does not accept partial metadata.

### Recognition preflight (Phase 25)

The optional recognition workspace can check backend configuration without a
score. Before every recognition upload it checks the uncached status endpoint,
requires the matching review/diagnostic/row contract, and checks advertised
limits. Disabled, unavailable, incompatible or not-configured responses stop
before any image upload; consent must be renewed after a failed preflight.
Configured means configuration only, not provider health, quota or accuracy.
No recognition response lacking required diagnostics is applied. PDF
preparation, exact import and deterministic conversion work independently.

Set `WEB_ADMIN_CORRECTION_FIXTURE` to a new local file path when running the
browser smoke test to capture its actual counts-only correction download.
The matching admin smoke test accepts this file via
`ADMIN_CORRECTION_FIXTURE`; neither test needs live AI or source-score data.

### Private conversion jobs

The research staff-to-tonic client now requires a matching job-credential
backend. The create response contains a per-job credential used in
`X-Job-Token` for status reads. On completed/failed results the UI attempts
to delete the server record after receiving it. The credential is not
stored in browser storage or put into a URL; the server TTL covers
abandoned jobs or failed cleanup. A browser refresh cannot resume a job
without its credential. This is job-scoped access, not a signed-in user
account. Old clients cannot poll jobs from the new backend. Coordinate
the deployment with the matching API and worker.

Local integrated check (with the sibling backend on port 8001 and web
preview running): `PYTHONPATH=/path/to/backend python tests/job_access_smoke.py`.
This uses an original synthetic exercise and no provider calls.

### Account access transport (Phase 27)

All staff, reverse, review, status polling and export network requests now
share the version-1 access-policy gate. Public configuration reads stay
uncredentialed. Before protected content requests, the client reads
`GET /api/v1/access-policy`, validates its version and shape, and requires
either a trusted loopback development build or a secure release build with
a current API access token. An unavailable policy, missing session,
unauthorized account, or unapproved destination never silently falls back
to guest uploads. The client attaches both the account and original
job capability on protected job reads/deletes, rejects redirects and
foreign API origins, omits cookies and does not automatically replay POSTs.

The same-origin future identity adapter registers a single callback with
`Sheet2TonicAccess.installTokenProvider`. It must return the approved
identity SDK's current API access token (the backend uses an explicit
signed access-token profile), not an ID token or an OpenAI key. No provider
or login UI is configured yet; the adapter does not store access tokens in
browser storage. Live identity, renewal, logout and clearing local user
drafts on account changes remain release gates.

The public build now requires a separately reviewed OSMD renderer bundle
and its matching license, passed as local build inputs:
`OSMD_BUNDLE_PATH`, `OSMD_BUNDLE_SHA256` (lowercase hex), and
`OSMD_LICENSE_PATH`. The build verifies the supplied bundle digest, copies
it and the license under `/assets/vendor/` and uses only a same-origin
renderer script. Verify the vendor source/version and recorded digest
independently before setting these inputs; a matching hash alone is not a
security audit. No audited bundle is included in this research checkpoint.
A non-local build intentionally fails without these inputs. The existing
`--local` development build still uses the CDN renderer and refuses all
account bearer credentials. Do not publish a local build.

Run `node --test tests/api-access.test.cjs` and, with the matching local
backend and build running, `python tests/auth_access_smoke.py`. These check
pre-upload failure, token placement, destination/redirect protection and
both browser workspaces. The existing actual staff and reverse smoke
tests remain required. No live identity or AI request is generated.

### Offline recognition packet review (Phase 28J)

The experimental reverse workspace can import private review packets built
by backend tools.local_tonic_review_packet from explicitly supplied local
measure crops. Enable ENABLE_LOCAL_TONIC_REVIEW=1 only on the matching
research backend to validate reviewed notation (default disabled).
The local browser verifies source pixel digests and shows crops with
separate advisory region evidence. It never derives notation from
suggested glyphs or submits pixel bytes; reviewers type complete traditional
notation and confirm the source, omissions, layout and conventions.
Validation yields an explicit request, not a rendered score. Applying it
to the editor is separate. Changing a reviewed field or file invalidates
the previous candidate. See backend docs/LOCAL_TONIC_REVIEW_WORKSPACE.md.

Run tests/local_review_smoke.py with LOCAL_REVIEW_FIXTURE set to a generated
private diagnostic review packet containing a single isolated R character,
one soprano measure in C major 1/4, using the matching local research backend
started with ENABLE_LOCAL_TONIC_REVIEW=1. No provider is called.

### Conversion planning (Phase 28N)

The optional local planner is available in the staff upload, typed tonic editor,
exact MusicXML import and tonic PDF/image review. It calls the matching backend
`POST /api/v1/conversion-agent/plan` through the existing account access
transport with `allow_openai: false`. For scans, only source type is sent;
supported uncompressed XML and typed notation are checked on the backend.
Compressed MXL and oversized XML retain their existing conversion workflows
without this planning control. Recommendations are advisory and never start a
job, request paid recognition, change the editor or export a file. Input
changes invalidate old plans and cancel in-flight requests; an unavailable or
incompatible response leaves ordinary conversion controls available.
Run `node --test tests/*.test.cjs` and, with the matching local backend and
local build running, `python tests/conversion_agent_smoke.py`.

### Complete silent measures

In explicit mode, use the actual quarter-note length of a completely
silent nominal measure: for example `R:5` in 5/4 or `R:11/2` in 11/8.
The matching backend now supports meter-length rests outside the
ordinary note-duration vocabulary when they fill an entire regular bar.
This does not allow arbitrary pitched durations or partial-bar rests.
The browser smoke includes the actual MusicXML/PDF download and exact
re-import of a 5/4 silent bar.

### Explicit key changes

Use the opening key selector and prefix every selected voice's changed
measure with `@key=G major; ` (followed by its explicit notes or rests).
All voices must agree at each change; the new key carries forward.
The matching research backend validates the pitches and tied notes,
and exact MusicXML import/export and PDF preserve the changes. Image
recognition and review append require a fixed key and meter without tuplets. Traditional
source modulation remains unsupported.

### Explicit time signature changes

Use `@meter=3/4; ` at the measure boundary in every voice. If both
change, use `@key=G major; @meter=3/4; ` in that order. Every bar
is validated against its local meter. Equal-duration changes (3/4 to
6/8) remain distinct and are preserved in MusicXML and PDF. The
normalization review verifies the complete key/meter schedule. A pickup
and complementary shortened closing bar must share the same meter.

### Explicit tuplet groups

Use `T3:2 d:1/3 r:1/3 m:1/3` for a triplet of three written eighth
notes. The ratios 2:3, 3:2, 4:3, 5:4, 6:4, 7:4, 9:8 are supported
for complete equal-written-value groups in one bar and voice. Exact
MusicXML import/export and staff PDF preserve the group. The editor
compares group locations and ratios in normalized responses. Nested,
mixed-value and cross-measure groups remain unsupported. Image
recognition, correction and automatic append remain tuplet-free.

### Explicit paired repeat signs

Use `@repeat=start;` and `@repeat=end;` before the events in every
voice, after key/meter changes, or `@repeat=both;` for a single full
repeated measure. Exact import, normalization, MusicXML and PDF retain
the written repeat signs without expanding measures. Only explicitly
paired, nonnested twice-played sections are supported; no ties crossing
repeat boundaries, repeat signs on shortened measures, complex jumps
or implicit starts. See alternate ending support below. Recognition, correction and append remain repeat-free.

### Explicit first and second endings

After a common repeat body, put `@repeat=end; @ending=1-both;` on
a one-bar first ending and `@ending=2-both;` on the immediately
following second ending. Use `1-start` / `1-stop` and `2-start` /
`2-stop` for multi-bar brackets (prefix each with `@ending=` and
terminate with a semicolon); the first stop must accompany the repeat
end. Use `2-discontinue` or `2-both-discontinue` for an open second
bracket. Every selected voice must declare identical endpoints.
Written measure count remains unchanged. The normalization contract
checks both bracket endpoints including stop versus discontinue.
No third/compound endings, jumps, nested repeats or signature changes
within the first ending. Optical recognition and append remain fixed-context.


### Explicit note-attached lyrics

Attach a numbered stanza directly to a pitched event, for example
`d:1[1|single|Ɔdɔ][2|single|Aseda]`. Stanzas 1–8 are ordered;
syllabic labels are `single`, `begin`, `middle`, `end`, or `-`
(absent). Explicit extensions use `[1|single|Ɔdɔ|start]`,
`[1|-||continue]` and `[1|-||stop]` on consecutive notes.
Use structured MusicXML or explicit editor notation only. Lyrics survive
normalization, exact import and export, including tuplets and ties.
Unsupported lyric forms fail explicitly. Image recognition/correction
and page append remain lyric-free.


### Scanned lyric line review (research)

With explicit notation in the editor, check local OCR availability,
choose an installed language, and select one cropped PNG/JPEG lyric
line (up to 2 MiB), voice, written measure and stanza. Inspect the
unreviewed OCR words and confidence, assign text manually to available
note starts, and explicitly confirm before applying. Only reviewed
additions are accepted; the returned score is checked against the
original. Existing lyrics and musical events are preserved. This
requires the matching opt-in research backend and installed local OCR
language data. No provider upload, automatic alignment or training.


### Advisory lyric geometry (research)

Find separated horizontal bands in a caller-cropped lyric-only block for
one measure, select an OCR row and stanza, then mark the horizontal pixel
positions of every written event, including rests, ties and occupied
stanzas. Suggest geometry-based matches; ambiguous, low-confidence and
conflicting entries are not copied. Explicitly copy clear matches into
empty review fields, correct them and confirm before applying. Existing
single-line/manual review stays available. This does not detect noteheads,
infer word splitting, or auto-attach lyrics.

### Candidate staff notehead positions (research)

After preparing a lyric row, choose a separate clean single-staff,
single-measure crop with the same horizontal source span and pixel scale.
Confirm the source selection, inspect the unreviewed candidate boxes and
explicitly copy supported complete ordered positions into empty anchor
fields. No existing position is overwritten. Unsupported event types
(rests, hollow heads, tuplets or non-supported durations), ambiguous
shapes and mismatched counts require manual positioning. The local
backend does not infer pitch, recognize the full score or apply lyrics.
Verify every position and text assignment before confirming the existing
additive lyric edit. No accuracy claim for real scans or deployment.

### Typed staff symbol candidates (research v2)

The staff crop review explicitly requests v2 geometry. It shows
filled/hollow head and canonical half/whole rest-block labels; mild
deskew retains original horizontal source coordinates. The client
checks the crop identity, bounds, sequence, expected written symbol
types and non-tuplet context before enabling copying. Other rests,
complex durations and uncertain or mismatched shapes remain manual.
Rest anchors remain blocking events and never become lyric slots.
The user must still review every copied position and separately confirm
all lyric additions. No full score inference or real-scan accuracy claim.

### Staff rhythm evidence (research v3)

The staff crop review requests v3. Canonical quarter and eighth rests
join the prior rectangular rest and head candidates. The review shows
tentative isolated-stem, stemless-head, flag and beam evidence. Clients
check source identity, candidate bounds, complete expected event types
and supported rhythm evidence before copying. Flags or beams do not
establish note length, so those placements, complex rhythms and
uncertain candidates remain manual. Rest anchors still never become
lyric slots. User review and confirmation are mandatory; no automatic
transcription or production accuracy claim.

### Staff duration candidates (research v4)

Staff crop review requests v4. Conservative isolated flag, uniform beam
and single-dot evidence provides advisory duration fractions. The
detected measure total is compared to the existing normalized written
total, and the client verifies each event's exact duration separately.
Unsupported counts, double dots and complex or unclear notation remain
manual. Matching totals alone do not enable copying. The reviewer
still verifies all source positions and only explicitly confirmed
additive lyrics are applied. No automatic notation conversion or
real-corpus accuracy claim.


### Advanced staff duration candidates (research v5)

The research client requests v5 from the existing staff crop endpoint.
It reviews conservative mixed full-beam and inward partial-beam evidence,
up to four attached flag/beam marks, and two compatible augmentation
dots. Validate the canonical rational duration of each candidate
from its mark and dot counts, the normalized written event sequence,
measure total, source identity and bounds. Equal-total reordered
events never enable copy; unresolved or unsupported evidence remains
manual. Earlier API versions remain available; this is not score
reconstruction. Shorter and dotted rests, more complex beams, tuplets
and unvalidated scan layouts still require manual review. No real-corpus
accuracy claim, training or production deployment.

Dependency-free checks: `node --test tests/staff_duration_contract.test.cjs`.
A focused local browser/API exercise is available via
`python tests/staff_advanced_duration_smoke.py` (requires Playwright,
Chromium and configured local English lyric OCR, not engraving or AI).


### Extended isolated rest candidates (research v6)

The research client now requests v6. Supported isolated one-, two-,
three- and four-hook rests and canonical whole/half/quarter rests may
carry zero, one or two candidate augmentation dots. Check rest kind,
`rest_shape` evidence, no stem, null note mark count, dot factor and
the exact canonical rational duration; compare every ordered event and
the measure total. Uncertain or incompatible evidence leaves positions
manual, and rests remain blocked as lyric slots. Earlier API versions
remain available. Complex, multi-measure and overlapping rests, shorter
than sixty-fourth and unclear glyphs stay manual. This does not claim
real-corpus accuracy, model training or deployment.
