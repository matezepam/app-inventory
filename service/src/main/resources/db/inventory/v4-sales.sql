alter table work_item drop constraint work_item_kind_check;
alter table work_item add constraint work_item_kind_check
  check (kind in ('task', 'remove', 'stock-out', 'sale'));

create table sale (
  id uuid primary key references work_item(id),
  product uuid not null references product(id),
  units integer not null check (units > 0),
  sold_on date not null default ((now() at time zone 'America/Guayaquil')::date),
  active boolean not null default true,
  last_change uuid not null unique
);

create index sale_period on sale(sold_on, product) include (units) where active;
create index sale_product_period on sale(product, sold_on) where active;
