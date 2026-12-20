-- Northstar Cloud B2B SaaS & Analytics Sample Database
-- Deterministic seed spanning 2025-07-01 through 2026-12-20

SELECT setseed(0.4242);

CREATE TYPE region_code AS ENUM ('NA', 'EMEA', 'APAC', 'LATAM');
CREATE TYPE org_segment AS ENUM ('Enterprise', 'Mid-Market', 'Startup');
CREATE TYPE user_role AS ENUM ('owner', 'admin', 'analyst', 'viewer');
CREATE TYPE subscription_status AS ENUM ('active', 'trialing', 'past_due', 'canceled');
CREATE TYPE billing_cycle AS ENUM ('monthly', 'annual');
CREATE TYPE order_status AS ENUM ('paid', 'pending', 'refunded', 'failed');
CREATE TYPE sales_channel AS ENUM ('self_serve', 'sales_led', 'partner');
CREATE TYPE refund_reason AS ENUM ('duplicate', 'dissatisfied', 'billing_error', 'downgrade');

CREATE TABLE categories (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT
);
COMMENT ON TABLE categories IS 'Product categories for Northstar Cloud platform offerings.';

CREATE TABLE plans (
  id SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  monthly_price_cents INTEGER NOT NULL,
  annual_price_cents INTEGER NOT NULL,
  max_seats INTEGER NOT NULL
);
COMMENT ON TABLE plans IS 'Subscription pricing tiers (Free, Starter, Growth, Enterprise).';

CREATE TABLE organizations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  region region_code NOT NULL,
  segment org_segment NOT NULL,
  industry TEXT NOT NULL,
  country TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
COMMENT ON TABLE organizations IS 'Customer organizations using Northstar Cloud.';
COMMENT ON COLUMN organizations.segment IS 'Account size tier: Enterprise, Mid-Market, or Startup.';

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'viewer',
  is_active BOOLEAN NOT NULL DEFAULT true,
  last_active_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
COMMENT ON TABLE users IS 'Individual seats belonging to customer organizations.';

CREATE TABLE products (
  id SERIAL PRIMARY KEY,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  gross_margin_pct NUMERIC(5,2) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);
COMMENT ON TABLE products IS 'Add-on modules, credit packs, and platform SKUs.';

CREATE TABLE subscriptions (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER NOT NULL REFERENCES organizations(id),
  plan_id INTEGER NOT NULL REFERENCES plans(id),
  status subscription_status NOT NULL,
  cycle billing_cycle NOT NULL,
  seats INTEGER NOT NULL,
  mrr_cents INTEGER NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  canceled_at TIMESTAMPTZ
);
COMMENT ON TABLE subscriptions IS 'Recurring SaaS subscriptions tracking Monthly Recurring Revenue (MRR).';
COMMENT ON COLUMN subscriptions.mrr_cents IS 'Normalized monthly recurring revenue in USD cents.';

CREATE TABLE orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  organization_id INTEGER NOT NULL REFERENCES organizations(id),
  region region_code NOT NULL,
  channel sales_channel NOT NULL,
  status order_status NOT NULL,
  subtotal_cents INTEGER NOT NULL,
  discount_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  ordered_at TIMESTAMPTZ NOT NULL
);
COMMENT ON TABLE orders IS 'One-time and expansion orders placed by organizations.';
COMMENT ON COLUMN orders.total_cents IS 'Final charged order total in USD cents (subtotal - discount + tax).';

CREATE TABLE order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL,
  line_total_cents INTEGER NOT NULL
);
COMMENT ON TABLE order_items IS 'Product line items belonging to each order.';

CREATE TABLE refunds (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL,
  reason refund_reason NOT NULL,
  refunded_at TIMESTAMPTZ NOT NULL
);
COMMENT ON TABLE refunds IS 'Issued refunds linked back to original orders.';

-- Seed Categories
INSERT INTO categories (slug, name, description) VALUES
  ('analytics', 'Analytics', 'Core BI dashboards, cohort explorers, and anomaly detection'),
  ('pipelines', 'Data Pipelines', 'Managed CDC syncs, warehouse connectors, and transforms'),
  ('ai-credits', 'AI Credits', 'Usage-based natural language SQL and forecasting compute packs'),
  ('security', 'Security Add-ons', 'SSO/SAML, private networking, audit exports, and RBAC packs');

-- Seed Plans
INSERT INTO plans (code, name, monthly_price_cents, annual_price_cents, max_seats) VALUES
  ('free', 'Free', 0, 0, 3),
  ('starter', 'Starter', 4900, 46800, 10),
  ('growth', 'Growth', 19900, 190800, 50),
  ('enterprise', 'Enterprise', 89900, 862800, 500);

-- Seed Products (16 SKUs)
INSERT INTO products (category_id, sku, name, unit_price_cents, gross_margin_pct, is_active) VALUES
  (1, 'AN-DASH-PRO', 'Executive Dashboard Pack', 29900, 88.50, true),
  (1, 'AN-COHORT', 'Cohort & Retention Studio', 19900, 86.00, true),
  (1, 'AN-EMBED', 'Embedded Analytics SDK', 49900, 82.00, true),
  (1, 'AN-ALERT', 'Anomaly Alerting Engine', 14900, 90.00, true),
  (2, 'PL-CDC-10', 'Postgres CDC Connector (10M rows)', 34900, 74.50, true),
  (2, 'PL-WH-SYNC', 'Snowflake/BigQuery Sync', 44900, 76.00, true),
  (2, 'PL-DBT-RUN', 'Managed Transform Runners', 24900, 79.00, true),
  (2, 'PL-STREAM', 'Real-Time Kafka Bridge', 59900, 71.00, true),
  (3, 'AI-10K', 'AI Query Credits (10K)', 9900, 62.00, true),
  (3, 'AI-100K', 'AI Query Credits (100K)', 69900, 66.50, true),
  (3, 'AI-FORECAST', 'Auto-Forecasting Pack', 39900, 69.00, true),
  (3, 'AI-DEDICATED', 'Dedicated Inference Burst', 129900, 58.00, true),
  (4, 'SC-SSO', 'SAML SSO & SCIM Provisioning', 24900, 92.00, true),
  (4, 'SC-PRIVLINK', 'PrivateLink VPC Peering', 69900, 85.00, true),
  (4, 'SC-AUDIT', 'SOC2 Audit Trail Export', 19900, 94.00, true),
  (4, 'SC-HIPAA', 'Compliance Vault Add-on', 99900, 83.00, true);

-- Seed 60 Organizations
INSERT INTO organizations (name, region, segment, industry, country, created_at)
SELECT
  company_names.name,
  (ARRAY['NA','NA','EMEA','EMEA','APAC','LATAM']::region_code[])[1 + floor(random() * 6)::int],
  CASE
    WHEN gs <= 15 THEN 'Enterprise'::org_segment
    WHEN gs <= 38 THEN 'Mid-Market'::org_segment
    ELSE 'Startup'::org_segment
  END,
  (ARRAY['Fintech','Healthcare','SaaS','E-Commerce','Logistics','Media','Manufacturing','Energy'])[1 + floor(random() * 8)::int],
  (ARRAY['United States','Germany','United Kingdom','Canada','France','Japan','Australia','Brazil','Netherlands','Singapore'])[1 + floor(random() * 10)::int],
  TIMESTAMP '2025-07-01 09:00:00+00' + (random() * 480) * INTERVAL '1 day'
FROM generate_series(1, 60) AS gs
CROSS JOIN LATERAL (
  SELECT (ARRAY[
    'Acme Systems','Vertex Labs','Meridian Health','Cobalt Freight','Harbor Retail',
    'Kestrel AI','Beacon Financial','Loomis Cloud','Solstice Bio','Stratos Energy',
    'Redwood Analytics','Canyon Logistics','Helios Payments','Tundra Media','Mosaic Ops',
    'Vanguard Goods','Atlas Mobility','Pinnacle Health','Quartz Commerce','Nova Robotics',
    'Summit Grid','Cascade Data','Orbit Telecom','Horizon Bank','Polaris Supply',
    'Kinetic Labs','Saffron Foods','Foundry Tech','Onyx Security','Veridian Energy',
    'Driftwood Travel','Alpen Software','Nordic Mart','Civic Transit','Boreal Cloud',
    'Indigo Bio','Keystone Legal','Vector Health','Pulse Fintech','Granite Works',
    'Aether Compute','Maple Retail','Fjord Marine','Crestline Foods','Citadel Pay',
    'Nimbus Ops','Signal Media','Relay Freight','Bridgepoint HR','Terrace Home',
    'Silverline Rail','Cedar Health','Monarch Apparel','Halcyon Labs','Ironclad Risk',
    'Trellis Ag','Quarry Mining','Brightpath Edu','Clearwater Utilities','Apex Sports'
  ])[gs] AS name
) AS company_names;

-- Seed 240 Users (4 per org)
INSERT INTO users (organization_id, email, full_name, role, is_active, last_active_at, created_at)
SELECT
  o.id,
  'user' || o.id || '_' || u_idx || '@' || lower(regexp_replace(o.name, '[^a-zA-Z0-9]', '', 'g')) || '.example',
  (ARRAY['Maya','Liam','Sofia','Noah','Elena','Lucas','Chloe','Mateo','Hannah','Aria','Julian','Priya','Omar','Nora','Felix','Zoe'])[1 + ((o.id + u_idx * 3) % 16)]
    || ' ' ||
  (ARRAY['Chen','Patel','Schmidt','Silva','Kim','Garcia','Miller','Dubois','Sato','Andersson','Novak','Rossi'])[1 + ((o.id * 2 + u_idx) % 12)],
  CASE u_idx
    WHEN 1 THEN 'owner'::user_role
    WHEN 2 THEN 'admin'::user_role
    WHEN 3 THEN 'analyst'::user_role
    ELSE 'viewer'::user_role
  END,
  random() > 0.08,
  CASE WHEN random() > 0.12 THEN TIMESTAMP '2026-12-20 12:00:00+00' - (random() * 45) * INTERVAL '1 day' ELSE NULL END,
  o.created_at + (u_idx * 2) * INTERVAL '1 day'
FROM organizations o
CROSS JOIN generate_series(1, 4) AS u_idx;

-- Seed Subscriptions (80 total: 1 current per org + 20 historical upgrades/churns)
INSERT INTO subscriptions (organization_id, plan_id, status, cycle, seats, mrr_cents, started_at, canceled_at)
SELECT
  o.id,
  p.id,
  CASE
    WHEN r < 0.72 THEN 'active'::subscription_status
    WHEN r < 0.84 THEN 'trialing'::subscription_status
    WHEN r < 0.90 THEN 'past_due'::subscription_status
    ELSE 'canceled'::subscription_status
  END,
  CASE WHEN random() > 0.45 THEN 'annual'::billing_cycle ELSE 'monthly'::billing_cycle END,
  CASE o.segment
    WHEN 'Enterprise' THEN 45 + floor(random() * 140)::int
    WHEN 'Mid-Market' THEN 12 + floor(random() * 32)::int
    ELSE 3 + floor(random() * 8)::int
  END,
  CASE o.segment
    WHEN 'Enterprise' THEN p.monthly_price_cents + floor(random() * 180000)::int
    WHEN 'Mid-Market' THEN p.monthly_price_cents + floor(random() * 45000)::int
    ELSE p.monthly_price_cents
  END,
  o.created_at + INTERVAL '1 day',
  CASE WHEN r >= 0.90 THEN LEAST(TIMESTAMP '2026-12-15 00:00:00+00', o.created_at + (60 + floor(random() * 240)::int) * INTERVAL '1 day') ELSE NULL END
FROM organizations o
CROSS JOIN LATERAL (SELECT random() AS r) rnd
CROSS JOIN LATERAL (
  SELECT id, monthly_price_cents
  FROM plans
  WHERE code = CASE o.segment
    WHEN 'Enterprise' THEN 'enterprise'
    WHEN 'Mid-Market' THEN CASE WHEN random() > 0.25 THEN 'growth' ELSE 'enterprise' END
    ELSE CASE WHEN random() > 0.35 THEN 'starter' ELSE 'free' END
  END
) p;

INSERT INTO subscriptions (organization_id, plan_id, status, cycle, seats, mrr_cents, started_at, canceled_at)
SELECT
  o.id,
  2,
  'canceled'::subscription_status,
  'monthly'::billing_cycle,
  8,
  4900,
  o.created_at,
  o.created_at + INTERVAL '75 days'
FROM organizations o
WHERE o.id <= 20;

-- Seed 1,440 Orders spanning 2025-07-01 to 2026-12-19 with realistic growth curve
WITH raw_orders AS (
  SELECT
    gs,
    1 + floor(random() * 60)::int AS org_id,
    TIMESTAMP '2025-07-01 00:00:00+00'
      + (power(random(), 0.78) * 536) * INTERVAL '1 day'
      + floor(random() * 86400) * INTERVAL '1 second' AS ordered_at,
    (ARRAY['self_serve','self_serve','sales_led','sales_led','partner']::sales_channel[])[1 + floor(random() * 5)::int] AS channel,
    random() AS st_rand
  FROM generate_series(1, 1440) AS gs
)
INSERT INTO orders (
  order_number, organization_id, region, channel, status,
  subtotal_cents, discount_cents, tax_cents, total_cents, currency, ordered_at
)
SELECT
  'ORD-' || lpad(ro.gs::text, 5, '0'),
  o.id,
  o.region,
  ro.channel,
  CASE
    WHEN ro.st_rand < 0.84 THEN 'paid'::order_status
    WHEN ro.st_rand < 0.90 THEN 'pending'::order_status
    WHEN ro.st_rand < 0.96 THEN 'refunded'::order_status
    ELSE 'failed'::order_status
  END,
  0, 0, 0, 0, 'USD',
  ro.ordered_at
FROM raw_orders ro
JOIN organizations o ON o.id = ro.org_id;

-- Seed 1–3 Order Items per order
INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents, line_total_cents)
SELECT
  o.id,
  p.id,
  qty,
  p.unit_price_cents,
  p.unit_price_cents * qty
FROM orders o
CROSS JOIN LATERAL (SELECT 1 + floor(random() * 3)::int AS item_count) ic
CROSS JOIN LATERAL generate_series(1, ic.item_count) AS idx
CROSS JOIN LATERAL (
  SELECT id, unit_price_cents
  FROM products
  WHERE id = 1 + ((o.id * 7 + idx * 5 + floor(random() * 16)::int) % 16)
) p
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN idx = 1 THEN 1 + floor(random() * 3)::int
    ELSE 1 + floor(random() * 2)::int
  END AS qty
) q;

-- Roll up Order totals from Order Items
WITH totals AS (
  SELECT order_id, SUM(line_total_cents)::int AS sub
  FROM order_items
  GROUP BY order_id
)
UPDATE orders o
SET
  subtotal_cents = t.sub,
  discount_cents = CASE WHEN o.channel = 'sales_led' THEN round(t.sub * 0.10)::int ELSE round(t.sub * 0.03)::int END,
  tax_cents = round((t.sub - CASE WHEN o.channel = 'sales_led' THEN round(t.sub * 0.10)::int ELSE round(t.sub * 0.03)::int END) * 0.08)::int,
  total_cents = (t.sub - CASE WHEN o.channel = 'sales_led' THEN round(t.sub * 0.10)::int ELSE round(t.sub * 0.03)::int END)
    + round((t.sub - CASE WHEN o.channel = 'sales_led' THEN round(t.sub * 0.10)::int ELSE round(t.sub * 0.03)::int END) * 0.08)::int
FROM totals t
WHERE o.id = t.order_id;

-- Seed Refunds for refunded orders
INSERT INTO refunds (order_id, amount_cents, reason, refunded_at)
SELECT
  o.id,
  CASE WHEN random() > 0.35 THEN o.total_cents ELSE round(o.total_cents * 0.5)::int END,
  (ARRAY['duplicate','dissatisfied','billing_error','downgrade']::refund_reason[])[1 + floor(random() * 4)::int],
  LEAST(TIMESTAMP '2026-12-20 00:00:00+00', o.ordered_at + (2 + floor(random() * 21)::int) * INTERVAL '1 day')
FROM orders o
WHERE o.status = 'refunded';

-- Analytics Views
CREATE VIEW daily_revenue_metrics AS
SELECT
  date_trunc('day', o.ordered_at)::date AS metric_date,
  o.region,
  COUNT(*) FILTER (WHERE o.status = 'paid') AS paid_orders,
  COUNT(*) FILTER (WHERE o.status = 'refunded') AS refunded_orders,
  COALESCE(SUM(o.total_cents) FILTER (WHERE o.status = 'paid'), 0) / 100.0 AS gross_revenue_usd,
  COALESCE(SUM(r.amount_cents), 0) / 100.0 AS refunded_usd,
  COUNT(DISTINCT o.organization_id) AS active_orgs
FROM orders o
LEFT JOIN refunds r ON r.order_id = o.id
GROUP BY 1, 2;
COMMENT ON VIEW daily_revenue_metrics IS 'Daily paid orders, gross revenue (USD), refunds, and active orgs by region.';

CREATE VIEW monthly_org_revenue AS
SELECT
  date_trunc('month', o.ordered_at)::date AS month,
  org.name AS organization_name,
  org.segment,
  org.region,
  COUNT(*) AS order_count,
  ROUND(SUM(o.total_cents) / 100.0, 2) AS revenue_usd
FROM orders o
JOIN organizations org ON org.id = o.organization_id
WHERE o.status = 'paid'
GROUP BY 1, 2, 3, 4;
COMMENT ON VIEW monthly_org_revenue IS 'Monthly paid order count and revenue by customer organization.';

-- Helpful Indexes
CREATE INDEX idx_orders_ordered_at ON orders (ordered_at);
CREATE INDEX idx_orders_org_id ON orders (organization_id);
CREATE INDEX idx_orders_status ON orders (status);
CREATE INDEX idx_order_items_order_id ON order_items (order_id);
CREATE INDEX idx_subscriptions_org_id ON subscriptions (organization_id);
CREATE INDEX idx_refunds_order_id ON refunds (order_id);

ANALYZE;

-- Read-only role for safe default connection
CREATE ROLE sample_ro WITH LOGIN PASSWORD 'sample_ro_local_dev';
GRANT CONNECT ON DATABASE northstar_analytics TO sample_ro;
GRANT USAGE ON SCHEMA public TO sample_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO sample_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO sample_ro;
ALTER ROLE sample_ro SET default_transaction_read_only = on;
