alter table employee add column profile_version bigint not null default 1;
alter table employee add column profile_updated timestamptz;
alter table employee add column username_changed timestamptz;
alter table employee add column phone varchar(32);
alter table employee add column address varchar(250);
alter table employee add column avatar bytea;

create table employee_username (
  username text primary key,
  employee uuid not null references employee(id)
);
insert into employee_username(username, employee) select username, id from employee;

create table request_limit (
  bucket text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
create index request_limit_window on request_limit(window_start);

create table spring_session (
  primary_id char(36) primary key,
  session_id char(36) not null unique,
  creation_time bigint not null,
  last_access_time bigint not null,
  max_inactive_interval integer not null,
  expiry_time bigint not null,
  principal_name varchar(100)
);
create index spring_session_expiry on spring_session(expiry_time);
create index spring_session_principal on spring_session(principal_name);
create table spring_session_attributes (
  session_primary_id char(36) not null references spring_session(primary_id) on delete cascade,
  attribute_name varchar(200) not null,
  attribute_bytes bytea not null,
  primary key (session_primary_id, attribute_name)
);
