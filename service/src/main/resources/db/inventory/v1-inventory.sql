create table if not exists product (
  id uuid primary key,
  version integer not null,
  deleted boolean not null default false,
  created timestamptz not null default now(),
  data jsonb not null
);
create unique index if not exists productsku on product ((data->>'sku')) where not deleted;
create unique index if not exists productvariant on product (
  lower(data->>'name'), lower(data->>'category'), lower(data->>'color'), lower(data->>'size')
) where not deleted;
create index if not exists productdate on product (created desc, id) where not deleted;
create extension if not exists pg_trgm;
create or replace function product_search(data jsonb, product_id uuid) returns text
  language sql immutable parallel safe
  return lower(normalize(coalesce(data->>'name', '') || ' ' || coalesce(data->>'sku', '') ||
    ' ' || coalesce(data->>'category', '') || ' ' || product_id::text, NFKC));
create index if not exists productsearch on product using gin (product_search(data, id) gin_trgm_ops) where not deleted;
create index if not exists productcategory on product (replace(lower(data->>'category'), ' ', '-'), created desc, id) where not deleted;
create index if not exists productcolor on product (replace(lower(data->>'color'), ' ', '-'), created desc, id) where not deleted;
create index if not exists productstock on product (((data->>'stock')::integer), id) where not deleted;
create index if not exists productoldest on product (created, id) where not deleted;
create index if not exists productname on product (lower(data->>'name'), id) where not deleted;
create index if not exists productcanonicals on product (normalize(data->>'sku', NFKC)) where not deleted;
create index if not exists productcanonicalv on product (
  lower(normalize(data->>'name', NFKC)), lower(normalize(data->>'category', NFKC)),
  lower(normalize(data->>'color', NFKC)), lower(normalize(data->>'size', NFKC))
) where not deleted;

create table if not exists review (
  id uuid primary key,
  operation jsonb not null,
  expires timestamptz not null default (now() + interval '10 minutes'),
  result jsonb
);
create index if not exists reviewexpiry on review(expires);
create table if not exists outbox (
  id uuid primary key,
  happened timestamptz not null default now(),
  event jsonb not null
);
create table if not exists image (
  id uuid primary key,
  content bytea not null,
  mime text not null
);
alter table image add column if not exists thumbnail bytea;
alter table image add column if not exists content_hash bytea;
create unique index if not exists image_content_hash on image(content_hash);

create table if not exists employee (
  id uuid primary key,
  username text not null unique,
  name text not null,
  password text not null,
  role text not null check (role in ('admin', 'manager')),
  active boolean not null default true,
  revision integer not null default 1
);
alter table review add column if not exists employee uuid references employee(id);

create table if not exists product_comment (
  id uuid primary key,
  product uuid not null references product(id),
  author uuid not null references employee(id),
  body text not null,
  created timestamptz not null default now(),
  updated timestamptz
);
create index if not exists comment_product on product_comment(product, created desc);

create table if not exists work_item (
  id uuid primary key,
  product uuid references product(id),
  requester uuid not null references employee(id),
  assignee uuid references employee(id),
  kind text not null check (kind in ('task', 'remove', 'stock-out')),
  title text not null,
  status text not null default 'open' check (status in ('open', 'done', 'rejected')),
  product_version integer,
  quantity integer,
  created timestamptz not null default now(),
  decided timestamptz,
  decided_by uuid references employee(id),
  seen boolean not null default false
);
create index if not exists work_assignee on work_item(assignee, created desc);
create unique index if not exists open_product_approval on work_item(product, kind) where status = 'open' and kind <> 'task';
alter table work_item add column if not exists requester_seen boolean not null default false;

create table if not exists invoice_draft (
  id uuid primary key,
  employee uuid not null references employee(id),
  updated_by uuid not null references employee(id),
  created timestamptz not null default now(),
  updated timestamptz not null default now(),
  version integer not null default 1,
  data jsonb not null
);
create index if not exists invoice_draft_updated on invoice_draft(updated desc, id);
