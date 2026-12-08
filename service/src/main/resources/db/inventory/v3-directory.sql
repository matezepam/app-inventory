create index if not exists employee_name_search on employee using gin (lower(name) gin_trgm_ops);
create index if not exists employee_username_search on employee using gin (username gin_trgm_ops);
