-- 0008_pgvector_policies.sql
-- Search by meaning, in the same database and under the same row-level
-- security as every other business row.
--
-- pgvector adds the `vector` type and the cosine-distance operator `<=>`.
-- Passages and their embeddings are ordinary rows: org_id first, forced RLS.

CREATE EXTENSION IF NOT EXISTS vector;

-- One row per policy document (a short list of numbered rules).
CREATE TABLE IF NOT EXISTS sales.policy_documents (
  org_id      text NOT NULL,
  document_id text NOT NULL,
  title       text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id),
  CHECK (document_id <> ''),
  CHECK (title <> '')
);

-- One row per rule: the passage, its line number in the document, its vector.
CREATE TABLE IF NOT EXISTS sales.policy_passages (
  org_id      text NOT NULL,
  document_id text NOT NULL,
  line        integer NOT NULL,
  content     text NOT NULL,
  embedding   vector(1024),
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id)
    REFERENCES sales.policy_documents (org_id, document_id) ON DELETE CASCADE,
  CHECK (line > 0),
  CHECK (content <> '')
);

-- Product descriptions, embedded so products can be found by meaning too.
ALTER TABLE sales.products ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE sales.products ADD COLUMN IF NOT EXISTS description_embedding vector(1024);

-- One plain sentence per sample product, so a description search has something to find.
UPDATE sales.products
SET description = CASE product_name
  WHEN 'Basmati Rice 5kg' THEN 'Long-grain basmati rice in a five kilogram bag, a staple for biryani and pilaf.'
  WHEN 'Cooking Oil 5L' THEN 'A five litre bottle of cooking oil for frying and everyday kitchen use.'
  WHEN 'Tea 950g' THEN 'Black tea leaves in a 950 gram pack for brewing hot tea with milk.'
  WHEN 'Sugar 1kg' THEN 'Refined white sugar in a one kilogram bag for tea, baking and sweets.'
  WHEN 'Salt 800g' THEN 'Iodized table salt in an 800 gram pack for cooking and seasoning.'
  WHEN 'Detergent 1kg' THEN 'Washing powder for laundry, one kilogram, safe for machine and hand wash.'
  ELSE description
END
WHERE org_id = 'demo'
  AND description IS NULL
  AND product_name IN ('Basmati Rice 5kg', 'Cooking Oil 5L', 'Tea 950g', 'Sugar 1kg', 'Salt 800g', 'Detergent 1kg');

-- 0006 enabled RLS on the tables that existed then. A new table needs its own
-- ENABLE / FORCE / policy, or it is the one unprotected table.
ALTER TABLE sales.policy_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_documents FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.policy_documents;
CREATE POLICY tenant_isolation ON sales.policy_documents FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

ALTER TABLE sales.policy_passages ENABLE ROW LEVEL SECURITY;
ALTER TABLE sales.policy_passages FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON sales.policy_passages;
CREATE POLICY tenant_isolation ON sales.policy_passages FOR ALL
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));

GRANT SELECT, INSERT, UPDATE, DELETE ON sales.policy_documents, sales.policy_passages TO app_connector;

-- Approximate nearest-neighbour indexes. At a few hundred passages Postgres
-- may prefer an exact sequential scan (check with EXPLAIN); HNSW starts to
-- matter as the table grows, at the cost of exactness.
CREATE INDEX IF NOT EXISTS idx_policy_passages_embedding
  ON sales.policy_passages USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_products_description_embedding
  ON sales.products USING hnsw (description_embedding vector_cosine_ops);
