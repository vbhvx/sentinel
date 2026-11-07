export type Block =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string }
  | { t: 'h3'; text: string }
  | { t: 'ul'; items: string[] }
  | { t: 'code'; text: string }
  | { t: 'table'; head: string[]; rows: string[][] }

export interface DocPage { slug: string; title: string; summary: string; blocks: Block[] }

export const DOCS: DocPage[] = [
  {
    slug: 'quick-start', title: 'Quick start', summary: 'From a new account to your first breach alert in about ten minutes.',
    blocks: [
      { t: 'p', text: 'Everything in Sentinel is a simulation. The instruments are fictional, the prices are generated, the funds are virtual, billing and e-mail are simulated. It measures risk; it is not advice.' },
      { t: 'ul', items: [
        'Sign up and finish the four setup steps. Step 3 creates your first portfolio and lets you import positions from a CSV, type them in, or load the sample.',
        'Open the portfolio. The risk dashboard shows leverage, top 5 weight, HHI with effective N, and max drawdown, plus the exposure treemap.',
        'Open Limits and add: single position weight at most 15%. The status bar shows the current value (ACME at 14%) and the headroom.',
        'Add a snapshot. Choose the sample "next day", which pushes ACME to 19% of NAV. An alert opens within the same request.',
        'Open the alert, read the contributors, acknowledge it with a note. Then open Drawdown and switch the window to 1Y to see the maximum-drawdown window highlighted.',
      ] },
      { t: 'h', text: 'A CSV to start from' },
      { t: 'code', text: 'symbol,quantity,price,currency,asset_class,sector,region\nACME,1400,100.00,USD,Equity,Technology,North America\nNIMBUS,1558,64.20,USD,Equity,Technology,North America\nGOVT10,914,98.40,USD,Bond,Government,North America' },
      { t: 'p', text: 'Only symbol and quantity are required. A missing price is filled with the last known price for up to three days (flagged stale) and the position is left out after that. Cash and the net external flow of the day are entered next to the file.' },
    ],
  },
  {
    slug: 'metrics', title: 'Metric definitions', summary: 'Weights, HHI, effective N, top-N, leverage, drawdown and VaR, with worked examples.',
    blocks: [
      { t: 'p', text: 'Every formula below has a worked example, and the same numbers are the unit tests that run on every change. The model version stored with each metric is risk-1.0.0.' },
      { t: 'h', text: 'Weights and exposure' },
      { t: 'code', text: 'MV_i   = quantity_i x price_i x fx_i            market value in the portfolio currency\nNAV    = sum(MV_i) + cash\nw_i    = MV_i / NAV                              weight of NAV\ngross  = sum |MV_i|     net = sum MV_i          leverage = gross / NAV\na_i    = |MV_i| / gross                         absolute weight, sums to 1' },
      { t: 'p', text: 'Short positions have negative market value. Concentration uses absolute weights normalised by gross, so long, short and mixed books are handled the same way. Exposure is also broken down by asset class, sector, region, currency and side (long or short).' },
      { t: 'h', text: 'Concentration' },
      { t: 'code', text: 'HHI        = sum a_i^2                 between 1/n and 1\neffective N = 1 / HHI                  the number of equal positions with the same HHI\ntop-k      = sum of the k largest a_i\nsector HHI = HHI over sector shares of gross exposure\nmax position weight = max |MV_i| / NAV' },
      { t: 'table', head: ['Example', 'Result'], rows: [['absolute weights 40, 30, 20, 10 (percent)', 'HHI = 0.16 + 0.09 + 0.04 + 0.01 = 0.30, effective N = 3.33, top 1 = 0.40, top 3 = 0.90'], ['five equal positions', 'HHI = 0.20, effective N = 5'], ['long 60, short 40', 'a = 0.6 and 0.4, gross = 100']] },
      { t: 'h', text: 'Drawdown' },
      { t: 'p', text: 'Drawdown is computed on a time-weighted index so external cash flows do not count as returns. net_flow is money added to (positive) or taken out of (negative) the portfolio during the day and is treated as arriving at the start of that day.' },
      { t: 'code', text: 'r_t    = NAV_t / (NAV_(t-1) + flow_t) - 1      daily return\nI_t    = I_(t-1) x (1 + r_t),  I_0 = 1          index\npeak_t = max(I_0 .. I_t)\ndd_t   = I_t / peak_t - 1                       0 or negative\nmax drawdown = min dd_t\ndays since peak = days since the index last equalled its peak\nrecovery = first date after the trough with I_t >= the peak it fell from' },
      { t: 'table', head: ['Example NAV path (no flows)', 'Result'], rows: [['100, 120, 90, 110, 130', 'peak 120, trough 90, max drawdown = 90/120 - 1 = -25%, recovered on the day NAV reaches 130'], ['100, then +100 deposited and NAV 190', 'the day return is 190 / (100 + 100) - 1 = -5%, not +90%']] },
      { t: 'h', text: 'Historical VaR (simplified)' },
      { t: 'p', text: 'One-day VaR at 95% or 99% is the negative of the 5th (or 1st) percentile of the last 252 daily returns, with linear interpolation between observations. It needs at least 60 observations, otherwise the value is insufficient_history. It is historical and simplified: no covariance, no tails, no scenarios. Treat it as a way to learn the idea, not as a regulatory number.' },
      { t: 'h', text: 'Missing prices and coverage' },
      { t: 'p', text: 'A position with no price on the snapshot date uses the last price seen for that symbol in the same portfolio, if it is within the stale limit (default 3 days), and is flagged stale. Beyond the limit it is excluded and the coverage percentage drops. Coverage is the share of positions with a usable price, by count. Below 90% a data-quality alert opens.' },
    ],
  },
  {
    slug: 'limits-alerts', title: 'Limits and alerts', summary: 'How a rule becomes an alert, and the lifecycle of one.',
    blocks: [
      { t: 'p', text: 'A limit states a rule that must hold: metric, scope, operator, threshold, severity and cooldown. Example: single position weight <= 15%, severity WARN. A breach is the rule failing.' },
      { t: 'table', head: ['Metric', 'What it measures', 'Scope'], rows: [['max_position_weight', 'largest |MV| / NAV', 'portfolio'], ['bucket_weight', 'gross of a sector, asset class, region or currency / NAV; bucket * checks the largest', 'dimension and bucket'], ['leverage, gross_exposure, net_exposure_pct', 'exposure', 'portfolio'], ['top1, top3, top5, top10, hhi, effective_n, sector_hhi, asset_hhi', 'concentration', 'portfolio'], ['drawdown, max_drawdown', 'depth as a positive number (0.20 means 20% below the peak)', 'portfolio'], ['coverage_pct', 'price coverage in percentage points', 'portfolio'], ['var95, var99', 'historical one-day VaR', 'portfolio']] },
      { t: 'h', text: 'Lifecycle' },
      { t: 'ul', items: [
        'Limits are evaluated on every new snapshot that is the newest of its portfolio. A backfill of older dates never alerts about the past.',
        'A breach with no live alert opens a new alert (OPEN). A breach with a live alert updates it. An ACKNOWLEDGED alert stays acknowledged while the breach lasts.',
        'An alert resolves automatically only when the value is back beyond the threshold by 5% of the threshold (hysteresis). Example: limit 15%, resolves at 14.25% or below. A value between 14.25% and 15% leaves a live alert open.',
        'A breach after RESOLVED opens a new alert with a new id. Cooldown (minutes) suppresses the notification, not the alert, when the limit notified inside that window.',
        'If the breach grows by 20% of the threshold beyond the line, the alert escalates once: severity moves up one step (INFO to WARN, WARN to CRITICAL) and alert.escalated is emitted.',
        'Acknowledging needs the analyst role or above and takes an optional note. If two people try at once, the second gets a 409 with the current state.',
      ] },
      { t: 'h', text: 'Who can change what' },
      { t: 'table', head: ['Capability', 'viewer', 'analyst', 'admin', 'owner'], rows: [['view risk and alerts', 'yes', 'yes', 'yes', 'yes'], ['acknowledge alerts', 'no', 'yes', 'yes', 'yes'], ['edit portfolios, snapshots, limits', 'no', 'yes', 'yes', 'yes'], ['edit a locked limit', 'no', 'no', 'yes', 'yes'], ['manage members, keys, webhooks', 'no', 'no', 'yes', 'yes'], ['billing, delete workspace', 'no', 'no', 'no', 'yes']] },
      { t: 'p', text: 'A portfolio can be restricted: owners and admins always see it, everyone else needs a grant (view or edit) on that portfolio. Limits marked locked can be changed by admins only.' },
    ],
  },
  {
    slug: 'snapshots-api', title: 'Snapshots API', summary: 'Push holdings by date, import CSV, read risk results.',
    blocks: [
      { t: 'p', text: 'Base path /v1. Authenticate with Authorization: Bearer snk_<prefix>_<secret>. Money is a decimal string; ratios are JSON numbers rounded to 6 decimal places. Errors are RFC 9457 problem+json with a stable code.' },
      { t: 'code', text: 'PUT /v1/portfolios/pf_.../snapshots/2026-06-30     scope snapshot:write\n{ "cash": "12500.00", "net_flow": "0",\n  "positions": [ { "symbol": "ACME", "quantity": "400", "price": "88.10", "currency": "USD", "sector": "Technology" } ] }\n\n201 { "snapshot_id": "snap_...", "as_of": "2026-06-30", "version": 1, "status": "ready", "warnings": { "stale": [], "excluded": [] } }' },
      { t: 'ul', items: [
        'PUT is idempotent by date: 201 when the date is new, 200 when it replaces a snapshot (the version increases). Unknown fields are rejected (422). NaN, Infinity, a negative price, a short position in a long-only portfolio, an unknown currency, a future date and more positions than your plan allows are all rejected before any number is computed.',
        'The compute step runs when the snapshot is stored; status is ready, or failed with an error that says why. In a deployment where the worker is separate, the status can be computing: poll GET /v1/portfolios/{id}/risk/latest.',
        'POST /v1/portfolios/{id}/snapshots:csv?as_of=2026-06-30&cash=12500 with Content-Type: text/csv imports a file. A bad row rejects the whole file and names the line. Larger than 1 MB is 413; the wrong media type is 415.',
        'The body is limited to 8 MB. Limits per key: 20 reads and 5 writes a second; what-if 6 a minute. A 429 carries Retry-After.',
      ] },
      { t: 'h', text: 'Reading results' },
      { t: 'code', text: 'GET /v1/portfolios/pf_.../risk/latest        scope risk:read\n{ "as_of": "2026-06-30", "nav": "1004210.55", "hhi": 0.214, "effective_n": 4.67, "top5": 0.81, "drawdown": -0.183,\n  "max_drawdown": -0.221, "alerts_open": 2, "coverage_pct": 98.6, "model_version": "risk-1.0.0", "inputs_hash": "..." }' },
      { t: 'p', text: 'NO_SNAPSHOT (409) means the portfolio has nothing computed yet. STALE_PRICES is not an error: latest returns stale_prices and excluded_symbols next to the numbers.' },
    ],
  },
  {
    slug: 'webhooks', title: 'Webhooks', summary: 'Signed alert events, retries and how to verify them.',
    blocks: [
      { t: 'p', text: 'Create webhooks in Security (an admin with a verified e-mail), choose events, and keep the signing secret that is shown once. Events: alert.opened, alert.escalated, alert.resolved, risk.computed. Only https URLs on public hosts are accepted; private, loopback and link-local addresses are refused, redirects are never followed and the timeout is 5 seconds.' },
      { t: 'code', text: 'POST https://your.endpoint/hook\nSentinel-Event-Id: 3b6d...\nSentinel-Event-Type: alert.opened\nSentinel-Signature: t=1782820000,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with your secret>\n\n{ "id": "3b6d...", "type": "alert.opened", "created_at": "...", "data": { "alert_id": "alt_...", "portfolio_id": "pf_...", "severity": "WARN", "value": 0.19, "threshold": 0.15, ... } }' },
      { t: 'ul', items: [
        'Delivery is at-least-once. De-duplicate on the event id, which is stable across retries.',
        'A non-2xx answer or a timeout is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, then the delivery is marked dead. The Security page shows the delivery log.',
        'In this build no HTTP request leaves the server: a simulated transport answers each delivery locally (hosts containing "fail" answer 500, "timeout" times out) so you can see signing, retries and dead letters without a real endpoint.',
        'Webhooks of a deactivated account are paused.',
      ] },
    ],
  },
  {
    slug: 'api-reference', title: 'API reference', summary: 'Every endpoint, scope and error code.',
    blocks: [
      { t: 'table', head: ['Method and path', 'Scope or role', 'Success', 'Errors'], rows: [
        ['POST /v1/portfolios', 'snapshot:write', '201', '400, 402, 409'],
        ['GET /v1/portfolios, GET /v1/portfolios/{id}', 'risk:read', '200', '404'],
        ['PUT /v1/portfolios/{id}/snapshots/{date}', 'snapshot:write', '200 or 201', '400, 413, 422'],
        ['POST /v1/portfolios/{id}/snapshots:csv', 'snapshot:write', '202', '400, 413, 415, 422'],
        ['GET /v1/portfolios/{id}/snapshots?from=&to=', 'risk:read', '200', '400'],
        ['GET /v1/portfolios/{id}/risk/latest', 'risk:read', '200', '404, 409 NO_SNAPSHOT'],
        ['GET .../risk/exposure?by=sector&as_of=', 'risk:read', '200', '400'],
        ['GET .../risk/concentration?as_of=', 'risk:read', '200', ''],
        ['GET .../risk/drawdown?from=&to=', 'risk:read', '200', ''],
        ['GET .../risk/series?metric=hhi&from=&to=&resolution=', 'risk:read', '200', '400 UNKNOWN_METRIC'],
        ['POST .../risk/what-if', 'risk:read', '200', '400, 422, 429'],
        ['GET, POST /v1/portfolios/{id}/limits; PUT, DELETE .../limits/{limitId}', 'read: risk:read; write: analyst session', '200, 201, 204', '400, 403, 409 LIMIT_CONFLICT'],
        ['GET /v1/alerts?status=open&severity=', 'alert:read', '200', '400'],
        ['GET /v1/alerts/{id}', 'alert:read', '200', '404'],
        ['POST /v1/alerts/{id}/acknowledge', 'analyst session', '200', '404, 409'],
        ['POST /v1/alerts/{id}/resolve', 'analyst session', '200', '409'],
        ['GET, POST, DELETE /v1/classifications', 'analyst session', '200, 204', '422 INVALID_CLASSIFICATION'],
        ['GET, POST, PATCH, DELETE /v1/webhooks', 'admin session', '200, 201, 204', '400, 403'],
        ['GET, POST, DELETE /v1/api-keys', 'admin session, password step-up', '200, 201, 204', '401, 403'],
        ['GET /v1/stream/alerts (SSE)', 'alert:read', '200', '401'],
        ['GET /healthz, /readyz', 'none', '200', '503'],
      ] },
      { t: 'p', text: 'What-if body: { "trades": [ { "action": "sell_pct", "symbol": "ACME", "pct": 20 } ] }. Actions are sell_pct, sell and buy. The response has before and after metrics and which limits would breach. Nothing is saved.' },
      { t: 'p', text: 'The alert stream sends alert.opened, alert.updated, alert.escalated, alert.acknowledged, alert.resolved, metrics.ready and snapshot.failed, with a heartbeat comment every 25 seconds. Reconnect with Last-Event-ID to resume.' },
      { t: 'h', text: 'Error codes' },
      { t: 'table', head: ['Code', 'Status', 'Meaning'], rows: [['NO_SNAPSHOT', '409', 'Nothing computed yet for this portfolio'], ['UNKNOWN_METRIC', '400', 'The metric is not one of the allowed names'], ['LIMIT_CONFLICT', '409', 'A duplicate or unsatisfiable limit'], ['INVALID_CLASSIFICATION', '422', 'Asset class, sector or region is not valid'], ['QUOTA_EXCEEDED', '402', 'The plan limit was reached'], ['PAYLOAD_TOO_LARGE', '413', 'Body or file too large'], ['UNSUPPORTED_MEDIA', '415', 'Wrong content type'], ['COMPUTE_TIMEOUT', '504', 'A computation exceeded its time budget'], ['RATE_LIMITED', '429', 'Retry-After says when']] },
    ],
  },
]

export const docBySlug = (slug: string): DocPage | undefined => DOCS.find((d) => d.slug === slug)
