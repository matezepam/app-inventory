create table if not exists event (
  id uuid primary key,
  happened timestamptz not null,
  data jsonb not null
);
create index if not exists eventdate on event (happened desc, id);
create index if not exists event_actor_id on event ((data #>> '{actor,id}'));
create index if not exists event_actor_username on event ((data #>> '{actor,username}'));
