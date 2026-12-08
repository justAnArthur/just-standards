-- The business becomes one project (a repo and its websites, or a website alone); what was the business, one per
-- GitHub account or org, becomes the account. One guarded block: it runs whole or not at all (the migrator's
-- transaction), does nothing on a database already moved, and refuses to finish if any result, cell, asset, fix run
-- or asset waiver went missing on the way.
DO $migration$
DECLARE
  r record;
  base text;
  candidate text;
  n integer;
  bid text;
  before_assets bigint;
  before_results bigint;
  before_cells bigint;
  before_fix_runs bigint;
  before_asset_waivers bigint;
  before_runs bigint;
  dropped_runs bigint;
  dropped_waivers bigint;
BEGIN
  IF to_regclass('public.github_account') IS NOT NULL THEN
    RAISE NOTICE 'businesses are per project already: nothing to do';
    RETURN;
  END IF;

  SELECT count(*) INTO before_assets FROM asset;
  SELECT count(*) INTO before_results FROM result;
  SELECT count(*) INTO before_cells FROM cell;
  SELECT count(*) INTO before_fix_runs FROM fix_run;
  SELECT count(*) INTO before_asset_waivers FROM waiver WHERE asset_id IS NOT NULL;
  SELECT count(*) INTO before_runs FROM check_run;

  -- 1. The business of an account or org is the account: same rows, ids and slugs.
  ALTER TABLE business RENAME TO github_account;
  ALTER TABLE github_account RENAME CONSTRAINT business_pkey TO github_account_pkey;
  ALTER TABLE github_account RENAME CONSTRAINT business_slug_unique TO github_account_slug_unique;
  ALTER TABLE github_account RENAME CONSTRAINT business_installation_id_unique TO github_account_installation_id_unique;
  ALTER TABLE github_account RENAME CONSTRAINT business_installation_id_github_installation_id_fk TO github_account_installation_id_github_installation_id_fk;

  -- Members, invites, the default packs and the pack sources stay with the account.
  ALTER TABLE membership RENAME COLUMN business_id TO account_id;
  ALTER TABLE membership RENAME CONSTRAINT membership_business_id_user_id_pk TO membership_account_id_user_id_pk;
  ALTER TABLE membership RENAME CONSTRAINT membership_business_id_business_id_fk TO membership_account_id_github_account_id_fk;
  ALTER TABLE invite RENAME COLUMN business_id TO account_id;
  ALTER TABLE invite RENAME CONSTRAINT invite_business_id_business_id_fk TO invite_account_id_github_account_id_fk;
  ALTER INDEX invite_business_github_idx RENAME TO invite_account_github_idx;
  ALTER TABLE adoption RENAME COLUMN business_id TO account_id;
  ALTER TABLE adoption RENAME CONSTRAINT adoption_business_id_pack_pk TO adoption_account_id_pack_pk;
  ALTER TABLE adoption RENAME CONSTRAINT adoption_business_id_business_id_fk TO adoption_account_id_github_account_id_fk;
  ALTER TABLE pack_source RENAME COLUMN business_id TO account_id;
  ALTER TABLE pack_source RENAME CONSTRAINT pack_source_business_id_business_id_fk TO pack_source_account_id_github_account_id_fk;
  ALTER INDEX pack_source_business_repo_idx RENAME TO pack_source_account_repo_idx;

  -- 2. The business: one project under an account.
  CREATE TABLE business (
    id text PRIMARY KEY NOT NULL,
    account_id text NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    context_md text DEFAULT '' NOT NULL,
    nightly boolean DEFAULT true NOT NULL,
    created_at timestamp DEFAULT now() NOT NULL,
    updated_at timestamp DEFAULT now() NOT NULL,
    CONSTRAINT business_slug_unique UNIQUE (slug)
  );
  ALTER TABLE business ADD CONSTRAINT business_account_id_github_account_id_fk FOREIGN KEY (account_id) REFERENCES public.github_account(id) ON DELETE cascade ON UPDATE no action;
  CREATE INDEX business_account_idx ON business USING btree (account_id);

  CREATE TABLE business_pack (
    business_id text NOT NULL,
    pack text NOT NULL,
    "on" boolean NOT NULL,
    updated_at timestamp DEFAULT now() NOT NULL,
    CONSTRAINT business_pack_business_id_pack_pk PRIMARY KEY (business_id, pack)
  );
  ALTER TABLE business_pack ADD CONSTRAINT business_pack_business_id_business_id_fk FOREIGN KEY (business_id) REFERENCES public.business(id) ON DELETE cascade ON UPDATE no action;

  -- What pointed at the old business now points at the new one, once the rows are moved.
  ALTER TABLE asset DROP CONSTRAINT asset_business_id_business_id_fk;
  ALTER TABLE waiver DROP CONSTRAINT waiver_business_id_business_id_fk;
  ALTER TABLE check_run DROP CONSTRAINT check_run_business_id_business_id_fk;
  ALTER TABLE fix_run DROP CONSTRAINT fix_run_business_id_business_id_fk;

  -- 3. A business for each repo asset, and for each website of no repo. Its name is the repo's (or the site's host);
  -- its slug the same, unless another business or an account has it: then the account's slug goes in front.
  CREATE TEMP TABLE business_of (asset_id text PRIMARY KEY, business_id text NOT NULL);
  FOR r IN
    SELECT a.id, a.kind, a.name, a.created_at, acc.id AS account_id, acc.slug AS account_slug, acc.context_md, acc.nightly
    FROM asset a
    JOIN github_account acc ON acc.id = a.business_id
    WHERE a.kind = 'repo'
       OR NOT EXISTS (SELECT 1 FROM asset p WHERE p.id = a.parent_id AND p.kind = 'repo' AND p.business_id = a.business_id)
    ORDER BY acc.slug, a.kind, a.name, a.id
  LOOP
    base := trim(both '-' from regexp_replace(lower(regexp_replace(r.name, '^www\.', '')), '[^a-z0-9-]+', '-', 'g'));
    IF base = '' THEN
      base := 'business';
    END IF;
    candidate := base;
    n := 1;
    WHILE EXISTS (SELECT 1 FROM business WHERE slug = candidate) OR EXISTS (SELECT 1 FROM github_account WHERE slug = candidate) LOOP
      candidate := r.account_slug || '-' || base || CASE WHEN n > 1 THEN '-' || n ELSE '' END;
      n := n + 1;
    END LOOP;
    bid := md5('business:' || r.id)::uuid::text;
    INSERT INTO business (id, account_id, slug, name, context_md, nightly, created_at)
    VALUES (bid, r.account_id, candidate, r.name, r.context_md, r.nightly, r.created_at);
    INSERT INTO business_of VALUES (r.id, bid);
  END LOOP;
  -- A repo's websites join its business.
  INSERT INTO business_of (asset_id, business_id)
  SELECT w.id, m.business_id FROM asset w JOIN business_of m ON m.asset_id = w.parent_id
  WHERE w.kind = 'website' AND NOT EXISTS (SELECT 1 FROM business_of x WHERE x.asset_id = w.id);
  IF (SELECT count(*) FROM business_of) <> before_assets THEN
    RAISE EXCEPTION 'business per project: % of % assets found a business', (SELECT count(*) FROM business_of), before_assets;
  END IF;

  UPDATE asset SET business_id = m.business_id FROM business_of m WHERE m.asset_id = asset.id;
  -- The business is the group now.
  ALTER TABLE asset DROP COLUMN parent_id;

  -- 4. Waivers: one asset's goes with it; one on every asset of the account goes to each of its businesses.
  UPDATE waiver SET business_id = a.business_id FROM asset a WHERE a.id = waiver.asset_id;
  INSERT INTO waiver (id, business_id, asset_id, item, reason, until, created_by, created_at)
  SELECT md5('waiver:' || w.id || ':' || b.id)::uuid::text, b.id, NULL, w.item, w.reason, w.until, w.created_by, w.created_at
  FROM waiver w JOIN business b ON b.account_id = w.business_id
  WHERE w.asset_id IS NULL;
  SELECT count(*) INTO dropped_waivers FROM waiver w
  WHERE w.asset_id IS NULL AND EXISTS (SELECT 1 FROM github_account acc WHERE acc.id = w.business_id)
    AND NOT EXISTS (SELECT 1 FROM business b WHERE b.account_id = w.business_id);
  DELETE FROM waiver w WHERE w.asset_id IS NULL AND EXISTS (SELECT 1 FROM github_account acc WHERE acc.id = w.business_id);

  -- 5. Check runs: each goes to the business whose results it holds most of; a business it holds other results of,
  -- or that it named, or (a run that stored nothing on every asset) every business of the account, gets a copy of it,
  -- and those results move to the copy.
  CREATE TEMP TABLE run_part (run_id text NOT NULL, business_id text NOT NULL, results bigint NOT NULL, PRIMARY KEY (run_id, business_id));
  INSERT INTO run_part
  SELECT res.check_run_id, a.business_id, count(*) FROM result res JOIN asset a ON a.id = res.asset_id GROUP BY 1, 2;
  INSERT INTO run_part
  SELECT DISTINCT c.id, a.business_id, 0
  FROM check_run c JOIN business b ON b.account_id = c.business_id JOIN asset a ON a.business_id = b.id AND a.slug = ANY (c.assets)
  WHERE cardinality(c.assets) > 0
  ON CONFLICT DO NOTHING;
  INSERT INTO run_part
  SELECT c.id, b.id, 0
  FROM check_run c JOIN business b ON b.account_id = c.business_id
  WHERE cardinality(c.assets) = 0 AND NOT EXISTS (SELECT 1 FROM run_part p WHERE p.run_id = c.id)
  ON CONFLICT DO NOTHING;

  CREATE TEMP TABLE run_home (run_id text PRIMARY KEY, business_id text NOT NULL);
  INSERT INTO run_home
  SELECT DISTINCT ON (p.run_id) p.run_id, p.business_id
  FROM run_part p JOIN business b ON b.id = p.business_id
  ORDER BY p.run_id, p.results DESC, b.slug;

  -- The copies first, read from the run as it was.
  INSERT INTO check_run (id, business_id, executor, target, state, items, assets, started_by, trigger, error, log, created_at, started_at, finished_at)
  SELECT md5('check_run:' || c.id || ':' || p.business_id)::uuid::text, p.business_id, c.executor, c.target, c.state, c.items,
    CASE WHEN cardinality(c.assets) = 0 THEN c.assets
      ELSE ARRAY(SELECT s FROM unnest(c.assets) s WHERE EXISTS (SELECT 1 FROM asset a WHERE a.business_id = p.business_id AND a.slug = s)) END,
    c.started_by, c.trigger, c.error, c.log, c.created_at, c.started_at, c.finished_at
  FROM check_run c JOIN run_part p ON p.run_id = c.id JOIN run_home h ON h.run_id = c.id
  WHERE p.business_id <> h.business_id;
  UPDATE result SET check_run_id = md5('check_run:' || result.check_run_id || ':' || a.business_id)::uuid::text
  FROM asset a, run_home h
  WHERE a.id = result.asset_id AND h.run_id = result.check_run_id AND a.business_id <> h.business_id;
  UPDATE check_run SET business_id = h.business_id,
    assets = CASE WHEN cardinality(check_run.assets) = 0 THEN check_run.assets
      ELSE ARRAY(SELECT s FROM unnest(check_run.assets) s WHERE EXISTS (SELECT 1 FROM asset a WHERE a.business_id = h.business_id AND a.slug = s)) END
  FROM run_home h WHERE h.run_id = check_run.id;
  -- A run of an account with no assets left holds no results: there is no business to keep it under.
  SELECT count(*) INTO dropped_runs FROM check_run c WHERE NOT EXISTS (SELECT 1 FROM run_home h WHERE h.run_id = c.id) AND NOT EXISTS (SELECT 1 FROM business b WHERE b.id = c.business_id);
  DELETE FROM check_run c WHERE NOT EXISTS (SELECT 1 FROM run_home h WHERE h.run_id = c.id) AND NOT EXISTS (SELECT 1 FROM business b WHERE b.id = c.business_id);

  -- 6. Fix runs go with their asset.
  UPDATE fix_run SET business_id = a.business_id FROM asset a WHERE a.id = fix_run.asset_id;

  ALTER TABLE asset ADD CONSTRAINT asset_business_id_business_id_fk FOREIGN KEY (business_id) REFERENCES public.business(id) ON DELETE cascade ON UPDATE no action;
  ALTER TABLE waiver ADD CONSTRAINT waiver_business_id_business_id_fk FOREIGN KEY (business_id) REFERENCES public.business(id) ON DELETE cascade ON UPDATE no action;
  ALTER TABLE check_run ADD CONSTRAINT check_run_business_id_business_id_fk FOREIGN KEY (business_id) REFERENCES public.business(id) ON DELETE cascade ON UPDATE no action;
  ALTER TABLE fix_run ADD CONSTRAINT fix_run_business_id_business_id_fk FOREIGN KEY (business_id) REFERENCES public.business(id) ON DELETE cascade ON UPDATE no action;

  -- The context and the nightly switch went to each business.
  ALTER TABLE github_account DROP COLUMN context_md;
  ALTER TABLE github_account DROP COLUMN nightly;

  -- 7. Nothing lost on the way.
  IF (SELECT count(*) FROM asset) <> before_assets
    OR (SELECT count(*) FROM result) <> before_results
    OR (SELECT count(*) FROM cell) <> before_cells
    OR (SELECT count(*) FROM fix_run) <> before_fix_runs
    OR (SELECT count(*) FROM waiver WHERE asset_id IS NOT NULL) <> before_asset_waivers
    OR EXISTS (SELECT 1 FROM result res JOIN check_run c ON c.id = res.check_run_id JOIN asset a ON a.id = res.asset_id WHERE c.business_id <> a.business_id)
    OR EXISTS (SELECT 1 FROM fix_run f JOIN asset a ON a.id = f.asset_id WHERE f.business_id <> a.business_id) THEN
    RAISE EXCEPTION 'business per project: a row went missing or astray; nothing was changed';
  END IF;
  RAISE NOTICE 'business per project: % businesses from % assets; % check runs became %, % emptied ones dropped; % account-wide waivers on no asset dropped',
    (SELECT count(*) FROM business), before_assets, before_runs, (SELECT count(*) FROM check_run), dropped_runs, dropped_waivers;

  DROP TABLE run_home;
  DROP TABLE run_part;
  DROP TABLE business_of;
END
$migration$;
