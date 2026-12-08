drop index open_product_approval;
create unique index open_product_approval on work_item(product, kind)
  where status = 'open' and kind in ('remove', 'stock-out');
create unique index sale_product_reference on work_item(product, lower(title))
  where kind = 'sale' and status <> 'rejected';
